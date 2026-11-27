import { test } from 'node:test';
import assert from 'node:assert/strict';
import { testDb, testConfig, item, ingest } from './helpers.ts';
import { marketKinds, reportedStatement } from '../server/pipeline/market.ts';
import { processPending } from '../server/pipeline/cluster.ts';
import { rankClusters } from '../server/pipeline/rank.ts';
import { runSource } from '../server/pipeline/ingest.ts';
import { buildApp } from '../server/http/app.ts';
import { createFetcher } from '../server/net/fetcher.ts';
import { createJobRunner } from '../server/jobs/runner.ts';
import { all, one, j } from '../server/db.ts';

const H = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const news = (title: string, publisher: string, minutesAgo: number) =>
  item({ title, text: '', publishedAt: H(minutesAgo), meta: { publisher, aggregator: 'Google News' }, url: `https://news.google.com/rss/articles/${encodeURIComponent(title + publisher)}` });

test('market event kinds are detected from headlines', () => {
  assert.deepEqual(marketKinds('Tesla and SpaceX assemble deal teams for a merger'), ['merger']);
  assert.ok(marketKinds('Tesla and SpaceX stocks sink as merger concerns mount').includes('stock_move'));
  assert.ok(marketKinds('Nvidia beats estimates, raises guidance').includes('earnings'));
  assert.ok(marketKinds('Fed signals rate cuts as inflation cools').includes('macro'));
  assert.deepEqual(marketKinds('Tesla removed the most annoying part of Full Self-Driving'), []);
});

test('statements are only attributed when name and verb belong together', () => {
  const db = testDb();
  const persons = all(db, `SELECT * FROM entities WHERE type='person'`);
  assert.deepEqual(reportedStatement('Elon Musk Says Every American Child Will Receive Two SpaceX Shares', '', persons)?.speakers.map((s) => s.entityId), ['elon-musk']);
  assert.deepEqual(reportedStatement('SpaceX, Musk pledge to donate a share each to Trump Accounts', '', persons)?.speakers.map((s) => s.entityId), ['elon-musk']);
  assert.equal(reportedStatement("Analyst says Elon Musk's Tesla is overvalued", '', persons), null);
  assert.deepEqual(reportedStatement('Demand is insane, said Jensen Huang on the call', '', persons)?.speakers.map((s) => s.entityId), ['jensen-huang']);
  assert.equal(reportedStatement('Musk wrote on X that the merger is a good idea', '', persons)?.viaX, true);
});

test('coverage of one company story by many outlets forms one cluster; syndicated copies do not count as confirmation', () => {
  const db = testDb();
  ingest(db, 'gnews-watch-companies', [
    news('Tesla and SpaceX assemble deal teams for a merger that could give Musk majority control', 'AOL.com', 600),
    news('Five Directors Are Guiding Tesla–SpaceX Merger Talks: Report', 'TeslaNorth.com', 540),
    news("If SpaceX and Tesla Merge Next Year, Here's What a $5,000 Investment Could Be Worth", 'The Motley Fool', 300),
    news("If SpaceX and Tesla Merge Next Year, Here's What a $5,000 Investment Could Be Worth", 'Yahoo Finance', 280),
    news('Tesla and SpaceX stocks sink as merger concerns mount', 'Yahoo Finance', 200),
  ]);
  ingest(db, 'teslarati', [item({ title: 'Tesla removed the most annoying part of Full Self-Driving', text: 'A new FSD update removes nags.', publishedAt: H(100) })]);
  processPending(db);
  rankClusters(db);
  const story = one(db, `SELECT * FROM clusters WHERE post_count >= 4`)!;
  assert.ok(story, 'merger coverage is grouped');
  assert.equal(story.post_count, 5);
  const fsd = one(db, `SELECT * FROM clusters WHERE title LIKE '%Full Self-Driving%'`)!;
  assert.notEqual(fsd.id, story.id, 'unrelated Tesla news stays separate');
  const market = j<any>(story.market, {});
  assert.equal(market.kinds[0], 'merger');
  assert.deepEqual(market.companies.map((c: any) => c.id).sort(), ['spacex', 'tesla']);
  assert.ok(market.tickers.includes('TSLA'));
  const copy = one(db, `SELECT * FROM posts WHERE json_extract(meta,'$.publisher')='Yahoo Finance' AND title LIKE 'If SpaceX%'`)!;
  assert.equal(copy.novelty, 'repeat', 'identical syndicated headline is a copy');
  const rel = j<any>(story.relevance, {});
  assert.ok(rel.reasons.some((r: any) => r.factor === 'market' && /Fusion\/Übernahme/.test(r.detail) && /TSLA/.test(r.detail)));
  // Media talk about talks is not a confirmation of the merger itself.
  const ev = j<any>(story.evidence, {});
  assert.match(ev.label, /Mehrere Medien berichten über Gespräche/);
  assert.equal(ev.speculative, true);
  assert.ok(!ev.origins.includes('The Motley Fool') || !ev.origins.includes('Yahoo Finance') || ev.origins.length <= 3, 'syndicated copy is not a separate origin');
  assert.equal(story.verification, 'unclear');
  assert.ok(rel.reasons.some((r: any) => r.factor === 'confirmation' && /Gespräche/.test(r.label)));
});

