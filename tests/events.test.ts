import { test } from 'node:test';
import assert from 'node:assert/strict';
import { testDb, testConfig, item, ingest, mockServer } from './helpers.ts';
import { processPending } from '../server/pipeline/cluster.ts';
import { rankClusters } from '../server/pipeline/rank.ts';
import { rebuildClustersStable, dedupePosts, resolveClusterId } from '../server/pipeline/maintenance.ts';
import { refreshQuotes } from '../server/connectors/quotes.ts';
import { analyzeClusters } from '../server/pipeline/analyze.ts';
import { secSummary } from '../server/connectors/markets.ts';
import { buildApp } from '../server/http/app.ts';
import { createFetcher } from '../server/net/fetcher.ts';
import { createJobRunner } from '../server/jobs/runner.ts';
import { all, one, run, j } from '../server/db.ts';
import { numbersIn, isTitleEcho } from '../server/pipeline/text.ts';

const H = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const news = (title: string, publisher: string, minutesAgo: number, text = '') =>
  item({ title, text, publishedAt: H(minutesAgo), meta: { publisher, aggregator: 'Google News' }, url: `https://news.google.com/rss/articles/${encodeURIComponent(title + publisher + minutesAgo)}` });
const clusters = (db: ReturnType<typeof testDb>) => all(db, `SELECT * FROM clusters WHERE status='active' ORDER BY id`);

test('fetching the same report twice – also via another feed – creates no new card', () => {
  const db = testDb();
  const a = news('Nvidia cuts full-year revenue forecast as data center demand slows', 'Reuters', 120);
  ingest(db, 'gnews-watch-companies', [a]);
  processPending(db);
  assert.equal(ingest(db, 'gnews-watch-companies', [a]).newItems, 0, 'same item, same feed');
  // Google News hands out a different article id per search query – same headline, same publisher.
  const viaOtherQuery = { ...a, externalId: 'other-query-id', url: 'https://news.google.com/rss/articles/different' };
  const s = ingest(db, 'gnews-watch-persons', [viaOtherQuery]);
  assert.equal(s.newItems, 0);
  assert.equal(s.duplicates, 1);
  processPending(db);
  assert.equal(clusters(db).length, 1);
  assert.equal(all(db, 'SELECT * FROM posts').length, 1);
  assert.deepEqual(j<any>(one(db, 'SELECT meta FROM posts')!.meta, {}).alsoIn, ['Google News: Watchlist-Personen']);
});

test('results day: guidance cut, CEO remarks and the stock reaction form one event; a later acquisition gets its own card', async () => {
  const db = testDb();
  ingest(db, 'cnbc-investing', [item({ title: 'Nvidia cuts full-year revenue forecast, citing slower data center orders', text: 'Nvidia lowered its full-year revenue forecast to $180 billion from $195 billion.', publishedAt: H(300) })]);
  processPending(db);
  const first = clusters(db)[0];
  run(db, 'UPDATE clusters SET first_seen_at=?, last_updated_at=? WHERE id=?', H(300), H(300), first.id);
  ingest(db, 'gnews-watch-persons', [news('Nvidia CEO Jensen Huang says customers are pausing orders until new chips ship', 'Bloomberg', 120)]);
  ingest(db, 'gnews-watch-companies', [news('Nvidia shares fall 7% after hours on weaker forecast', 'MarketWatch', 100)]);
  processPending(db);
  rankClusters(db);
  const cs = clusters(db);
  assert.equal(cs.length, 1, 'forecast, CEO remark and stock reaction belong to one event');
  const c = cs[0];
  assert.equal(c.id, first.id, 'the existing card is extended');
  const market = j<any>(c.market, {});
  assert.ok(market.kinds.includes('guidance'));
  assert.ok(market.kinds.includes('stock_move'));
  assert.equal(market.statements[0].name, 'Jensen Huang');
  assert.equal(market.statements[0].role, 'CEO NVIDIA');
  assert.equal(market.statements[0].origin, 'reported');
  assert.equal(market.reportedMoves.length, 1);
  assert.ok(market.tickers.includes('NVDA'));
  // The card keeps the factual headline, also after the (extractive) summary step.
  await analyzeClusters(db, testConfig(), { ids: [c.id] });
  assert.match(one(db, 'SELECT title FROM clusters WHERE id=?', c.id)!.title, /^Nvidia cuts full-year revenue forecast/);
  // The later reports count as material updates since the last visit.
  const updates = all(db, `SELECT novelty, novelty_note FROM posts WHERE cluster_id=? AND novelty <> 'new'`, c.id);
  assert.ok(updates.every((u) => u.novelty === 'update'), JSON.stringify(updates));
  assert.ok(updates.some((u) => /Aussage von Jensen Huang/.test(u.novelty_note)));
  assert.ok(updates.some((u) => /Kursbewegung/.test(u.novelty_note)));

  // Ten days later: an acquisition is an independent event.
  ingest(db, 'cnbc-investing', [item({ title: 'Nvidia agrees to acquire networking startup Arcadia for $2 billion', text: 'Nvidia will acquire Arcadia.', publishedAt: H(-1) })]);
  run(db, `UPDATE posts SET published_at=? WHERE title LIKE 'Nvidia agrees%'`, new Date(Date.now() + 10 * 86400_000).toISOString());
  processPending(db);
  assert.equal(clusters(db).length, 2);
});

