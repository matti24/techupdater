import { test } from 'node:test';
import assert from 'node:assert/strict';
import { testDb, testConfig, item, ingest } from './helpers.ts';
import { processPending } from '../server/pipeline/cluster.ts';
import { rankClusters } from '../server/pipeline/rank.ts';
import { analyzeClusters } from '../server/pipeline/analyze.ts';
import { buildApp } from '../server/http/app.ts';
import { createFetcher } from '../server/net/fetcher.ts';
import { createJobRunner } from '../server/jobs/runner.ts';

async function setup(allowPrivate = true) {
  const db = testDb();
  const cfg = testConfig();
  cfg.fetch.allowPrivateNetworks = allowPrivate;
  cfg.schedulerEnabled = false;
  ingest(db, 't-acme', [item({ title: 'Introducing GPT-6.2 Astra and Sol', text: 'GPT-6.2 Astra and Sol are available today in the API and ChatGPT.' })]);
  ingest(db, 't-person', [item({ title: 'GPT‑6.2 Astra and GPT‑6.2 Sol', text: 'I tried GPT‑6.2 Astra on my benchmark; it is fast but expensive.' })]);
  ingest(db, 't-media3', [item({ title: 'New humanoid robot demo', text: 'A humanoid robot folds laundry.' })]);
  processPending(db);
  rankClusters(db);
  await analyzeClusters(db, cfg);
  const fetch = createFetcher({ userAgent: 't', ...cfg.fetch });
  const app = await buildApp({ db, cfg, fetch, jobs: createJobRunner(db, cfg, fetch) });
  return { db, app };
}

const H = { host: '127.0.0.1:5317' };

test('full-text search finds clusters (including text with special hyphens) and ranks the best match first', async () => {
  const { app } = await setup();
  const r = await app.inject({ method: 'GET', url: '/api/clusters?q=GPT-6.2%20Astra', headers: H });
  assert.equal(r.statusCode, 200);
  const body = r.json();
  assert.equal(body.total, 1);
  assert.match(body.items[0].title, /GPT-6\.2 Astra/);
  assert.equal(body.items[0].postCount, 2);
  const none = (await app.inject({ method: 'GET', url: '/api/clusters?q=quantencomputer', headers: H })).json();
  assert.equal(none.total, 0);
});

test('mutations require the client header and foreign Host headers are rejected', async () => {
  const { app } = await setup();
  assert.equal((await app.inject({ method: 'POST', url: '/api/visit', headers: H })).statusCode, 403);
  assert.equal((await app.inject({ method: 'GET', url: '/api/overview', headers: { host: 'evil.example' } })).statusCode, 403);
  assert.equal((await app.inject({ method: 'POST', url: '/api/visit', headers: { ...H, 'x-radar-client': '1' } })).statusCode, 200);
});

test('briefing, detail view and read state work end-to-end', async () => {
  const { app } = await setup();
  const hdr = { ...H, 'x-radar-client': '1' };
  await app.inject({ method: 'POST', url: '/api/visit', headers: hdr });
  const b = (await app.inject({ method: 'GET', url: '/api/briefing', headers: H })).json();
  assert.ok(b.newCount >= 1);
  const shown = [...b.essentials, ...b.top];
  assert.ok(b.essentials.length <= 5, 'the two-minute block holds at most five developments');
  assert.ok(shown.every((i: any) => i.relevance.reasons.length > 0), 'every item explains its relevance');
  assert.ok(!b.top.some((i: any) => b.essentials.some((e: any) => e.id === i.id)), 'no item appears twice');
  const id = shown.find((i: any) => /GPT-6\.2/.test(i.title)).id;
  const d = (await app.inject({ method: 'GET', url: `/api/clusters/${id}`, headers: H })).json();
  assert.equal(d.posts.length, 2);
  assert.ok(d.summaryFull.facts.every((f: any) => f.source_ids.every((sid: number) => d.posts.some((p: any) => p.id === sid))), 'facts cite cluster members only');
  assert.ok(d.events.length >= 2);
  await app.inject({ method: 'POST', url: `/api/clusters/${id}/read`, headers: hdr, payload: { read: true } });
  const unread = (await app.inject({ method: 'GET', url: '/api/clusters?view=unread', headers: H })).json();
  assert.ok(!unread.items.some((i: any) => i.id === id));
});

test('adding a source pointing to an internal address is refused', async () => {
  const { app } = await setup(false);
  const r = await app.inject({ method: 'POST', url: '/api/sources', headers: { ...H, 'x-radar-client': '1' }, payload: { kind: 'rss', url: 'http://169.254.169.254/latest/meta-data' } });
  assert.ok(r.statusCode >= 400);
  assert.match(r.json().error, /blockiert/);
});