test('reported statements of watched people are surfaced with their origin, never as verified quotes', () => {
  const db = testDb();
  ingest(db, 'gnews-watch-persons', [news('Elon Musk Says Every American Child Will Receive Two SpaceX Shares', 'Forbes', 120)]);
  processPending(db);
  rankClusters(db);
  const c = one(db, 'SELECT * FROM clusters')!;
  const st = j<any>(c.market, {}).statements;
  assert.equal(st.length, 1);
  assert.equal(st[0].origin, 'reported');
  const p = one(db, 'SELECT * FROM posts')!;
  assert.equal(p.author_entity_id, null, 'a report about a statement is not authorship');
  assert.match(p.claim_reason, /Original nicht direkt geprüft/);
  const rel = j<any>(c.relevance, {});
  assert.ok(rel.reasons.some((r: any) => r.factor === 'statement' && /Medienbericht/.test(r.detail)));
});

const ATOM = (name: string) => `<?xml version="1.0" encoding="ISO-8859-1" ?>
<feed xmlns="http://www.w3.org/2005/Atom"><company-info><conformed-name>${name}</conformed-name></company-info><title>${name} filings</title>
<entry><category label="form type" term="8-K"/><content type="text/xml"><accession-number>0001628280-26-066738</accession-number><items-desc>items 1.01, 2.02 and 9.01</items-desc></content>
<link href="https://www.sec.gov/Archives/edgar/data/1318605/000162828026066738/0001628280-26-066738-index.htm" rel="alternate" type="text/html"/>
<summary type="html">&lt;b&gt;Filed:&lt;/b&gt; 2026-11-25 Item 1.01: Entry into a Material Definitive Agreement</summary><title>8-K  - Current report</title><updated>${new Date().toISOString()}</updated><id>urn:tag:sec.gov,2008:accession-number=0001628280-26-066738</id></entry></feed>`;

test('SEC connector verifies the filer identity per CIK and turns 8-K items into labelled market events', async () => {
  const db = testDb();
  const cfg = testConfig();
  const requested: string[] = [];
  const fakeFetch = (async (url: string) => {
    requested.push(url);
    // Only Tesla's CIK returns Tesla; every other CIK pretends to be a different company → must be skipped.
    return { status: 200, notModified: false, headers: {}, finalUrl: url, body: ATOM(url.includes('0001318605') ? 'Tesla, Inc.' : 'Unrelated Holdings Corp') };
  }) as any;
  const r = await runSource(db, cfg, fakeFetch, 'sec-8k');
  assert.equal(r.ok, true, r.error);
  const posts = all(db, `SELECT * FROM posts WHERE source_id='sec-8k'`);
  assert.equal(posts.length, 1, 'only the verified filer is ingested');
  assert.match(posts[0].title, /Tesla \(TSLA\) – 8-K: 1\.01 Abschluss einer wesentlichen Vereinbarung; 2\.02 Geschäftsergebnisse/);
  assert.match(one(db, `SELECT json_extract(config,'$.statusMessage') m FROM sources WHERE id='sec-8k'`)!.m, /übersprungen/);
  processPending(db);
  const p = one(db, `SELECT * FROM posts WHERE source_id='sec-8k'`)!;
  assert.equal(p.author_entity_id, 'tesla');
  assert.equal(p.author_confidence, 'publisher');
  const kinds = j<any>(p.meta, {}).marketKinds;
  assert.ok(kinds.includes('merger') && kinds.includes('earnings') && kinds.includes('filing'));
  assert.ok(requested.every((u) => u.startsWith('https://www.sec.gov/')), 'only SEC hosts are contacted');
  assert.ok(requested.some((u) => u.includes('type=8-K')), 'the 8-K feed is queried');
  assert.ok(requested.filter((u) => !u.includes('type=8-K')).every((u) => /-index\.htm$/.test(u)), 'besides the feed only the filing index page is fetched');
});