test('a later report with new facts extends the card; a further report without new facts is only a source', () => {
  const db = testDb();
  ingest(db, 'gnews-tech-deals', [news('Tempus AI Secures $500 Million Five-Year Credit Facilities for Personalis Acquisition', 'TradingView', 300)]);
  processPending(db);
  ingest(db, 'gnews-tech-deals', [news('Tempus AI secures $500M credit facility to fund Personalis acquisition', 'StreetInsider', 200)]);
  processPending(db);
  assert.equal(clusters(db).length, 1, '$500 Million and $500M are the same fact');
  const second = one(db, `SELECT * FROM posts WHERE title LIKE '%$500M%'`)!;
  assert.equal(second.novelty, 'repeat');
  assert.match(second.novelty_note, /Weitere Quelle ohne neue Fakten/);
  ingest(db, 'gnews-tech-deals', [news('Tempus AI closes Personalis acquisition, pays $410 million in cash', 'Reuters', 100)]);
  processPending(db);
  assert.equal(clusters(db).length, 1);
  const third = one(db, `SELECT * FROM posts WHERE title LIKE '%closes%'`)!;
  assert.equal(third.novelty, 'update');
  assert.match(third.novelty_note, /„.*\$410 million.*“/, 'readable change note with source wording');
});

test('statements are attributed to the actual speaker', () => {
  const db = testDb();
  ingest(db, 'gnews-watch-persons', [news('Trump reportedly says pardoning Jensen Huang is ‘an option’', 'The Hill', 60)]);
  processPending(db);
  const st = j<any>(clusters(db)[0].market, {}).statements;
  assert.equal(st.length, 1);
  assert.equal(st[0].name, 'Donald Trump');
  assert.deepEqual(st[0].about, ['Jensen Huang']);
});

test('unrelated stock moves of different companies are not merged', () => {
  const db = testDb();
  ingest(db, 'gnews-watch-companies', [news('Tesla Slides 6% as EU Delays Vote on Its Self-Driving Software; Rivian and Lucid Drop 4%', 'Yahoo Finance', 300)]);
  ingest(db, 'gnews-watch-companies', [news("Anthropic's Sharp Reversal: Up 4%, Stock Reclaims $83 IPO Price After Early 8% Drop", '24/7 Wall St.', 100)]);
  processPending(db);
  assert.equal(clusters(db).length, 2);
  assert.ok(j<any>(clusters(db)[0].market, {}).kinds.includes('stock_move'));
});

test('misclassification examples: deals pages and product consolidation are no M&A or regulation events', () => {
  const db = testDb();
  ingest(db, 'electrek', [item({ title: 'Black Friday 2026 Green Deals Hub: e-bikes, EVs, power stations, tools, appliances, and more', text: 'New tariffs make this year special. Deals below.' })]);
  ingest(db, 'techcrunch', [item({ title: 'OpenAI says heavy ChatGPT users may hit limits sooner as it merges Chat and Work', text: 'OpenAI is combining two products.' })]);
  processPending(db);
  const kinds = all(db, `SELECT title, json_extract(meta,'$.marketKinds') k FROM posts`).map((r) => [r.title.slice(0, 12), JSON.parse(r.k)]);
  assert.deepEqual(kinds[0][1], []);
  assert.deepEqual(kinds[1][1], ['product']);
});

test('SEC summaries are free of markup and number normalisation matches units', () => {
  const s = secSummary('&amp;lt;b&amp;gt;Filed:&amp;lt;/b&amp;gt; 2026-10-29 &amp;lt;b&amp;gt;AccNo:&amp;lt;/b&amp;gt; 0000050863-26-000188&amp;lt;br&amp;gt;Item 2.02: Results of Operations and Financial Condition');
  assert.equal(s, 'Eingereicht: 2026-10-29 · Aktenzeichen: 0000050863-26-000188 · Item 2.02: Results of Operations and Financial Condition');
  assert.ok(!/[<>]/.test(s));
  assert.deepEqual(numbersIn('$500 Million'), numbersIn('$500M'));
  assert.ok(isTitleEcho('Introducing Gemini 4 Neon', 'Introducing Gemini 4 Neon'));
  assert.ok(!isTitleEcho('Google DeepMind shipped Gemini 4 Neon, its fourth Gemini 4 model in about seven weeks.', 'Introducing Gemini 4 Neon'));
});

