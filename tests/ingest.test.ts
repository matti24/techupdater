import { test } from 'node:test';
import assert from 'node:assert/strict';
import { testDb, testConfig, mockServer } from './helpers.ts';
import { createFetcher, isPrivateAddress, validatePublicUrl } from '../server/net/fetcher.ts';
import { runSource } from '../server/pipeline/ingest.ts';
import { one, run } from '../server/db.ts';
import { displayNameMatches } from '../server/connectors/x.ts';

const RSS = (title: string) => `<?xml version="1.0"?><rss version="2.0"><channel><title>T</title><item><title>${title}</title><link>https://feed.example/p1</link><guid>p1</guid><pubDate>${new Date().toUTCString()}</pubDate><description>Body text about GPUs.</description></item></channel></rss>`;

function sourceFor(db: ReturnType<typeof testDb>, url: string) {
  run(db, `INSERT INTO sources(id,name,kind,url,config,publisher,role,enabled,interval_minutes,terms_note,created_at) VALUES('mock','Mock Feed','rss',?,'{}','Mock','media',1,60,'',?)`, url, new Date().toISOString());
}

test('failed source requests are recorded with error, failure count and backoff – nothing is fabricated', async () => {
  const srv = await mockServer((_req, res) => {
    res.statusCode = 503;
    res.end('maintenance');
  });
  const db = testDb();
  const cfg = testConfig();
  sourceFor(db, `${srv.url}/feed`);
  const fetch = createFetcher({ userAgent: 't', ...cfg.fetch });
  const r = await runSource(db, cfg, fetch, 'mock');
  await srv.close();
  assert.equal(r.ok, false);
  const s = one(db, `SELECT * FROM sources WHERE id='mock'`)!;
  assert.equal(s.connection, 'error');
  assert.equal(s.consecutive_failures, 1);
  assert.match(s.last_error, /HTTP 503/);
  assert.equal(s.last_success_at, null);
  assert.ok(Date.parse(s.next_run_at) > Date.now() + 30 * 60_000, 'next attempt is scheduled with backoff');
  assert.equal(one(db, `SELECT COUNT(*) n FROM posts WHERE source_id='mock'`)!.n, 0);
  assert.equal(one(db, `SELECT status FROM fetch_log WHERE source_id='mock'`)!.status, 'error');
});

test('invalid feed content is reported as an error', async () => {
  const srv = await mockServer((_req, res) => res.end('<html><body>Not a feed</body></html>'));
  const db = testDb();
  const cfg = testConfig();
  sourceFor(db, `${srv.url}/feed`);
  const r = await runSource(db, cfg, createFetcher({ userAgent: 't', ...cfg.fetch }), 'mock');
  await srv.close();
  assert.equal(r.ok, false);
  assert.match(r.error ?? '', /kein RSS\/Atom/);
});

test('conditional requests: ETag is stored and a 304 is treated as success without changes', async () => {
  let hits = 0;
  const srv = await mockServer((req, res) => {
    hits++;
    if (req.headers['if-none-match'] === '"v1"') {
      res.statusCode = 304;
      return res.end();
    }
    res.setHeader('etag', '"v1"');
    res.end(RSS('First'));
  });
  const db = testDb();
  const cfg = testConfig();
  sourceFor(db, `${srv.url}/feed`);
  const fetch = createFetcher({ userAgent: 't', ...cfg.fetch });
  const a = await runSource(db, cfg, fetch, 'mock');
  const b = await runSource(db, cfg, fetch, 'mock');
  await srv.close();
  assert.equal(a.stats?.newItems, 1);
  assert.equal(b.notModified, true);
  assert.equal(b.ok, true);
  assert.equal(hits, 2);
  const s = one(db, `SELECT * FROM sources WHERE id='mock'`)!;
  assert.equal(s.etag, '"v1"');
  assert.equal(s.consecutive_failures, 0);
});

test('a recovering source resets its failure counter', async () => {
  let fail = true;
  const srv = await mockServer((_req, res) => {
    if (fail) {
      res.statusCode = 500;
      return res.end();
    }
    res.end(RSS('Recovered'));
  });
  const db = testDb();
  const cfg = testConfig();
  sourceFor(db, `${srv.url}/feed`);
  const fetch = createFetcher({ userAgent: 't', ...cfg.fetch });
  await runSource(db, cfg, fetch, 'mock');
  fail = false;
  const r = await runSource(db, cfg, fetch, 'mock');
  await srv.close();
  assert.equal(r.ok, true);
  const s = one(db, `SELECT * FROM sources WHERE id='mock'`)!;
  assert.equal(s.consecutive_failures, 0);
  assert.equal(s.connection, 'connected');
  assert.ok(s.last_success_at);
});

test('oversized responses are rejected', async () => {
  const srv = await mockServer((_req, res) => res.end('x'.repeat(50_000)));
  const cfg = testConfig();
  const fetch = createFetcher({ userAgent: 't', ...cfg.fetch, maxBytes: 10_000 });
  await assert.rejects(fetch(`${srv.url}/big`), /Limit|zu groß/);
  await srv.close();
});

test('SSRF protection blocks internal targets and allows public ones', async () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '::1', 'fd00::1', '::ffff:127.0.0.1', '0.0.0.0']) assert.ok(isPrivateAddress(ip), ip);
  for (const ip of ['192.0.66.2', '8.8.8.8', '140.82.112.3', '2606:4700::6810:84e5']) assert.ok(!isPrivateAddress(ip), ip);
  assert.throws(() => validatePublicUrl('http://localhost:5317/api'), /blockiert/);
  assert.throws(() => validatePublicUrl('http://169.254.169.254/latest/meta-data'), /blockiert/);
  assert.throws(() => validatePublicUrl('file:///etc/passwd'), /Protokoll/);
  assert.throws(() => validatePublicUrl('https://user:pw@example.com/'), /Zugangsdaten/);
  // Redirect to an internal address must be blocked as well.
  const srv = await mockServer((_req, res) => {
    res.statusCode = 302;
    res.setHeader('location', 'http://127.0.0.1:1/secret');
    res.end();
  });
  const strict = createFetcher({ userAgent: 't', timeoutMs: 2000, maxBytes: 1e6, retries: 0, allowPrivateNetworks: false });
  await assert.rejects(strict(`${srv.url}/r`), /blockiert/);
  await srv.close();
});

test('X connector reports missing credentials honestly and never fetches without a token', async () => {
  const db = testDb();
  const cfg = testConfig();
  let called = false;
  const fetch = (async () => {
    called = true;
    throw new Error('should not be called');
  }) as any;
  const r = await runSource(db, cfg, fetch, 'x-watchlist');
  assert.equal(r.ok, false);
  assert.equal(r.connection, 'needs_credentials');
  assert.equal(called, false);
  assert.equal(one(db, `SELECT connection FROM sources WHERE id='x-watchlist'`)!.connection, 'needs_credentials');
});

test('X identity check: an account is only attributed when its display name matches the entity', () => {
  assert.ok(displayNameMatches('Andrej Karpathy', [], 'Andrej Karpathy'));
  assert.ok(displayNameMatches('Google DeepMind', ['DeepMind'], 'Google DeepMind'));
  assert.ok(!displayNameMatches('Yann LeCun', [], 'Crypto News Daily'));
  assert.ok(!displayNameMatches('Sam Altman', [], 'Sam'));
});