test('Google News connector strips the publisher suffix and keeps the real publisher per article', async () => {
  const db = testDb();
  const cfg = testConfig();
  const rss = `<?xml version="1.0"?><rss version="2.0"><channel><title>News</title><item><title>Elon Musk Says Every American Child Will Receive Two SpaceX Shares - Forbes</title><link>https://news.google.com/rss/articles/abc?oc=5</link><guid isPermaLink="false">abc</guid><pubDate>${new Date().toUTCString()}</pubDate><description>x</description><source url="https://www.forbes.com">Forbes</source></item></channel></rss>`;
  const queries: string[] = [];
  const fakeFetch = (async (url: string) => {
    queries.push(decodeURIComponent(url));
    return { status: 200, notModified: false, headers: {}, finalUrl: url, body: rss };
  }) as any;
  const r = await runSource(db, cfg, fakeFetch, 'gnews-watch-persons');
  assert.equal(r.ok, true, r.error);
  assert.ok(queries[0].includes('"Elon Musk"'), 'query is built from watched persons');
  const p = one(db, `SELECT * FROM posts WHERE source_id='gnews-watch-persons'`)!;
  assert.equal(p.title, 'Elon Musk Says Every American Child Will Receive Two SpaceX Shares');
  assert.equal(j<any>(p.meta, {}).publisher, 'Forbes');
  assert.equal(p.content_text, '', 'no article text is stored');
});

test('/api/markets returns market events, statements and filings', async () => {
  const db = testDb();
  const cfg = testConfig();
  ingest(db, 'gnews-watch-companies', [
    news('Tesla and SpaceX assemble deal teams for a merger', 'AOL.com', 600),
    news('Five Directors Are Guiding Tesla–SpaceX Merger Talks: Report', 'TeslaNorth.com', 500),
  ]);
  ingest(db, 'gnews-watch-persons', [news('Elon Musk Says Every American Child Will Receive Two SpaceX Shares', 'Forbes', 120)]);
  processPending(db);
  rankClusters(db);
  const fetch = createFetcher({ userAgent: 't', ...cfg.fetch });
  const app = await buildApp({ db, cfg, fetch, jobs: createJobRunner(db, cfg, fetch) });
  const r = (await app.inject({ method: 'GET', url: '/api/markets?days=7', headers: { host: '127.0.0.1' } })).json();
  assert.ok(r.events.some((e: any) => e.market?.labels.includes('Fusion/Übernahme')));
  assert.ok(r.statements.some((s: any) => s.name === 'Elon Musk' && s.origin === 'reported' && s.reports.length >= 1));
  assert.equal(r.status.xConnected, false);
  const b = (await app.inject({ method: 'GET', url: '/api/briefing', headers: { host: '127.0.0.1' } })).json();
  assert.ok(b.market.items.length >= 1);
  assert.ok(b.market.statements.length >= 1);
});

test('SEC filings of different companies are never merged by their similar titles', () => {
  const db = testDb();
  const filing = (company: string, ticker: string, cik: string) => item({ title: `${company} (${ticker}) – 8-K: 2.02 Geschäftsergebnisse`, text: `${company} hat bei der SEC ein Formular 8-K eingereicht. Gemeldete Punkte: 2.02 Geschäftsergebnisse.`, meta: { publisher: company, filing: { form: '8-K', items: ['2.02'], cik } } });
  ingest(db, 'sec-8k', [filing('Intel', 'INTC', '1'), filing('Amazon', 'AMZN', '2'), filing('Palantir', 'PLTR', '3')]);
  processPending(db);
  assert.equal(all(db, `SELECT * FROM clusters WHERE status='active'`).length, 3);
});

test('ambiguous words do not create market events or statements', () => {
  const db = testDb();
  const persons = all(db, `SELECT * FROM entities WHERE type='person'`);
  assert.deepEqual(marketKinds('OpenAI says heavy users may hit limits sooner as it merges Chat and Work', { orgsInTitle: 1 }), ['product'], 'product consolidation, not M&A');
  assert.deepEqual(marketKinds('A benchmark for robot data acquisition'), []);
  assert.deepEqual(marketKinds("If SpaceX and Tesla Merge Next Year, Here's What $5,000 Could Be Worth"), ['merger']);
  assert.equal(reportedStatement('I hate that Jensen Huang is back at Nvidia', '', persons), null);
  assert.deepEqual(reportedStatement('Huang Tells Staff He Is in Therapy', '', persons)?.speakers.map((s) => s.entityId), ['jensen-huang']);
});


