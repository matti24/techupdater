import { test } from 'node:test';
import assert from 'node:assert/strict';
import { testDb, testConfig, item, ingest } from './helpers.ts';
import { processPending } from '../server/pipeline/cluster.ts';
import { rankClusters } from '../server/pipeline/rank.ts';
import { reportedStatement, marketKinds } from '../server/pipeline/market.ts';
const marketKindsOf = (t: string) => marketKinds(t, { orgsInTitle: 1 });
import { parseFilingIndex } from '../server/connectors/markets.ts';
import { buildApp } from '../server/http/app.ts';
import { createFetcher } from '../server/net/fetcher.ts';
import { createJobRunner } from '../server/jobs/runner.ts';
import { all, one, run, j, setPref, type DB } from '../server/db.ts';

const H = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const news = (title: string, publisher: string, minutesAgo: number, text = '') =>
  item({ title, text, publishedAt: H(minutesAgo), meta: { publisher, aggregator: 'Google News' }, url: `https://news.google.com/rss/articles/${encodeURIComponent(title + publisher + minutesAgo)}` });
const hdr = { host: '127.0.0.1' };

async function appFor(db: DB) {
  const cfg = testConfig();
  const fetch = createFetcher({ userAgent: 't', ...cfg.fetch });
  return buildApp({ db, cfg, fetch, jobs: createJobRunner(db, cfg, fetch) });
}

/** Moves everything ingested so far into the past and sets the last visit in between. */
function ageAndVisit(db: DB, minutesAgo: number, visitMinutesAgo: number) {
  run(db, 'UPDATE posts SET fetched_at=?', H(minutesAgo));
  run(db, 'UPDATE clusters SET first_seen_at=?, last_updated_at=MIN(last_updated_at, ?), last_material_at=MIN(COALESCE(last_material_at, ?), ?)', H(minutesAgo), H(minutesAgo), H(minutesAgo), H(minutesAgo));
  setPref(db, 'visit_since', H(visitMinutesAgo));
  setPref(db, 'last_seen_at', H(visitMinutesAgo));
}

test('briefing: a further article without new facts neither creates a card nor returns the event to the top; new facts do', async () => {
  const db = testDb();
  ingest(db, 'gnews-watch-companies', [news('Tesla and SpaceX assemble deal teams for a merger, people familiar say', 'Bloomberg', 900)]);
  ingest(db, 'gnews-watch-companies', [news('Tesla, SpaceX race for year-end merger deal before new Congress', 'Reuters', 880)]);
  processPending(db);
  rankClusters(db);
  assert.equal(all(db, `SELECT * FROM clusters WHERE status='active'`).length, 1);
  ageAndVisit(db, 800, 600);
  const c0 = one(db, `SELECT * FROM clusters WHERE status='active'`)!;

  ingest(db, 'gnews-watch-persons', [news('Tesla-SpaceX merger talks: what investors need to know', 'Motley Fool', 120)]);
  ingest(db, 'gnews-watch-persons', [news('Tesla and SpaceX merger talks continue as boards weigh deal', 'Yahoo Finance', 110)]);
  ingest(db, 'gnews-watch-persons', [news('Tesla (TSLA) Could Be 36% Undervalued Following SpaceX Merger Talks', 'Insider Monkey', 100)]);
  processPending(db);
  rankClusters(db);
  assert.equal(all(db, `SELECT * FROM clusters WHERE status='active'`).length, 1, 'no new card for repeats');
  const c1 = one(db, 'SELECT * FROM clusters WHERE id=?', c0.id)!;
  assert.equal(c1.last_material_at, c0.last_material_at, 'repeats, commentary and valuation guesses do not count as new facts');
  assert.ok(all(db, 'SELECT novelty FROM posts WHERE fetched_at > ?', H(300)).every((p) => p.novelty !== 'update'));

  const app = await appFor(db);
  let b = (await app.inject({ method: 'GET', url: '/api/briefing', headers: hdr })).json();
  const again = [...b.essentials, ...b.top, ...b.updates].find((i: any) => i.id === c0.id);
  assert.ok(!again || (!again.isNew && !again.updatedSince), 'not flagged as new or updated');
  assert.notEqual(b.essentialsMode, 'since', 'nothing material since the last visit');

  ingest(db, 'gnews-watch-companies', [news('Tesla and SpaceX agree to merge in $3.2 trillion all-stock deal', 'Reuters', 30)]);
  processPending(db);
  rankClusters(db);
  assert.equal(all(db, `SELECT * FROM clusters WHERE status='active'`).length, 1, 'new facts extend the same card');
  const c2 = one(db, 'SELECT * FROM clusters WHERE id=?', c0.id)!;
  assert.ok(c2.last_material_at > c0.last_material_at);
  b = (await app.inject({ method: 'GET', url: '/api/briefing', headers: hdr })).json();
  assert.equal(b.essentialsMode, 'since');
  assert.ok(b.essentials.length <= 5);
  const top = b.essentials.find((i: any) => i.id === c0.id);
  assert.ok(top?.updatedSince, 'the event returns with its new facts');
  assert.match(top.market.latestUpdate.text, /\$3\.2 trillion|merge/i);
});