test('stable re-clustering keeps ids, bookmarks and redirects merged ids', () => {
  const db = testDb();
  ingest(db, 'gnews-tech-deals', [news('Tempus AI Secures $500 Million Five-Year Credit Facilities for Personalis Acquisition', 'TradingView', 300)]);
  ingest(db, 'electrek', [item({ title: 'Tesla quietly sets up a company at German machine maker EMAG’s HQ', text: 'Tesla registered a company.' })]);
  processPending(db);
  // Simulate an older version that put the second Tempus report into its own cluster.
  const before = clusters(db);
  const tempusId = before.find((c) => /Tempus/.test(c.title))!.id;
  ingest(db, 'gnews-tech-deals', [news('Tempus AI secures $500M credit facility to fund Personalis acquisition', 'StreetInsider', 200)]);
  const p = one(db, `SELECT id FROM posts WHERE title LIKE '%$500M%'`)!;
  const r = run(db, `INSERT INTO clusters(title, first_seen_at, last_updated_at) VALUES('old split', ?, ?)`, H(200), H(200));
  const splitId = Number(r.lastInsertRowid);
  run(db, 'UPDATE posts SET cluster_id=?, processed_hash=content_hash WHERE id=?', splitId, p.id);
  run(db, `INSERT INTO user_state(cluster_id, bookmarked_at) VALUES(?, ?)`, splitId, H(1));
  run(db, `INSERT INTO user_state(cluster_id, read_at, read_signature) VALUES(?, ?, 'x')`, tempusId, H(1));

  assert.equal(dedupePosts(db), 0);
  rebuildClustersStable(db);
  const after = clusters(db);
  assert.equal(after.length, 2);
  assert.ok(after.some((c) => c.id === tempusId), 'id of the surviving event is unchanged');
  assert.equal(resolveClusterId(db, splitId), tempusId, 'merged id redirects');
  assert.ok(one(db, 'SELECT read_at FROM user_state WHERE cluster_id=?', tempusId)?.read_at, 'read state kept');
});

test('quotes are only shown with provider data, source and timestamp', async () => {
  const db = testDb();
  ingest(db, 'gnews-watch-companies', [news('Nvidia shares fall 7% after hours on weaker forecast', 'MarketWatch', 100)]);
  processPending(db);
  rankClusters(db);
  const noKey = testConfig();
  assert.equal((await refreshQuotes(db, noKey, createFetcher({ userAgent: 't', ...noKey.fetch }))).updated, 0);
  const srv = await mockServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(req.url?.includes('NVDA') ? { c: 181.2, d: -13.5, dp: -6.93, pc: 194.7, t: 1795600000 } : { c: 0, t: 0 }));
  });
  const cfg = testConfig();
  cfg.quotes = { provider: 'finnhub', apiKey: 'k', baseUrl: srv.url, maxPerRun: 5 };
  const r = await refreshQuotes(db, cfg, createFetcher({ userAgent: 't', ...cfg.fetch }));
  assert.equal(r.updated, 1);
  const q = one(db, `SELECT * FROM quotes WHERE ticker='NVDA'`)!;
  assert.equal(q.price, 181.2);
  assert.equal(q.provider, 'Finnhub');
  assert.ok(q.as_of && q.delay_note);
  const app = await buildApp({ db, cfg, fetch: createFetcher({ userAgent: 't', ...cfg.fetch }), jobs: createJobRunner(db, cfg, createFetcher({ userAgent: 't', ...cfg.fetch })) });
  const m = (await app.inject({ method: 'GET', url: '/api/markets', headers: { host: '127.0.0.1' } })).json();
  const card = m.events.find((e: any) => e.market?.tickers.includes('NVDA'));
  assert.equal(card.market.quotes[0].ticker, 'NVDA');
  assert.equal(m.status.quotes.enabled, true);
  await srv.close();
});

test('/api/clusters/:id resolves old ids of merged events', async () => {
  const db = testDb();
  const cfg = testConfig();
  ingest(db, 'electrek', [item({ title: 'Tesla quietly sets up a company at German machine maker EMAG’s HQ', text: 'Tesla registered a company.' })]);
  processPending(db);
  const id = clusters(db)[0].id;
  run(db, 'INSERT INTO cluster_aliases(old_id, new_id, created_at) VALUES(999, ?, ?)', id, H(0));
  const fetch = createFetcher({ userAgent: 't', ...cfg.fetch });
  const app = await buildApp({ db, cfg, fetch, jobs: createJobRunner(db, cfg, fetch) });
  const d = (await app.inject({ method: 'GET', url: '/api/clusters/999', headers: { host: '127.0.0.1' } })).json();
  assert.equal(d.id, id, JSON.stringify(d).slice(0, 300));
  assert.equal(d.redirectedFrom, 999);
});