test('a roundup article about the same talks attaches to the event as a source, not as a new card', () => {
  const db = testDb();
  ingest(db, 'gnews-watch-companies', [news('Tesla, SpaceX race for year-end merger deal before new Congress', 'Reuters', 600)]);
  processPending(db);
  ingest(db, 'gnews-watch-companies', [news('Key facts: Tesla merger talks; revenue +161%; FCC clears 1M satellites', 'TipRanks', 60)]);
  processPending(db);
  const cs = all(db, `SELECT * FROM clusters WHERE status='active'`);
  assert.equal(cs.length, 1);
  const p = one(db, `SELECT * FROM posts WHERE title LIKE 'Key facts%'`)!;
  assert.equal(p.novelty, 'reaction');
  assert.match(p.novelty_note, /Rundschau/);
});

test('two reports of the same Nadella remark form one statement with two reports', async () => {
  const db = testDb();
  ingest(db, 'gnews-watch-persons', [news('Satya Nadella Says “Six Months Behind Is a Great Place to Be.” That’s a Warning for Anthropic', 'Inc.', 500)]);
  ingest(db, 'gnews-watch-persons', [news('"Six months behind is a great place to be": Satya Nadella admits Microsoft doesn\'t mind if rivals lead', 'Windows Central', 400)]);
  processPending(db);
  rankClusters(db);
  assert.equal(all(db, `SELECT * FROM clusters WHERE status='active'`).length, 1);
  const app = await appFor(db);
  const m = (await app.inject({ method: 'GET', url: '/api/markets?all=1', headers: hdr })).json();
  const st = m.statements.filter((s: any) => s.entityId === 'satya-nadella');
  assert.equal(st.length, 1, JSON.stringify(st.map((s: any) => s.claim)));
  assert.equal(st[0].reports.length, 2);
  assert.match(st[0].claim, /Six months behind is a great place to be/i);
  assert.equal(st[0].dateKind, 'publication', 'the date belongs to the report, not the remark');
  assert.match(st[0].evidence, /2 Medien – Original nicht geprüft/);
  assert.ok(st[0].best.url, 'best available evidence is linked');
});

test('speaker and content of a statement are extracted from the headline', () => {
  const persons = [{ id: 'jensen-huang', name: 'Jensen Huang', aliases: '[]' }] as any;
  const a = reportedStatement('Jensen Huang Apologizes to Nvidia Employees and Says He Is in Therapy', '', persons);
  assert.equal(a?.speakers[0].entityId, 'jensen-huang');
  assert.match(a!.claim, /^Apologizes to Nvidia Employees/, 'a non-speech verb stays part of the content');
  assert.equal(reportedStatement('Should You Buy Anthropic Stock After Its IPO? Here’s What History Says About Debuts', '', persons), null, 'no invented speaker');
  const b = reportedStatement('Nvidia CEO Jensen Huang tells staff that Nvidia doesn’t need a succession plan in all-hands meeting', '', persons);
  assert.match(b!.claim, /^Nvidia doesn’t need a succession plan/);
  assert.equal(b!.occasion, 'interne Mitarbeiterversammlung');
});

test('company view: NVIDIA and NVDA open the same view with events, statements and primary sources', async () => {
  const db = testDb();
  ingest(db, 'gnews-watch-companies', [news('Nvidia cuts full-year revenue forecast as data center demand slows', 'Reuters', 300)]);
  ingest(db, 'gnews-watch-persons', [news('Nvidia CEO Jensen Huang says customers are pausing orders until new chips ship', 'Bloomberg', 200)]);
  ingest(db, 'gnews-watch-companies', [news('Anthropic shares slide below IPO price; Nvidia and Google among backers', 'CNBC', 100)]);
  processPending(db);
  rankClusters(db);
  const app = await appFor(db);
  const a = (await app.inject({ method: 'GET', url: '/api/entity/NVDA', headers: hdr })).json();
  const b = (await app.inject({ method: 'GET', url: '/api/entity/nvidia', headers: hdr })).json();
  assert.equal(a.entity.id, 'nvidia');
  assert.deepEqual(a.events.map((e: any) => e.id), b.events.map((e: any) => e.id));
  assert.ok(a.events.some((e: any) => /forecast/.test(e.title)));
  assert.ok(a.statements.some((s: any) => s.entityId === 'jensen-huang'), 'statements of the CEO belong to the company view');
  assert.ok(a.affiliations.some((p: any) => p.id === 'jensen-huang'));
  assert.equal((await app.inject({ method: 'GET', url: '/api/entity/NOPE', headers: hdr })).statusCode, 404);
  const tl = (await app.inject({ method: 'GET', url: '/api/timeline?entity=NVDA&days=7', headers: hdr })).json();
  assert.equal(tl.entity.id, 'nvidia');
  assert.ok(tl.items.every((i: any) => i.entities.some((e: any) => e.id === 'nvidia')));
  const ents = (await app.inject({ method: 'GET', url: '/api/entities', headers: hdr })).json();
  const huang = ents.find((e: any) => e.id === 'jensen-huang');
  assert.match(huang.lastStatement.claim, /customers are pausing orders/i);
  assert.equal(huang.lastStatement.origin, 'reported');
});

test('feed quick filters and topic preview', async () => {
  const db = testDb();
  ingest(db, 't-acme', [item({ title: 'Introducing Nova-3', text: 'Acme today released Nova-3, now available in the API.' })]);
  ingest(db, 't-media3', [item({ title: 'Robotics startup reportedly raising $500M for humanoid Atlas-9', text: 'According to sources familiar with the matter, the company is in talks.' })]);
  processPending(db);
  rankClusters(db);
  const app = await appFor(db);
  const primary = (await app.inject({ method: 'GET', url: '/api/clusters?view=primary&all=1&includeOffTopic=1', headers: hdr })).json();
  assert.ok(primary.items.length >= 1);
  assert.ok(primary.items.every((i: any) => ['filing', 'official', 'original_statement', 'research'].includes(i.evidence?.level)));
  assert.ok(!primary.items.some((i: any) => /Atlas-9/.test(i.title)));
  const prev = (await app.inject({ method: 'POST', url: '/api/topics/preview', headers: { ...hdr, 'x-radar-client': '1' }, payload: { keywords: ['humanoid'] } })).json();
  assert.equal(prev.total, 1);
  assert.deepEqual(prev.items[0].inTitle, ['humanoid']);
});

test('EDGAR index pages yield direct links to the filing and its press release', () => {
  const html = `<table class="tableFile" summary="Document Format Files"><tr><th>Seq</th><th>Description</th><th>Document</th><th>Type</th><th>Size</th></tr>
  <tr><td>1</td><td>8-K</td><td><a href="/ix?doc=/Archives/edgar/data/50863/000005086326000188/intc-20261029.htm">intc-20261029.htm</a></td><td>8-K</td><td>40000</td></tr>
  <tr><td>2</td><td></td><td><a href="/Archives/edgar/data/50863/000005086326000188/q326earningsrelease.htm">q326earningsrelease.htm</a></td><td>EX-99.1</td><td>90000</td></tr>
  <tr><td>3</td><td>GRAPHIC</td><td><a href="/Archives/edgar/data/50863/000005086326000188/logo.jpg">logo.jpg</a></td><td>GRAPHIC</td><td>9000</td></tr></table>`;
  const docs = parseFilingIndex(html);
  assert.equal(docs.length, 2);
  assert.equal(docs[0].url, 'https://www.sec.gov/Archives/edgar/data/50863/000005086326000188/intc-20261029.htm');
  assert.equal(docs[1].label, 'Pressemitteilung (EX-99.1)');
  assert.ok(j);
});

test('several reports of the same credit rating warning form one event', () => {
  const db = testDb();
  ingest(db, 'gnews-watch-companies', [news('S&P Global warns Nvidia’s credit rating could be downgraded over governance risks', 'Reuters', 600)]);
  ingest(db, 'gnews-watch-companies', [news('S&P considers Nvidia credit downgrade over governance and ‘key man’ risks', 'Bloomberg', 500)]);
  ingest(db, 'gnews-watch-companies', [news("S&P warns Nvidia credit rating could be cut over 'rising' management and governance risk", 'CNBC', 300)]);
  ingest(db, 'gnews-watch-companies', [news('Nvidia shares fall 3% as S&P 500 slides on rate worries', 'MarketWatch', 200)]);
  processPending(db);
  const cs = all(db, `SELECT * FROM clusters WHERE status='active'`);
  assert.equal(cs.length, 2, cs.map((c) => c.title).join(' | '));
  const rating = cs.find((c) => j<any>(c.market, {}).kinds?.includes('rating'))!;
  assert.equal(rating.post_count, 3);
});

test('a merger headline naming only parties of an ongoing merger story joins it; a SPAC name is no acquisition', () => {
  const db = testDb();
  ingest(db, 'gnews-watch-companies', [news('Tesla, SpaceX race for year-end merger deal before new Congress', 'Reuters', 900)]);
  processPending(db);
  ingest(db, 'gnews-watch-companies', [news('Merger uncertainty drags Tesla stock as it tests $369.08 support', 'FXStreet', 300)]);
  ingest(db, 'gnews-watch-companies', [news('Tesla plans to acquire German manufacturing systems group EMAG', 'Reuters', 200)]);
  processPending(db);
  const cs = all(db, `SELECT * FROM clusters WHERE status='active' ORDER BY id`);
  assert.equal(cs.length, 2, cs.map((c) => c.title).join(' | '));
  assert.equal(cs[0].post_count, 2, 'merger uncertainty piece joins the talks');
  assert.equal(marketKindsOf('Equity in earnings of Compute AI Acquisition Corp. – NASDAQ:AICPU').includes('merger'), false);
});

test('IPO coverage of one company does not drift into another company’s IPO story', () => {
  const db = testDb();
  ingest(db, 'gnews-watch-companies', [news('Anthropic completes largest IPO in history, valued at $1.5 trillion', 'Reuters', 3000)]);
  processPending(db);
  ingest(db, 'gnews-watch-companies', [news('Prediction markets push OpenAI IPO expectations later into 2027', 'Decrypt', 1500)]);
  processPending(db);
  ingest(db, 'gnews-watch-companies', [news('‘Free Pop Is Over’ for OpenAI After Anthropic’s Rout, Analyst Says a Late-2027 IPO Could Recover', 'Benzinga', 1200)]);
  ingest(db, 'gnews-watch-companies', [news('Anthropic IPO raises stakes for China-US AI competition', 'Asia Times', 1000)]);
  ingest(db, 'gnews-watch-companies', [news('Anthropic prices its IPO at $83 per share, valuing the AI giant at $1.5 trillion', 'CNBC', 900)]);
  processPending(db);
  const anth = one(db, `SELECT cluster_id FROM posts WHERE title LIKE 'Anthropic completes%'`)!.cluster_id;
  const openai = one(db, `SELECT cluster_id FROM posts WHERE title LIKE 'Prediction markets%'`)!.cluster_id;
  assert.notEqual(anth, openai);
  for (const t of ['Anthropic IPO raises%', 'Anthropic prices%']) assert.equal(one(db, `SELECT cluster_id FROM posts WHERE title LIKE ?`, t)!.cluster_id, anth, t);
});
