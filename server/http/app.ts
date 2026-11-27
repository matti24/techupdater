import Fastify, { type FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { AppConfig } from '../config.ts';
import type { DB, Row } from '../db.ts';
import { all, one, run, j, nowIso, getPref, setPref } from '../db.ts';
import type { SafeFetch } from '../net/fetcher.ts';
import { validatePublicUrl } from '../net/fetcher.ts';
import type { JobRunner } from '../jobs/runner.ts';
import { connectors } from '../connectors/registry.ts';
import { parseFeed } from '../connectors/feeds.ts';
import { COVERAGE_GAPS, DEFAULT_SOURCES } from '../seed.ts';
import { llmEnabled, spentToday } from '../ai/provider.ts';
import { xMonthlySpend } from '../connectors/x.ts';
import { answerQuestion } from '../research/qa.ts';
import { removePost } from '../pipeline/ingest.ts';
import { processPending, reenrichAll, recomputeClusters, publisherOf, type MarketContext } from '../pipeline/cluster.ts';
import { rankClusters, type Relevance, type Reason } from '../pipeline/rank.ts';
import { CLAIM_LABELS, strongCaveatMarker, termRegex } from '../pipeline/classify.ts';
import { SEC_ITEMS, phraseSimilar } from '../pipeline/market.ts';
import { truncate, isTitleEcho, sentences } from '../pipeline/text.ts';
import { quotesFor, quotesEnabled } from '../connectors/quotes.ts';
import { resolveClusterId } from '../pipeline/maintenance.ts';

const DAY = 86400_000;
const VISIT_GAP_MS = 30 * 60_000;

export interface AppDeps {
  db: DB;
  cfg: AppConfig;
  fetch: SafeFetch;
  jobs: JobRunner;
  staticDir?: string;
}

function visitWindow(db: DB, touch: boolean) {
  const now = Date.now();
  const lastSeen = getPref<string | null>(db, 'last_seen_at', null);
  let since = getPref<string | null>(db, 'visit_since', null);
  if (touch) {
    if (!lastSeen) since = new Date(now - 2 * DAY).toISOString();
    else if (now - Date.parse(lastSeen) > VISIT_GAP_MS) since = lastSeen;
    setPref(db, 'visit_since', since);
    setPref(db, 'last_seen_at', new Date(now).toISOString());
  }
  return { since: since ?? new Date(now - 2 * DAY).toISOString(), firstVisit: !lastSeen, lastSeen };
}

function lookups(db: DB) {
  return {
    sources: new Map(all(db, 'SELECT * FROM sources').map((s) => [s.id, s])),
    topics: new Map(all(db, 'SELECT * FROM topics').map((t) => [t.id, t])),
    entities: new Map(all(db, 'SELECT * FROM entities').map((e) => [e.id, e])),
  };
}

function listItem(c: Row, L: ReturnType<typeof lookups>, since: string, state: Row | undefined, members: Row[]) {
  const summary = j<any>(c.summary, null);
  const rel: Relevance = { tier: 'niedrig', reasons: [], base: 0, materiality: 0, materialReasons: [], ...j<Partial<Relevance>>(c.relevance, {}) };
  const reasons: Reason[] = [...rel.reasons];
  const isNew = c.first_seen_at > since && c.last_updated_at > since;
  const updatedSince = !isNew && c.last_updated_at > since && members.some((m) => m.fetched_at > since && m.novelty && ['update', 'correction', 'release'].includes(m.novelty));
  if (isNew) reasons.unshift({ factor: 'novelty', label: 'Neu seit Ihrem letzten Besuch', detail: `Erstmals gesehen ${c.first_seen_at.slice(0, 16).replace('T', ' ')} UTC`, effect: 'up', weight: 1.5 });
  else if (updatedSince) reasons.unshift({ factor: 'novelty', label: 'Neue Informationen zu bekannter Meldung', detail: 'Seit Ihrem letzten Besuch ergänzt oder korrigiert', effect: 'up', weight: 1 });
  const main = members.filter((m) => m.kind !== 'hn_comment' && m.status === 'active');
  const publishers = [...new Set(main.map((m) => publisherOf(m, L.sources)).filter(Boolean))];
  const market = j<MarketContext>(c.market, {});
  const hn = main.find((m) => m.kind === 'hn_story');
  return {
    id: c.id,
    // Newsletter tags like "[AINews]" are not part of the headline.
    title: String(c.title).replace(/^\[[^\]]{2,24}\]\s*/, ''),
    // An excerpt that only repeats the headline adds nothing and is hidden.
    summary: summary && !isTitleEcho(summary.summary ?? '', c.title) ? truncate(summary.summary ?? '', 320) : '',
    evidence: (() => {
      const ev = j<any>(c.evidence, {});
      return ev.label ? { label: ev.label, level: ev.level, detail: ev.detail, speculative: !!ev.speculative } : null;
    })(),
    summaryKind: summary?.summaryKind ?? 'source_excerpt',
    method: c.summary_method ?? 'extractive',
    claimType: c.claim_type,
    claimLabel: CLAIM_LABELS[c.claim_type as keyof typeof CLAIM_LABELS] ?? c.claim_type,
    verification: c.verification,
    eventDate: c.event_date,
    firstSeenAt: c.first_seen_at,
    lastUpdatedAt: c.last_updated_at,
    lastMaterialAt: c.last_material_at ?? c.last_updated_at,
    materiality: rel.materiality,
    materialReasons: rel.materialReasons,
    bestEvidence: (() => {
      const ev = j<any>(c.evidence, {});
      const p = ev.primary?.[0];
      if (p) return { label: p.label, url: p.url, postId: p.postId };
      // No primary source: the earliest factual report (no commentary, repeat or community post) is the best available evidence.
      const reports = main
        .filter((m) => L.sources.get(m.source_id)?.role !== 'community' && m.kind !== 'hn_story')
        .sort((a, b) => String(a.published_at).localeCompare(String(b.published_at)));
      const factual = reports.filter((m) => !j<any>(m.meta, {}).commentary && !j<any>(m.meta, {}).roundup && (m.novelty === 'new' || m.novelty === 'update' || m.novelty === 'correction'));
      const first = factual[0] ?? reports.find((m) => !j<any>(m.meta, {}).commentary) ?? reports[0];
      return first ? { label: `Erstbericht: ${publisherOf(first, L.sources) || 'Quelle'}`, url: first.url, postId: first.id } : null;
    })(),
    topics: j<string[]>(c.topic_ids, []).filter((t) => L.topics.has(t)).map((t) => ({ id: t, name: L.topics.get(t)!.name })),
    entities: j<string[]>(c.entity_ids, []).map((e) => L.entities.get(e)).filter(Boolean).slice(0, 6).map((e) => ({ id: e!.id, name: e!.name, type: e!.type, watched: !!e!.watched })),
    postCount: main.length,
    reactionCount: members.filter((m) => m.kind === 'hn_comment' || m.kind === 'hn_story').length,
    publishers,
    hn: hn ? { points: j<any>(hn.meta, {}).points ?? 0, comments: j<any>(hn.meta, {}).comments ?? 0, url: hn.url } : null,
    relevance: { tier: isNew || updatedSince ? (rel.base + 1.5 >= 6 ? 'hoch' : rel.base + 1.5 >= 3.5 ? 'mittel' : 'niedrig') : rel.tier, reasons },
    score: rel.base + (isNew ? 1.5 : updatedSince ? 1 : 0),
    isNew,
    updatedSince,
    hasDiscussion: !!c.has_discussion,
    read: !!state?.read_at,
    changedSinceRead: !!state?.read_at && state.read_signature !== c.signature,
    bookmarked: !!state?.bookmarked_at,
    primaryUrl: main.find((m) => m.id === c.primary_post_id)?.url ?? main[0]?.url,
    market: market.kinds || market.statements?.length || market.filings?.length
      ? {
          labels: market.labels ?? [],
          tickers: market.tickers ?? [],
          significance: market.significance ?? 0,
          speakers: [...new Map((market.statements ?? []).filter((s) => !s.commentary).map((s) => [s.entityId ?? s.name, { id: s.entityId ?? s.name, entityId: s.entityId ?? null, name: s.name, role: s.role, origin: s.origin, viaX: s.viaX }])).values()].slice(0, 4),
          filings: (market.filings ?? []).length,
          context: market.context ?? null,
          companies: (market.companies ?? []).slice(0, 5),
          // Overview cards show at most one material update; the full development stays in the detail view.
          latestUpdate: [...(market.developments ?? [])].reverse().find((d) => d.kind === 'update' || d.kind === 'correction') ?? null,
          topStatement: (() => {
            const s = (market.statements ?? []).filter((x) => !x.commentary && x.claim).sort((a, b) => Number(b.origin === 'own') - Number(a.origin === 'own') || Number(!!b.entityId) - Number(!!a.entityId))[0];
            return s ? { name: s.name, role: s.role, claim: s.claim, origin: s.origin, occasion: s.occasion ?? null, publisher: s.publisher, url: s.url, at: s.at, dateKind: s.dateKind } : null;
          })(),
          reportedMoves: (market.reportedMoves ?? []).slice(-2),
          // A card in the event list needs a real market event: not only commentary, not only a routine filing.
          isEvent: !market.headlineOnlyCommentary && (market.kinds ?? []).some((k) => k !== 'filing'),
          quotes: [] as any[],
        }
      : null,
  };
}

function loadItems(db: DB, clusters: Row[], since: string) {
  const L = lookups(db);
  if (!clusters.length) return [];
  const ids = clusters.map((c) => Number(c.id));
  const members = all(db, `SELECT id, cluster_id, source_id, kind, status, meta, url, fetched_at, novelty FROM posts WHERE cluster_id IN (${ids.join(',')})`);
  const states = new Map(all(db, `SELECT * FROM user_state WHERE cluster_id IN (${ids.join(',')})`).map((s) => [s.cluster_id, s]));
  const byCluster = new Map<number, Row[]>();
  for (const m of members) byCluster.set(m.cluster_id, [...(byCluster.get(m.cluster_id) ?? []), m]);
  const items = clusters.map((c) => listItem(c, L, since, states.get(c.id), byCluster.get(c.id) ?? []));
  // Price data only if a quote provider is configured; never inferred from reports.
  const tickers = [...new Set(items.flatMap((i) => i.market?.tickers ?? []))];
  const q = new Map(quotesFor(db, tickers).map((x) => [x.ticker, x]));
  for (const i of items) if (i.market) i.market.quotes = i.market.tickers.map((t) => q.get(t)).filter(Boolean);
  return items;
}

function ftsClusterIds(db: DB, q: string): number[] {
  const terms = q
    .toLowerCase()
    .split(/[^\p{L}\p{N}.+#-]+/u)
    .filter((t) => t.length >= 2)
    .slice(0, 8);
  if (!terms.length) return [];
  const match = terms.map((t) => `"${t.replace(/"/g, '')}"*`).join(' AND ');
  try {
    return all(
      db,
      `SELECT p.cluster_id id, MIN(f.r) r FROM (SELECT rowid, bm25(posts_fts, 4.0, 1.0, 0.5) r FROM posts_fts WHERE posts_fts MATCH ? ORDER BY r LIMIT 1500) f
       JOIN posts p ON p.id = f.rowid WHERE p.cluster_id IS NOT NULL AND p.status = 'active' GROUP BY p.cluster_id ORDER BY r LIMIT 300`,
      match,
    ).map((r) => r.id);
  } catch (e) {
    console.error('[search]', (e as Error).message);
    return [];
  }
}

const SourceInput = z.object({
  kind: z.enum(['rss', 'github', 'arxiv']),
  name: z.string().min(2).max(120).optional(),
  url: z.string().max(500).optional(),
  repo: z.string().max(140).optional(),
  query: z.string().max(400).optional(),
  publisher: z.string().max(120).optional(),
  role: z.enum(['primary', 'research', 'media', 'analysis', 'person', 'community']).default('media'),
  topic_hints: z.array(z.string()).max(10).default([]),
  entity_id: z.string().max(80).nullable().optional(),
  interval_minutes: z.number().int().min(15).max(1440).default(60),
});

const EntityInput = z.object({
  type: z.enum(['person', 'org', 'project']),
  name: z.string().min(2).max(120),
  aliases: z.array(z.string().max(80)).max(10).default([]),
  role: z.string().max(200).default(''),
  topics: z.array(z.string()).max(10).default([]),
  homepage: z.string().url().max(300).nullable().optional(),
  github: z.string().regex(/^[\w.-]{1,60}$/).nullable().optional(),
  x_handle: z
    .string()
    .regex(/^@?\w{1,15}$/)
    .nullable()
    .optional(),
  watched: z.boolean().default(true),
});

const TopicInput = z.object({
  name: z.string().min(2).max(60),
  description: z.string().max(300).default(''),
  keywords: z.array(z.string().min(2).max(60)).min(1).max(80),
  enabled: z.boolean().default(true),
});

function slug(s: string) {
  return s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\w]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const { db, cfg, jobs } = deps;
  const app = Fastify({ logger: false, bodyLimit: 256 * 1024 });

  // Local-only tool: reject foreign Host headers (DNS rebinding) and require a custom header on mutations (CSRF).
  app.addHook('onRequest', async (req, reply) => {
    const host = String(req.headers.host ?? '').replace(/:\d+$/, '');
    const allowedHosts = new Set(['localhost', '127.0.0.1', '[::1]', cfg.host, ...(process.env.ALLOWED_HOSTS ?? '').split(',').filter(Boolean)]);
    if (!allowedHosts.has(host)) return reply.code(403).send({ error: 'Host nicht erlaubt' });
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.url.startsWith('/api/') && req.headers['x-radar-client'] !== '1') {
      return reply.code(403).send({ error: 'Fehlender Client-Header' });
    }
  });
  app.addHook('onSend', async (_req, reply, payload) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'no-referrer');
    reply.header('content-security-policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'");
    return payload;
  });
  app.setErrorHandler((err: any, _req, reply) => {
    const status = err.statusCode ?? (err instanceof z.ZodError ? 400 : 500);
    reply.code(status).send({ error: err instanceof z.ZodError ? 'Ungültige Eingabe' : err.message, details: err instanceof z.ZodError ? err.issues : undefined });
  });

  // ------------------------------------------------------------ overview / visit
  app.post('/api/visit', async () => visitWindow(db, true));

  app.get('/api/overview', async () => {
    const v = visitWindow(db, false);
    const counts = one(db, `SELECT (SELECT COUNT(*) FROM posts WHERE status='active') posts, (SELECT COUNT(*) FROM clusters WHERE status='active') clusters, (SELECT COUNT(*) FROM sources WHERE enabled=1) sources`);
    const health = all(db, `SELECT connection, COUNT(*) n FROM sources WHERE enabled=1 GROUP BY connection`);
    const lastCycle = one(db, `SELECT last_finished_at FROM jobs WHERE name='cycle'`);
    return {
      ...v,
      counts,
      health: Object.fromEntries(health.map((h) => [h.connection, h.n])),
      llm: { enabled: llmEnabled(cfg), provider: cfg.llm.provider, model: llmEnabled(cfg) ? cfg.llm.model : null },
      job: { ...jobs.state, finishedAt: jobs.state.finishedAt ?? lastCycle?.last_finished_at ?? null },
      topics: all(db, 'SELECT id, name, enabled FROM topics ORDER BY sort, name'),
    };
  });

  // ------------------------------------------------------------ briefing
  app.get('/api/briefing', async () => {
    const { since, firstVisit } = visitWindow(db, false);
    // Pool: since the last visit, but at least 48 hours (fallback "zuletzt wesentlich").
    const poolFrom = new Date(Math.min(Date.parse(since), Date.now() - 2 * DAY)).toISOString();
    const recent = all(db, `SELECT * FROM clusters WHERE status='active' AND topic_ids <> '[]' AND last_updated_at > ? ORDER BY score DESC LIMIT 400`, poolFrom);
    const items = loadItems(db, recent, since).filter((i) => i.topics.length);
    const fresh = items.filter((i) => i.isNew).sort((a, b) => b.score - a.score);
    const updates = items.filter((i) => i.updatedSince).sort((a, b) => b.materiality - a.materiality || b.score - a.score);
    const disputed = loadItems(db, all(db, `SELECT * FROM clusters WHERE status='active' AND has_discussion=1 AND topic_ids <> '[]' AND last_updated_at > ? ORDER BY score DESC LIMIT 6`, new Date(Date.now() - 7 * DAY).toISOString()), since);
    // The two-minute block: at most five material developments across all topics.
    let essentials = pickHighlights(items, 5);
    const essentialsMode = essentials.length ? 'since' : 'recent';
    if (!essentials.length) essentials = recentMaterial(items, 3);
    const essentialIds = new Set(essentials.map((i) => i.id));
    const top = fresh.filter((i) => !essentialIds.has(i.id)).sort((a, b) => b.materiality - a.materiality || b.score - a.score).slice(0, 10);
    const mustRead = top
      .filter((i) => i.relevance.tier !== 'niedrig')
      .slice(0, 6)
      .map((i) => {
        const p = one(db, `SELECT p.title, p.url, s.name source, s.role FROM clusters c JOIN posts p ON p.id=c.primary_post_id JOIN sources s ON s.id=p.source_id WHERE c.id=?`, i.id);
        return p ? { clusterId: i.id, title: p.title, url: p.url, source: p.source, role: p.role, why: i.claimLabel } : null;
      })
      .filter(Boolean);
    const byVerification = { confirmed: 0, corroborated: 0, disputed: 0, unclear: 0 } as Record<string, number>;
    for (const i of fresh) byVerification[i.verification] = (byVerification[i.verification] ?? 0) + 1;
    const byTopic = new Map<string, number>();
    for (const i of fresh) for (const t of i.topics) byTopic.set(t.name, (byTopic.get(t.name) ?? 0) + 1);
    const failing = all(db, `SELECT id, name, connection, last_error, last_success_at FROM sources WHERE enabled=1 AND connection NOT IN ('connected','pending')`);
    const stale = all(db, `SELECT id, name, last_success_at FROM sources WHERE enabled=1 AND connection='connected' AND last_success_at < ?`, new Date(Date.now() - DAY).toISOString());
    // Main block: market-moving events and statements of watched people (at least the last 48 hours).
    const marketFrom = new Date(Math.min(Date.parse(since), Date.now() - 2 * DAY)).toISOString();
    const marketItems = marketEvents(db, marketFrom, since).slice(0, 8);
    const statements = statementList(db, marketFrom, true).slice(0, 12);
    const filings = recentFilings(new Date(Date.now() - 7 * DAY).toISOString(), 5);
    return {
      since,
      firstVisit,
      newCount: fresh.length,
      updatedCount: updates.length,
      byVerification,
      byTopic: [...byTopic].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n),
      market: { from: marketFrom, items: marketItems, statements, filings },
      essentials,
      essentialsMode,
      top,
      updates: updates.filter((i) => !essentialIds.has(i.id)).slice(0, 8),
      disputed,
      mustRead,
      dataHealth: { failing, stale, lastCycle: one(db, `SELECT * FROM jobs WHERE name='cycle'`) ?? null, llm: llmEnabled(cfg) },
    };
  });

  function recentFilings(from: string, limit = 60) {
    return all(
      db,
      `SELECT p.id, p.title, p.url, p.published_at, p.meta, p.cluster_id FROM posts p JOIN sources s ON s.id = p.source_id
       WHERE s.kind = 'sec' AND p.status = 'active' AND p.published_at > ? ORDER BY p.published_at DESC LIMIT ?`,
      from,
      limit,
    ).map((p) => {
      const m = j<any>(p.meta, {});
      return { id: p.id, clusterId: p.cluster_id, title: p.title, url: p.url, at: p.published_at, company: m.publisher, entityId: m.entityId ?? null, ticker: m.ticker ?? null, items: (m.filing?.items ?? []).map((i: string) => ({ code: i, label: SEC_ITEMS[i]?.label ?? '' })), kinds: m.marketKinds ?? [], docs: m.filing?.docs ?? [] };
    });
  }

  // ------------------------------------------------------------ feed
  app.get('/api/clusters', async (req) => {
    const qs = req.query as Record<string, string>;
    const { since } = visitWindow(db, false);
    const conds = [`c.status='active'`];
    const params: any[] = [];
    if (qs.includeOffTopic !== '1') conds.push(`c.topic_ids <> '[]'`);
    if (qs.topic) {
      conds.push(`EXISTS (SELECT 1 FROM json_each(c.topic_ids) WHERE value = ?)`);
      params.push(qs.topic);
    }
    if (qs.entity) {
      conds.push(`EXISTS (SELECT 1 FROM json_each(c.entity_ids) WHERE value = ?)`);
      params.push(qs.entity);
    }
    if (qs.claim) {
      conds.push('c.claim_type = ?');
      params.push(qs.claim);
    }
    if (qs.verification) {
      conds.push('c.verification = ?');
      params.push(qs.verification);
    }
    if (qs.view === 'bookmarks') conds.push(`EXISTS (SELECT 1 FROM user_state u WHERE u.cluster_id=c.id AND u.bookmarked_at IS NOT NULL)`);
    if (qs.view === 'unread') conds.push(`NOT EXISTS (SELECT 1 FROM user_state u WHERE u.cluster_id=c.id AND u.read_at IS NOT NULL AND u.read_signature = c.signature)`);
    if (qs.view === 'discussions') conds.push('c.has_discussion = 1');
    if (qs.view === 'watchlist') conds.push(`EXISTS (SELECT 1 FROM json_each(c.entity_ids) je JOIN entities e ON e.id = je.value WHERE e.watched = 1)`);
    if (qs.view === 'primary') conds.push(`json_extract(c.evidence, '$.level') IN ('filing','official','original_statement','research')`);
    if (qs.view === 'threads') conds.push(`c.has_discussion = 0 AND (SELECT COUNT(*) FROM posts x WHERE x.cluster_id = c.id AND x.kind = 'hn_comment' AND x.status = 'active') >= 3`);
    if (qs.days) {
      conds.push('c.last_updated_at > ?');
      params.push(new Date(Date.now() - Number(qs.days) * DAY).toISOString());
    }
    let searchOrder: Map<number, number> | null = null;
    if (qs.q) {
      const ids = ftsClusterIds(db, qs.q);
      searchOrder = new Map(ids.map((id, i) => [id, i]));
      conds.push(`c.id IN (${ids.length ? ids.join(',') : '0'})`);
    }
    const order = qs.sort === 'time' ? 'c.last_updated_at DESC' : 'c.score DESC, c.last_updated_at DESC';
    const limit = Math.min(Number(qs.limit ?? 60), 200);
    const offset = Number(qs.offset ?? 0);
    const total = one(db, `SELECT COUNT(*) n FROM clusters c WHERE ${conds.join(' AND ')}`, ...params)?.n ?? 0;
    let rows: Row[];
    if (searchOrder && qs.sort !== 'time') {
      // Search: best text match first, relevance as a tie-breaker.
      const so = searchOrder;
      rows = all(db, `SELECT c.* FROM clusters c WHERE ${conds.join(' AND ')}`, ...params)
        .sort((a, b) => (so.get(a.id) ?? 999) - (so.get(b.id) ?? 999) - (b.score - a.score) * 2)
        .slice(offset, offset + limit);
    } else rows = all(db, `SELECT c.* FROM clusters c WHERE ${conds.join(' AND ')} ORDER BY ${order} LIMIT ? OFFSET ?`, ...params, limit, offset);
    let items: any[] = loadItems(db, rows, since);
    if (qs.sort !== 'time' && !searchOrder) items = items.sort((a, b) => b.score - a.score);
    if (qs.view === 'discussions') items = items.map((i) => ({ ...i, objections: objectionsFor(i.id) }));
    return { total, items, since };
  });

  /** Concrete objections from the sources of an event: a sentence with a strong caveat, attributed to its publisher. */
  function objectionsFor(clusterId: number) {
    const L = lookups(db);
    const out: { text: string; publisher: string; postId: number; url: string; kind: string }[] = [];
    for (const m of all(db, `SELECT * FROM posts WHERE cluster_id = ? AND status='active' ORDER BY published_at`, clusterId)) {
      const s = sentences(String(m.content_text ?? '').slice(0, 3000)).find((x) => strongCaveatMarker(x) && x.length >= 30 && x.length < 320);
      if (s) out.push({ text: s, publisher: m.kind === 'hn_comment' ? 'HN-Kommentar' : publisherOf(m, L.sources) || 'Quelle', postId: m.id, url: m.url, kind: m.kind });
      if (out.length >= 3) break;
    }
    return out;
  }

  // Live preview for topic rules: which recent posts would match these keywords and why.
  app.post('/api/topics/preview', async (req) => {
    const body = z.object({ keywords: z.array(z.string().min(1).max(80)).max(60), exclude: z.array(z.string().max(80)).max(60).optional() }).parse(req.body);
    const kws = body.keywords.map((k) => k.trim()).filter(Boolean);
    const excl = (body.exclude ?? []).map((k) => k.trim()).filter(Boolean);
    if (!kws.length) return { items: [], scanned: 0 };
    const rx = kws.map((k) => ({ k, re: termRegex(k) }));
    const ex = excl.map((k) => termRegex(k));
    const posts = all(db, `SELECT id, title, content_text, url, cluster_id, published_at FROM posts WHERE status='active' AND kind <> 'hn_comment' AND fetched_at > ? ORDER BY published_at DESC LIMIT 1500`, new Date(Date.now() - 14 * DAY).toISOString());
    const items: any[] = [];
    for (const p of posts) {
      const text = `${p.title ?? ''} ${String(p.content_text ?? '').slice(0, 1500)}`;
      if (ex.some((re) => re.test(text))) continue;
      const matched = rx.filter((r) => r.re.test(text)).map((r) => r.k);
      if (!matched.length) continue;
      items.push({ id: p.id, title: p.title, url: p.url, clusterId: p.cluster_id, at: p.published_at, matched, inTitle: rx.filter((r) => r.re.test(p.title ?? '')).map((r) => r.k) });
    }
    return { scanned: posts.length, total: items.length, items: items.slice(0, 25) };
  });

  app.get('/api/clusters/:id', async (req, reply) => {
    const requested = Number((req.params as any).id);
    // Old ids of merged events still work (direct links, bookmarks).
    const id = resolveClusterId(db, requested);
    const c = id ? one(db, 'SELECT * FROM clusters WHERE id=?', id) : undefined;
    if (!c || !id) return reply.code(404).send({ error: 'Meldung nicht gefunden' });
    const { since } = visitWindow(db, false);
    const L = lookups(db);
    const members = all(db, `SELECT * FROM posts WHERE cluster_id=? ORDER BY COALESCE(published_at, fetched_at)`, id);
    const item = listItem(c, L, since, one(db, 'SELECT * FROM user_state WHERE cluster_id=?', id), members);
    const posts = members.map((m) => {
      const s = L.sources.get(m.source_id);
      const meta = j<any>(m.meta, {});
      return {
        id: m.id,
        status: m.status,
        title: m.title,
        url: m.url,
        kind: m.kind,
        source: { id: s?.id, name: s?.name, publisher: publisherOf(m, L.sources), role: s?.role, terms: s?.terms_note, aggregator: meta.aggregator ?? null },
        author: m.author,
        authorEntity: m.author_entity_id ? { id: m.author_entity_id, name: L.entities.get(m.author_entity_id)?.name } : null,
        authorConfidence: m.author_confidence,
        publishedAt: m.published_at,
        fetchedAt: m.fetched_at,
        eventDate: m.event_date,
        claimType: m.claim_type,
        claimReason: m.claim_reason,
        novelty: m.novelty,
        noveltyNote: m.novelty_note,
        revision: m.revision,
        excerpt: isTitleEcho(m.content_text ?? '', m.title) ? '' : truncate(m.content_text ?? '', m.kind === 'hn_comment' ? 600 : 700),
        links: j<string[]>(m.links, []).slice(0, 12),
        meta: { statementBy: (meta.statementBy ?? []).map((id: string) => L.entities.get(id)?.name ?? id), viaX: !!meta.viaX, marketKinds: meta.marketKinds ?? [], filing: meta.filing ?? null, points: meta.points, comments: meta.comments, tag: meta.tag, repo: meta.repo, repoUrl: meta.repoUrl, version: meta.version, pdf: meta.pdf, alsoIn: meta.alsoIn, injectionSuspect: !!meta.injectionSuspect, copyOf: meta.copyOf, targetUrl: meta.targetUrl, prerelease: meta.prerelease },
      };
    });
    const events = all(db, `SELECT * FROM cluster_events WHERE cluster_id=? ORDER BY at`, id);
    const revisions = all(db, `SELECT r.* FROM post_revisions r JOIN posts p ON p.id=r.post_id WHERE p.cluster_id=? ORDER BY r.changed_at`, id);
    const docs = [...new Set(posts.flatMap((p) => [...p.links, p.meta.repoUrl].filter((l): l is string => typeof l === 'string' && /github\.com\/[^/]+\/[^/]+|docs\.|\/docs\/|readthedocs|huggingface\.co\/[^/]+\/[^/]+|arxiv\.org\/abs/.test(l))))].slice(0, 10);
    const marketFull = j<MarketContext>(c.market, {});
    return { ...item, redirectedFrom: requested !== id ? requested : null, evidenceFull: j(c.evidence, {}), quotes: quotesFor(db, marketFull.tickers ?? []), quotesEnabled: quotesEnabled(cfg), summaryFull: j(c.summary, null), marketFull, posts, events, revisions, docs, signature: c.signature };
  });

  app.post('/api/clusters/:id/read', async (req) => {
    const id = resolveClusterId(db, Number((req.params as any).id)) ?? Number((req.params as any).id);
    const read = (req.body as any)?.read !== false;
    const sig = one(db, 'SELECT signature FROM clusters WHERE id=?', id)?.signature ?? '';
    run(db, `INSERT INTO user_state(cluster_id, read_at, read_signature) VALUES(?,?,?) ON CONFLICT(cluster_id) DO UPDATE SET read_at=excluded.read_at, read_signature=excluded.read_signature`, id, read ? nowIso() : null, read ? sig : null);
    return { ok: true };
  });

  app.post('/api/clusters/:id/bookmark', async (req) => {
    const id = resolveClusterId(db, Number((req.params as any).id)) ?? Number((req.params as any).id);
    const on = (req.body as any)?.on !== false;
    run(db, `INSERT INTO user_state(cluster_id, bookmarked_at) VALUES(?,?) ON CONFLICT(cluster_id) DO UPDATE SET bookmarked_at=excluded.bookmarked_at`, id, on ? nowIso() : null);
    return { ok: true };
  });

  app.post('/api/clusters/read-all', async (req) => {
    const ids = z.array(z.number().int()).max(500).parse((req.body as any)?.ids ?? []);
    for (const id of ids) {
      const sig = one(db, 'SELECT signature FROM clusters WHERE id=?', id)?.signature ?? '';
      run(db, `INSERT INTO user_state(cluster_id, read_at, read_signature) VALUES(?,?,?) ON CONFLICT(cluster_id) DO UPDATE SET read_at=excluded.read_at, read_signature=excluded.read_signature`, id, nowIso(), sig);
    }
    return { ok: true, n: ids.length };
  });

  // Deletion request for a single post (e.g. author asked for removal); content is purged, a tombstone remains.
  app.delete('/api/posts/:id', async (req) => {
    const id = Number((req.params as any).id);
    removePost(db, id, 'Auf Wunsch gelöscht');
    const touched = processPending(db);
    rankClusters(db, touched);
    return { ok: true };
  });

  // ------------------------------------------------------------ markets & statements
  function marketEvents(db: DB, from: string, since: string, kind?: string) {
    const rows = all(
      db,
      `SELECT * FROM clusters WHERE status='active' AND json_extract(market, '$.kinds[0]') IS NOT NULL
         AND EXISTS (SELECT 1 FROM json_each(topic_ids) WHERE value = 'boerse') AND last_updated_at > ?
         ${kind ? `AND EXISTS (SELECT 1 FROM json_each(market, '$.kinds') WHERE value = ?)` : ''}
       ORDER BY score DESC LIMIT 200`,
      ...(kind ? [from, kind] : [from]),
    );
    const items = loadItems(db, rows, since).filter((i) => i.market?.isEvent);
    // Materiality first (type, watchlist, evidence), then the general relevance – not article volume.
    return items.sort((a, b) => b.materiality * 1.5 + b.score - (a.materiality * 1.5 + a.score));
  }

  /**
   * Statements grouped per speaker and remark: reports about the same remark (same event, same quoted phrase or
   * nearly identical wording within four days) form one entry with several reports. Content comes first.
   */
  function statementList(db: DB, from: string, watchedOnly: boolean, filter?: { entityId?: string; aboutOrg?: string }) {
    const watched = new Set(all(db, 'SELECT id FROM entities WHERE watched=1').map((r) => r.id));
    const rows = all(db, `SELECT id, title, market, last_updated_at FROM clusters WHERE status='active' AND json_array_length(market, '$.statements') > 0 AND last_updated_at > ?`, from);
    const tokens = (s: string) => new Set(s.toLowerCase().replace(/[^\p{L}\p{N} ]+/gu, ' ').split(/\s+/).filter((w) => w.length > 2));
    const similar = (a: string, b: string) => {
      const ta = tokens(a);
      const tb = tokens(b);
      let n = 0;
      for (const t of ta) if (tb.has(t)) n++;
      return n / Math.max(1, Math.min(ta.size, tb.size)) >= 0.6;
    };
    const groups: any[] = [];
    for (const r of rows) {
      const market = j<MarketContext>(r.market, {});
      for (const s of market.statements ?? []) {
        if (watchedOnly && !(s.entityId && watched.has(s.entityId))) continue;
        if (filter?.entityId && s.entityId !== filter.entityId) continue;
        if (s.at && s.at < from) continue;
        const speaker = s.entityId ?? s.name;
        const g = groups.find(
          (x) =>
            x.speaker === speaker &&
            (x.clusterIds.includes(r.id) ||
              (s.at && x.lastAt && Math.abs(Date.parse(s.at) - Date.parse(x.lastAt)) < 4 * DAY &&
                ((s.quoteKey && x.quoteKeys.some((q: string) => phraseSimilar(q, s.quoteKey!))) || (s.claim && x.claim && similar(s.claim, x.claim))))),
        );
        const report = { postId: s.postId, publisher: s.publisher, at: s.at, title: s.title, url: s.url, origin: s.origin, clusterId: r.id };
        if (!g) {
          groups.push({
            key: `${speaker}:${r.id}:${s.postId}`,
            speaker,
            entityId: s.entityId,
            name: s.name,
            role: s.role,
            watched: !!(s.entityId && watched.has(s.entityId)),
            clusterId: r.id,
            clusterIds: [r.id],
            clusterTitle: r.title,
            origin: s.origin,
            viaX: s.viaX,
            claim: s.claim || s.title,
            quote: s.origin === 'own' ? (s.quote ?? null) : null,
            url: s.origin === 'own' ? s.url : null,
            occasion: s.occasion ?? null,
            dateKind: s.dateKind ?? (s.origin === 'own' ? 'statement' : 'publication'),
            quoteKeys: s.quoteKey ? [s.quoteKey] : [],
            about: s.about ?? [],
            context: s.title,
            commentary: !!s.commentary,
            firstAt: s.at,
            lastAt: s.at,
            reports: [report],
          });
          continue;
        }
        if (!g.clusterIds.includes(r.id)) g.clusterIds.push(r.id);
        if (s.origin === 'own') {
          g.origin = 'own';
          g.quote = s.quote ?? g.quote;
          g.url = s.url;
          g.claim = s.claim || g.claim;
          g.dateKind = 'statement';
        }
        if (s.quoteKey && !g.quoteKeys.includes(s.quoteKey)) g.quoteKeys.push(s.quoteKey);
        g.occasion ??= s.occasion ?? null;
        g.viaX ||= s.viaX;
        g.commentary &&= !!s.commentary;
        g.about = [...new Set([...g.about, ...(s.about ?? [])])];
        if (s.at && (!g.firstAt || s.at < g.firstAt)) {
          g.firstAt = s.at;
          g.context = s.title;
          if (g.origin !== 'own' && s.claim) g.claim = s.claim;
        }
        if (s.at && (!g.lastAt || s.at > g.lastAt)) g.lastAt = s.at;
        if (!g.reports.some((x: any) => x.postId === s.postId)) g.reports.push(report);
      }
    }
    return groups
      .map((g) => {
        const reports = g.reports.sort((a: any, b: any) => String(a.at).localeCompare(String(b.at)));
        const outlets = [...new Set(reports.map((x: any) => x.publisher))];
        // Best available evidence: the original if fetched, otherwise the earliest report.
        const best = g.origin === 'own' ? { label: 'Original', url: g.url } : { label: `Erstbericht (${reports[0].publisher})`, url: reports[0].url };
        const evidence = g.origin === 'own' ? 'Original abgerufen' : `Wiedergabe in ${outlets.length} ${outlets.length === 1 ? 'Medium' : 'Medien'} – Original nicht geprüft`;
        // The event the remark belongs to: the cluster holding most of its reports.
        const counts = new Map<number, number>();
        for (const x of reports) counts.set(x.clusterId, (counts.get(x.clusterId) ?? 0) + 1);
        const clusterId = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
        return { ...g, reports, best, evidence, clusterId, clusterTitle: rows.find((r) => r.id === clusterId)?.title ?? g.clusterTitle };
      })
      .sort((a, b) => Number(b.watched && !b.commentary) - Number(a.watched && !a.commentary) || String(b.lastAt).localeCompare(String(a.lastAt)));
  }

  /** Minimum materiality for the two-minute block (event type + watched company/person + evidence, see rank.ts). */
  const MATERIAL_MIN = 2.5;
  /** Top developments: new or materially updated, substantial, most material first – at most `limit`. */
  function pickHighlights<T extends { isNew: boolean; updatedSince: boolean; materiality: number; lastMaterialAt: string }>(items: T[], limit = 5): T[] {
    const fresh = (i: T) => 0.6 + 0.4 * Math.exp(-(Date.now() - Date.parse(i.lastMaterialAt)) / (48 * 3600_000));
    return items
      .filter((i) => (i.isNew || i.updatedSince) && i.materiality >= MATERIAL_MIN)
      .sort((a, b) => b.materiality * fresh(b) - a.materiality * fresh(a))
      .slice(0, limit);
  }
  /** When nothing material happened since the last visit: the most material developments of the last 48 hours, marked as already known. */
  function recentMaterial<T extends { materiality: number; lastMaterialAt: string }>(items: T[], limit = 3): T[] {
    const cutoff = Date.now() - 2 * DAY;
    return items
      .filter((i) => i.materiality >= MATERIAL_MIN && Date.parse(i.lastMaterialAt) > cutoff)
      .sort((a, b) => b.materiality - a.materiality)
      .slice(0, limit);
  }
  /** Short, understandable reason for a failing source. */
  function friendlyError(raw: string | null): string {
    const e = String(raw ?? '');
    if (/EPROTO|SSL|TLS|handshake/i.test(e)) return 'Server lehnt die verschlüsselte Verbindung ab – neuer Versuch folgt automatisch';
    if (/Zeitüberschreitung|timeout|ETIMEDOUT/i.test(e)) return 'Zeitüberschreitung – neuer Versuch folgt automatisch';
    if (/ENOTFOUND|EAI_AGAIN/i.test(e)) return 'Adresse nicht auflösbar (DNS)';
    if (/ECONNREFUSED|ECONNRESET/i.test(e)) return 'Verbindung abgebrochen – neuer Versuch folgt automatisch';
    const http = e.match(/HTTP (\d{3})/);
    if (http) return `Server antwortet mit HTTP ${http[1]}`;
    if (/kein RSS|Feed-Format/i.test(e)) return 'Antwort ist kein gültiger Feed';
    return e.slice(0, 120) || 'Fehler';
  }

  function ingestStatus() {
    const enabled = all(db, `SELECT id, name, kind, connection, last_error, last_success_at, consecutive_failures FROM sources WHERE enabled=1`);
    const lastSuccessAt = enabled.map((s) => s.last_success_at).filter(Boolean).sort().pop() ?? null;
    const problems = enabled
      .filter((s) => !['connected', 'pending'].includes(s.connection))
      .map((s) => ({
        id: s.id,
        name: s.name,
        connection: s.connection,
        message: s.connection === 'needs_credentials' ? 'Zugang fehlt' : s.connection === 'budget_exhausted' ? 'Budget erreicht' : friendlyError(s.last_error),
        lastSuccessAt: s.last_success_at,
      }));
    const stale = enabled.filter((s) => s.connection === 'connected' && s.last_success_at && Date.now() - Date.parse(s.last_success_at) > 6 * 3600_000).map((s) => ({ id: s.id, name: s.name, lastSuccessAt: s.last_success_at }));
    return {
      lastSuccessAt,
      lastCycleAt: one(db, `SELECT last_finished_at FROM jobs WHERE name='cycle'`)?.last_finished_at ?? null,
      running: jobs.state.running,
      phase: jobs.state.phase,
      sourcesOk: enabled.filter((s) => s.connection === 'connected').length,
      sourcesTotal: enabled.length,
      problems,
      stale,
      xConnected: one(db, `SELECT connection FROM sources WHERE id='x-watchlist'`)?.connection === 'connected',
      quotes: { enabled: quotesEnabled(cfg), provider: cfg.quotes.provider },
      llm: llmEnabled(cfg),
    };
  }

  app.get('/api/markets', async (req) => {
    const qs = req.query as Record<string, string>;
    const days = Math.min(Number(qs.days ?? 7), 60);
    const from = new Date(Date.now() - days * DAY).toISOString();
    const { since, firstVisit } = visitWindow(db, false);
    const filings = all(
      db,
      `SELECT p.id, p.title, p.url, p.published_at, p.meta, p.cluster_id FROM posts p JOIN sources s ON s.id = p.source_id
       WHERE s.kind = 'sec' AND p.status = 'active' AND p.published_at > ? ORDER BY p.published_at DESC LIMIT 60`,
      from,
    ).map((p) => {
      const m = j<any>(p.meta, {});
      return { id: p.id, clusterId: p.cluster_id, title: p.title, url: p.url, at: p.published_at, company: m.publisher, entityId: m.entityId ?? null, ticker: m.ticker ?? null, items: (m.filing?.items ?? []).map((i: string) => ({ code: i, label: SEC_ITEMS[i]?.label ?? '' })), kinds: m.marketKinds ?? [], docs: m.filing?.docs ?? [] };
    });
    const all7 = marketEvents(db, from, since);
    const kindCounts: Record<string, number> = {};
    for (const e of all7) for (const k of e.market?.labels ?? []) kindCounts[k] = (kindCounts[k] ?? 0) + 1;
    const events = qs.kind ? marketEvents(db, from, since, qs.kind) : all7;
    // Highlights: new or materially updated since the last visit (at least the last 48 hours), most significant first.
    const hFrom = new Date(Math.min(Date.parse(since), Date.now() - 2 * DAY)).toISOString();
    const hPool = Date.parse(hFrom) < Date.parse(from) ? marketEvents(db, hFrom, since) : all7;
    let highlights = pickHighlights(hPool, 5);
    const highlightsMode = highlights.length ? 'since' : 'recent';
    if (!highlights.length) highlights = recentMaterial(hPool, 3);
    const statements = statementList(db, from, qs.all !== '1').slice(0, 60);
    return {
      days,
      since,
      firstVisit,
      status: ingestStatus(),
      highlights,
      highlightsMode,
      events: events.slice(0, 60),
      kindCounts,
      statements,
      filings,
      counts: { events: all7.length, statements: statements.length, filings: filings.length },
      topicEnabled: Boolean(one(db, `SELECT enabled FROM topics WHERE id='boerse'`)?.enabled),
    };
  });
  // ------------------------------------------------------------ company / person view
  function findEntity(key: string) {
    return one(db, 'SELECT * FROM entities WHERE id = ? OR upper(ticker) = upper(?)', key, key);
  }

  /** Persons affiliated with an organisation (e.g. Jensen Huang → NVIDIA) and organisations of a person. */
  function affiliations(e: Row) {
    if (e.type === 'person') return j<string[]>(e.orgs, []).map((id) => findEntity(id)).filter(Boolean).map((o) => ({ id: o!.id, name: o!.name, ticker: o!.ticker ?? null }));
    return all(db, `SELECT id, name, role FROM entities WHERE type='person' AND EXISTS (SELECT 1 FROM json_each(orgs) WHERE value = ?)`, e.id);
  }

  app.get('/api/entity/:key', async (req, reply) => {
    const e = findEntity(decodeURIComponent((req.params as any).key));
    if (!e) return reply.code(404).send({ error: 'Unternehmen bzw. Person nicht gefunden' });
    const qs = req.query as Record<string, string>;
    const days = Math.min(Number(qs.days ?? 30), 120);
    const from = new Date(Date.now() - days * DAY).toISOString();
    const { since } = visitWindow(db, false);
    const rows = all(
      db,
      `SELECT c.* FROM clusters c WHERE c.status='active' AND c.last_updated_at > ? AND EXISTS (SELECT 1 FROM json_each(c.entity_ids) WHERE value = ?)
       ORDER BY COALESCE(c.last_material_at, c.last_updated_at) DESC LIMIT 150`,
      from,
      e.id,
    );
    const items = loadItems(db, rows, since);
    const isOrg = e.type !== 'person';
    const aff = affiliations(e);
    // Central = the event headline names the company (name, alias or ticker) or the person; or one of its people speaks.
    const names = [e.name, ...j<string[]>(e.aliases, []), ...(e.ticker ? [e.ticker] : []), ...(isOrg ? [] : [String(e.name).split(' ').slice(-1)[0]])].filter((n) => n && n.length >= 2);
    const nameRe = new RegExp(`(?<![\\p{L}\\p{N}])(?:${names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![\\p{L}\\p{N}])`, 'iu');
    const speaksHere = (i: (typeof items)[number]) => (i.market?.speakers ?? []).some((s) => s.entityId === e.id || aff.some((p: any) => p.id === s.entityId));
    const central = (i: (typeof items)[number]) => nameRe.test(i.title) || speaksHere(i);
    // Material = substantial event type/evidence (see rank.ts); pure commentary is listed under mentions.
    const material = (i: (typeof items)[number]) => i.materiality >= 2 && i.evidence?.level !== 'commentary';
    const events = items.filter((i) => central(i) && material(i)).sort((a, b) => String(b.lastMaterialAt).localeCompare(String(a.lastMaterialAt))).slice(0, 15);
    const mentions = items.filter((i) => !events.includes(i)).sort((a, b) => b.materiality - a.materiality).slice(0, 10);
    const eventIds = new Set(events.map((ev) => ev.id));
    const statements = isOrg
      ? statementList(db, from, false).filter((s) => aff.some((p: any) => p.id === s.entityId) || (s.entityId && s.clusterIds.some((id: number) => eventIds.has(id))))
      : statementList(db, from, false, { entityId: e.id });
    const filings = all(db, `SELECT p.id, p.title, p.url, p.published_at, p.meta, p.cluster_id FROM posts p WHERE p.status='active' AND json_extract(p.meta, '$.entityId') = ? AND json_extract(p.meta, '$.filing') IS NOT NULL ORDER BY p.published_at DESC LIMIT 10`, e.id).map((p) => {
      const m = j<any>(p.meta, {});
      return { id: p.id, clusterId: p.cluster_id, title: p.title, at: p.published_at, url: p.url, items: (m.filing?.items ?? []).map((i: string) => ({ code: i, label: SEC_ITEMS[i]?.label ?? '' })), docs: m.filing?.docs ?? [] };
    });
    const official = all(
      db,
      `SELECT p.id, p.title, p.url, p.published_at, p.cluster_id, s.name source FROM posts p JOIN sources s ON s.id = p.source_id
       WHERE p.status='active' AND s.entity_id = ? AND p.kind <> 'hn_comment' ORDER BY p.published_at DESC LIMIT 10`,
      e.id,
    );
    return {
      entity: { id: e.id, type: e.type, name: e.name, role: e.role, ticker: e.ticker ?? null, cik: e.cik ?? null, homepage: e.homepage ?? null, watched: !!e.watched, x_handle: e.x_handle ?? null, x_status: e.x_status },
      affiliations: aff,
      quotes: e.ticker ? quotesFor(db, [e.ticker]) : [],
      quotesEnabled: quotesEnabled(cfg),
      days,
      events,
      mentions,
      statements: statements.slice(0, 20),
      primary: { filings, official },
    };
  });

  // ------------------------------------------------------------ timeline
  app.get('/api/timeline', async (req) => {
    const qs = req.query as Record<string, string>;
    const days = Math.min(Number(qs.days ?? 30), 120);
    const from = new Date(Date.now() - days * DAY).toISOString();
    const topic = qs.topic ?? null;
    const params: any[] = [];
    let cond = `AND c.topic_ids <> '[]'`;
    if (topic) {
      cond = `AND EXISTS (SELECT 1 FROM json_each(c.topic_ids) WHERE value = ?)`;
      params.push(topic);
    }
    // Company/person filter (ticker or id).
    const ent = qs.entity ? findEntity(qs.entity) : undefined;
    if (ent) {
      cond += ` AND EXISTS (SELECT 1 FROM json_each(c.entity_ids) WHERE value = ?)`;
      params.push(ent.id);
    }
    params.push(from);
    const clusters = all(db, `SELECT c.* FROM clusters c WHERE c.status='active' ${cond} AND COALESCE(c.event_date, c.first_seen_at) > ? ORDER BY COALESCE(c.event_date, c.first_seen_at) DESC LIMIT 200`, ...params);
    const { since } = visitWindow(db, false);
    const items = loadItems(db, clusters, since);
    const ids = clusters.map((c) => c.id);
    const events = ids.length ? all(db, `SELECT e.*, p.title post_title, p.url post_url FROM cluster_events e LEFT JOIN posts p ON p.id=e.post_id WHERE e.cluster_id IN (${ids.join(',')}) AND e.type IN ('release','new_info','correction','content_updated','dispute','removed','created') ORDER BY e.at DESC`) : [];
    const changes = all(
      db,
      `SELECT pc.*, e.name entity_name, a.title a_title, a.url a_url, a.published_at a_date, a.content_text a_text, b.title b_title, b.url b_url, b.published_at b_date, b.content_text b_text
       FROM position_changes pc JOIN entities e ON e.id=pc.entity_id JOIN posts a ON a.id=pc.earlier_post_id JOIN posts b ON b.id=pc.later_post_id ${topic ? 'WHERE pc.topic_id = ?' : ''} ORDER BY pc.created_at DESC`,
      ...(topic ? [topic] : []),
    ).map((r) => ({ ...r, a_text: truncate(r.a_text ?? '', 400), b_text: truncate(r.b_text ?? '', 400) }));
    return { topic, entity: ent ? { id: ent.id, name: ent.name, type: ent.type, ticker: ent.ticker ?? null } : null, days, items, events, positionChanges: changes, positionChangesAvailable: llmEnabled(cfg) };
  });

  // ------------------------------------------------------------ research
  app.post('/api/research', async (req) => {
    const body = z.object({ question: z.string().min(3).max(500), clusterId: z.number().int().optional() }).parse(req.body);
    return answerQuestion(db, cfg, body.question, { clusterId: body.clusterId });
  });
  app.get('/api/research/history', async () => all(db, 'SELECT id, at, question FROM research_queries ORDER BY id DESC LIMIT 30'));
  app.get('/api/research/:id', async (req, reply) => {
    const r = one(db, 'SELECT * FROM research_queries WHERE id=?', Number((req.params as any).id));
    return r ? j(r.answer, {}) : reply.code(404).send({ error: 'Nicht gefunden' });
  });

  // ------------------------------------------------------------ topics
  app.get('/api/topics', async () => {
    const counts = new Map(all(db, `SELECT value t, COUNT(*) n FROM clusters, json_each(clusters.topic_ids) WHERE status='active' GROUP BY value`).map((r) => [r.t, r.n]));
    return all(db, 'SELECT * FROM topics ORDER BY sort, name').map((t) => ({ ...t, keywords: j(t.keywords, []), enabled: !!t.enabled, clusters: counts.get(t.id) ?? 0 }));
  });
  const reprocessAll = () => {
    reenrichAll(db);
    rankClusters(db);
  };
  app.post('/api/topics', async (req) => {
    const t = TopicInput.parse(req.body);
    const id = slug(t.name) || `thema-${Date.now()}`;
    run(db, `INSERT INTO topics(id,name,description,keywords,enabled,sort,created_at) VALUES(?,?,?,?,?,?,?)`, id, t.name, t.description, JSON.stringify(t.keywords), t.enabled ? 1 : 0, 100, nowIso());
    reprocessAll();
    return { ok: true, id };
  });
  app.patch('/api/topics/:id', async (req) => {
    const id = (req.params as any).id;
    const t = TopicInput.partial().parse(req.body);
    const cur = one(db, 'SELECT * FROM topics WHERE id=?', id);
    if (!cur) throw Object.assign(new Error('Thema nicht gefunden'), { statusCode: 404 });
    run(db, 'UPDATE topics SET name=?, description=?, keywords=?, enabled=? WHERE id=?', t.name ?? cur.name, t.description ?? cur.description, JSON.stringify(t.keywords ?? j(cur.keywords, [])), t.enabled === undefined ? cur.enabled : t.enabled ? 1 : 0, id);
    reprocessAll();
    return { ok: true };
  });
  app.delete('/api/topics/:id', async (req) => {
    run(db, 'DELETE FROM topics WHERE id=?', (req.params as any).id);
    reprocessAll();
    return { ok: true };
  });

  // ------------------------------------------------------------ entities / watchlist
  app.get('/api/entities', async () => {
    const mentions = new Map(all(db, `SELECT value e, COUNT(*) n, MAX(last_updated_at) last FROM clusters, json_each(clusters.entity_ids) WHERE status='active' GROUP BY value`).map((r) => [r.e, r]));
    const authored = new Map(all(db, `SELECT author_entity_id e, COUNT(*) n FROM posts WHERE status='active' AND author_confidence='verified' GROUP BY author_entity_id`).map((r) => [r.e, r.n]));
    const channels = all(db, 'SELECT id, name, entity_id, connection, enabled FROM sources WHERE entity_id IS NOT NULL');
    // Latest material event per company/person and latest statement per person (or company spokesperson).
    const recent = all(db, `SELECT id, title, market, last_material_at, last_updated_at, relevance FROM clusters WHERE status='active' AND market <> '{}' AND last_updated_at > ? ORDER BY COALESCE(last_material_at, last_updated_at) DESC`, new Date(Date.now() - 60 * DAY).toISOString());
    const lastEvent = new Map<string, any>();
    const lastStatement = new Map<string, any>();
    const ents = new Map(all(db, 'SELECT id, name, aliases, ticker FROM entities').map((e) => [e.id as string, e]));
    // A company's "last event" must name it in the event headline – follow-up pieces mentioning it do not count.
    const named = (id: string, title: string) => {
      const e = ents.get(id);
      if (!e) return false;
      const names = [e.name, ...j<string[]>(e.aliases, []), ...(e.ticker ? [e.ticker] : [])].filter((n) => n && n.length >= 2);
      return new RegExp(`(?<![\\p{L}\\p{N}])(?:${names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![\\p{L}\\p{N}])`, 'iu').test(title);
    };
    const cleanTitle = (t: string) => String(t).replace(/^\[[^\]]{2,24}\]\s*/, '');
    for (const r of recent) {
      const m = j<MarketContext>(r.market, {});
      const isEvent = !m.headlineOnlyCommentary && (m.kinds ?? []).some((k) => k !== 'filing') && (j<any>(r.relevance, {}).materiality ?? 0) >= MATERIAL_MIN;
      if (isEvent) for (const co of m.companies ?? []) if (!lastEvent.has(co.id) && named(co.id, r.title)) lastEvent.set(co.id, { clusterId: r.id, title: cleanTitle(r.title), at: r.last_material_at ?? r.last_updated_at, labels: m.labels ?? [] });
      for (const s of (m.statements ?? []).filter((x) => x.entityId && !x.commentary)) {
        const cur = lastStatement.get(s.entityId!);
        // Prefer original (verified) statements; otherwise the latest reported one, labelled as such.
        if (!cur || (s.origin === 'own' && cur.origin !== 'own') || (s.origin === cur.origin && String(s.at) > String(cur.at))) {
          lastStatement.set(s.entityId!, { clusterId: r.id, claim: s.claim || s.title, origin: s.origin, at: s.at, publisher: s.publisher, url: s.url });
        }
        if (isEvent && !lastEvent.has(s.entityId!)) lastEvent.set(s.entityId!, { clusterId: r.id, title: cleanTitle(r.title), at: r.last_material_at ?? r.last_updated_at, labels: m.labels ?? [] });
      }
    }
    return all(db, 'SELECT * FROM entities ORDER BY watched DESC, type, name').map((e) => ({
      lastEvent: lastEvent.get(e.id) ?? null,
      lastStatement: lastStatement.get(e.id) ?? null,
      ...e,
      aliases: j(e.aliases, []),
      topics: j(e.topics, []),
      verification: j(e.verification, []),
      watched: !!e.watched,
      suggested: !!e.suggested,
      mentionClusters: mentions.get(e.id)?.n ?? 0,
      lastMention: mentions.get(e.id)?.last ?? null,
      authoredPosts: authored.get(e.id) ?? 0,
      channels: channels.filter((c) => c.entity_id === e.id),
    }));
  });
  app.post('/api/entities', async (req) => {
    const e = EntityInput.parse(req.body);
    const id = slug(e.name);
    if (one(db, 'SELECT id FROM entities WHERE id=?', id)) throw Object.assign(new Error('Eintrag existiert bereits'), { statusCode: 409 });
    const handle = e.x_handle ? e.x_handle.replace(/^@/, '') : null;
    const verification = e.homepage ? [{ method: 'Vom Nutzer angegebene Website (nicht automatisch geprüft)', url: e.homepage, at: nowIso() }] : [];
    run(
      db,
      `INSERT INTO entities(id,type,name,aliases,role,topics,homepage,github,x_handle,x_status,verification,watched,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, e.type, e.name, JSON.stringify(e.aliases), e.role, JSON.stringify(e.topics), e.homepage ?? null, e.github ?? null, handle, handle ? 'unverified' : 'none', JSON.stringify(verification), e.watched ? 1 : 0, nowIso(),
    );
    reprocessAll();
    return { ok: true, id };
  });
  app.patch('/api/entities/:id', async (req) => {
    const id = (req.params as any).id;
    const body = z.object({ watched: z.boolean().optional(), x_handle: z.string().regex(/^@?\w{1,15}$/).nullable().optional(), aliases: z.array(z.string().max(80)).max(10).optional(), role: z.string().max(200).optional() }).parse(req.body);
    const cur = one(db, 'SELECT * FROM entities WHERE id=?', id);
    if (!cur) throw Object.assign(new Error('Nicht gefunden'), { statusCode: 404 });
    if (body.watched !== undefined) run(db, 'UPDATE entities SET watched=? WHERE id=?', body.watched ? 1 : 0, id);
    if (body.x_handle !== undefined) {
      const h = body.x_handle ? body.x_handle.replace(/^@/, '') : null;
      // A changed handle must be verified again before posts are attributed.
      run(db, `UPDATE entities SET x_handle=?, x_user_id=NULL, x_status=? WHERE id=?`, h, h ? 'unverified' : 'none', id);
    }
    if (body.aliases) run(db, 'UPDATE entities SET aliases=? WHERE id=?', JSON.stringify(body.aliases), id);
    if (body.role !== undefined) run(db, 'UPDATE entities SET role=? WHERE id=?', body.role, id);
    rankClusters(db);
    return { ok: true };
  });
  app.delete('/api/entities/:id', async (req) => {
    run(db, 'DELETE FROM entities WHERE id=?', (req.params as any).id);
    return { ok: true };
  });

  app.get('/api/suggestions', async () => {
    const topics = new Map(all(db, 'SELECT id, name FROM topics WHERE enabled=1').map((t) => [t.id, t.name]));
    const mentions = new Map(
      all(db, `SELECT value e, COUNT(*) n FROM clusters, json_each(clusters.entity_ids) WHERE status='active' AND topic_ids <> '[]' AND last_updated_at > ? GROUP BY value`, new Date(Date.now() - 14 * DAY).toISOString()).map((r) => [r.e, r.n]),
    );
    const entities = all(db, 'SELECT * FROM entities WHERE watched=0').map((e) => {
      const n = mentions.get(e.id) ?? 0;
      const reasons: string[] = [];
      if (e.suggestion_reason) reasons.push(e.suggestion_reason);
      if (n) reasons.push(`In ${n} relevanten Meldungen der letzten 14 Tage erwähnt.`);
      const tps = j<string[]>(e.topics, []).filter((t) => topics.has(t)).map((t) => topics.get(t));
      return { id: e.id, name: e.name, type: e.type, role: e.role, topics: tps, reasons, verification: j(e.verification, []), x_handle: e.x_handle, x_status: e.x_status, score: n + (e.suggested ? 2 : 0) + tps.length * 0.5 };
    });
    const existing = new Set(all(db, 'SELECT id FROM sources').map((s) => s.id));
    const disabled = all(db, 'SELECT id, name, kind, role, publisher, url FROM sources WHERE enabled=0');
    return {
      entities: entities.filter((e) => e.reasons.length || e.topics.length).sort((a, b) => b.score - a.score),
      sources: [
        ...disabled.map((s) => ({ ...s, reason: 'Standardquelle, derzeit deaktiviert (mehr Rauschen oder Überschneidung mit anderen Quellen).', action: 'enable' })),
        ...DEFAULT_SOURCES.filter((s) => !existing.has(s.id)).map((s) => ({ id: s.id, name: s.name, kind: s.kind, role: s.role, publisher: s.publisher, url: s.url, reason: 'Geprüfte Standardquelle (wurde entfernt).', action: 'restore' })),
      ],
    };
  });

  // ------------------------------------------------------------ sources & status
  app.get('/api/sources', async () => {
    const counts = new Map(all(db, `SELECT source_id, COUNT(*) n, MAX(published_at) newest FROM posts WHERE status='active' GROUP BY source_id`).map((r) => [r.source_id, r]));
    const logs = all(db, `SELECT * FROM fetch_log WHERE id IN (SELECT MAX(id) FROM fetch_log GROUP BY source_id)`);
    return {
      sources: all(db, 'SELECT * FROM sources ORDER BY enabled DESC, kind, name').map((s) => {
        const cfgObj = j<Record<string, any>>(s.config, {});
        const readiness = connectors[s.kind]?.readiness({ config: cfg, source: { ...s, config: cfgObj } });
        return {
          id: s.id,
          name: s.name,
          kind: s.kind,
          url: s.url || (s.kind === 'github' ? `https://github.com/${cfgObj.repo}/releases` : s.kind === 'arxiv' ? 'https://arxiv.org' : s.kind === 'hackernews' ? 'https://news.ycombinator.com' : s.kind === 'x' ? 'https://x.com' : ''),
          detail: s.kind === 'github' ? cfgObj.repo : s.kind === 'arxiv' ? cfgObj.query : s.kind === 'hackernews' ? `≥ ${cfgObj.minPoints ?? 40} Punkte, letzte ${cfgObj.windowHours ?? 48} h` : '',
          publisher: s.publisher,
          role: s.role,
          enabled: !!s.enabled,
          interval: s.interval_minutes,
          connection: s.enabled ? (readiness && !readiness.ready ? (readiness.connection ?? 'error') : s.connection) : 'disabled',
          readinessMessage: readiness && !readiness.ready ? readiness.message : null,
          statusMessage: cfgObj.statusMessage ?? null,
          lastAttemptAt: s.last_attempt_at,
          lastSuccessAt: s.last_success_at,
          lastError: s.last_error,
          failures: s.consecutive_failures,
          nextRunAt: s.next_run_at,
          lastNewItems: s.last_new_items,
          items: counts.get(s.id)?.n ?? 0,
          newest: counts.get(s.id)?.newest ?? null,
          terms: s.terms_note,
          lastLog: logs.find((l) => l.source_id === s.id) ?? null,
          topicHints: j(s.topic_hints, []),
        };
      }),
      gaps: COVERAGE_GAPS,
      connectors: Object.values(connectors).map((c) => ({ kind: c.kind, label: c.label, description: c.description })),
    };
  });

  app.get('/api/sources/:id/log', async (req) => all(db, 'SELECT * FROM fetch_log WHERE source_id=? ORDER BY id DESC LIMIT 25', (req.params as any).id));

  app.post('/api/sources', async (req) => {
    const s = SourceInput.parse(req.body);
    let id: string;
    let name = s.name ?? '';
    let url = '';
    const config: Record<string, unknown> = {};
    if (s.kind === 'rss') {
      if (!s.url) throw Object.assign(new Error('Feed-URL fehlt'), { statusCode: 400 });
      url = validatePublicUrl(s.url, cfg.fetch.allowPrivateNetworks).toString();
      // Validate by fetching once through the SSRF-guarded fetcher.
      const res = await deps.fetch(url, { retries: 0 });
      const feed = parseFeed(res.body);
      name = name || feed.title || new URL(url).hostname;
      id = `rss-${slug(new URL(url).hostname + new URL(url).pathname)}`.slice(0, 80);
    } else if (s.kind === 'github') {
      const repo = (s.repo ?? '').replace(/^https?:\/\/github\.com\//, '').replace(/\/$/, '');
      if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw Object.assign(new Error('Repository als owner/name angeben'), { statusCode: 400 });
      const res = await deps.fetch(`https://github.com/${repo}/releases.atom`, { retries: 0 });
      parseFeed(res.body);
      config.repo = repo;
      config.maxItems = 8;
      name = name || `GitHub Releases: ${repo}`;
      id = `gh-${slug(repo)}`;
    } else {
      if (!s.query) throw Object.assign(new Error('Suchanfrage fehlt'), { statusCode: 400 });
      config.query = s.query;
      config.maxItems = 12;
      name = name || `arXiv: ${s.query.slice(0, 50)}`;
      id = `arxiv-${slug(s.query).slice(0, 40)}`;
    }
    if (one(db, 'SELECT id FROM sources WHERE id=?', id)) throw Object.assign(new Error('Quelle existiert bereits'), { statusCode: 409 });
    run(
      db,
      `INSERT INTO sources(id,name,kind,url,config,publisher,role,entity_id,topic_hints,enabled,interval_minutes,terms_note,created_at) VALUES(?,?,?,?,?,?,?,?,?,1,?,?,?)`,
      id, name, s.kind, url, JSON.stringify(config), s.publisher || name, s.kind === 'arxiv' ? 'research' : s.role, s.entity_id ?? null, JSON.stringify(s.topic_hints), s.interval_minutes, 'Vom Nutzer hinzugefügt. Bitte Nutzungsbedingungen des Herausgebers beachten; angezeigt werden Auszüge mit Link.', nowIso(),
    );
    jobs.runCycle({ sourceIds: [id] }).catch(() => {});
    return { ok: true, id };
  });

  app.post('/api/sources/restore', async (req) => {
    const id = z.object({ id: z.string() }).parse(req.body).id;
    const s = DEFAULT_SOURCES.find((x) => x.id === id);
    if (!s) throw Object.assign(new Error('Unbekannte Standardquelle'), { statusCode: 404 });
    run(
      db,
      `INSERT OR IGNORE INTO sources(id,name,kind,url,config,publisher,role,entity_id,topic_hints,enabled,interval_minutes,terms_note,created_at) VALUES(?,?,?,?,?,?,?,?,?,1,?,?,?)`,
      s.id, s.name, s.kind, s.url ?? '', JSON.stringify(s.config ?? {}), s.publisher, s.role, s.entity_id ?? null, JSON.stringify(s.topic_hints ?? []), s.interval ?? 60, s.terms, nowIso(),
    );
    return { ok: true };
  });

  app.patch('/api/sources/:id', async (req) => {
    const id = (req.params as any).id;
    const body = z.object({ enabled: z.boolean().optional(), interval_minutes: z.number().int().min(15).max(1440).optional() }).parse(req.body);
    if (body.enabled !== undefined) run(db, 'UPDATE sources SET enabled=?, next_run_at=NULL WHERE id=?', body.enabled ? 1 : 0, id);
    if (body.interval_minutes) run(db, 'UPDATE sources SET interval_minutes=? WHERE id=?', body.interval_minutes, id);
    return { ok: true };
  });

  // Removing a source deletes all of its stored content (e.g. after a terms change or user request).
  app.delete('/api/sources/:id', async (req) => {
    const id = (req.params as any).id;
    const posts = all(db, 'SELECT id, cluster_id FROM posts WHERE source_id=?', id);
    for (const p of posts) run(db, 'DELETE FROM posts_fts WHERE rowid=?', p.id);
    run(db, 'DELETE FROM post_revisions WHERE post_id IN (SELECT id FROM posts WHERE source_id=?)', id);
    run(db, 'DELETE FROM cluster_events WHERE post_id IN (SELECT id FROM posts WHERE source_id=?)', id);
    run(db, 'DELETE FROM posts WHERE source_id=?', id);
    run(db, 'DELETE FROM sources WHERE id=?', id);
    run(db, 'DELETE FROM fetch_log WHERE source_id=?', id);
    const clusterIds = [...new Set(posts.map((p) => p.cluster_id).filter(Boolean))];
    recomputeClusters(db, clusterIds);
    rankClusters(db, clusterIds);
    return { ok: true, removedPosts: posts.length };
  });

  app.post('/api/sources/:id/run', async (req) => {
    const id = (req.params as any).id;
    const r = await jobs.runCycle({ sourceIds: [id] });
    return r;
  });

  app.post('/api/ingest', async (req) => {
    const force = (req.body as any)?.force !== false;
    if (jobs.state.running) return { started: false, state: jobs.state };
    jobs.runCycle({ force }).catch((e) => console.error('[ingest]', e));
    return { started: true, state: jobs.state };
  });

  app.get('/api/status', async () => {
    const month = new Date();
    month.setUTCDate(1);
    month.setUTCHours(0, 0, 0, 0);
    return {
      job: jobs.state,
      lastCycle: one(db, `SELECT * FROM jobs WHERE name='cycle'`) ?? null,
      llm: {
        enabled: llmEnabled(cfg),
        provider: cfg.llm.provider,
        model: cfg.llm.model || null,
        embeddingModel: cfg.llm.embeddingModel || null,
        dailyBudgetUsd: cfg.llm.dailyBudgetUsd,
        maxClustersPerRun: cfg.llm.maxClustersPerRun,
        pricing: { inputPerMTok: cfg.llm.inputPricePerMTok, outputPerMTok: cfg.llm.outputPricePerMTok },
        spentTodayUsd: spentToday(db),
        month: one(db, `SELECT COALESCE(SUM(cost_usd),0) cost, COALESCE(SUM(input_tokens),0) inTok, COALESCE(SUM(output_tokens),0) outTok, COUNT(*) calls, SUM(CASE WHEN ok=0 THEN 1 ELSE 0 END) failed FROM ai_usage WHERE at >= ?`, month.toISOString()),
        byPurpose: all(db, `SELECT purpose, COUNT(*) calls, COALESCE(SUM(cost_usd),0) cost, COALESCE(SUM(input_tokens),0) inTok, COALESCE(SUM(output_tokens),0) outTok FROM ai_usage WHERE at >= ? GROUP BY purpose`, month.toISOString()),
        cacheEntries: one(db, 'SELECT COUNT(*) n FROM ai_cache')?.n ?? 0,
        summaries: all(db, `SELECT COALESCE(summary_method,'keine') method, COUNT(*) n FROM clusters WHERE status='active' GROUP BY summary_method`),
        recentErrors: all(db, `SELECT at, purpose, error FROM ai_usage WHERE ok=0 ORDER BY id DESC LIMIT 5`),
      },
      x: { configured: Boolean(cfg.x.bearerToken), monthlyBudgetUsd: cfg.x.monthlyBudgetUsd, spentMonthUsd: xMonthlySpend({ db }), prices: { postRead: cfg.x.postReadPriceUsd, userRead: cfg.x.userReadPriceUsd } },
      recentLog: all(db, `SELECT l.*, s.name FROM fetch_log l LEFT JOIN sources s ON s.id=l.source_id ORDER BY l.id DESC LIMIT 40`),
      storage: one(db, `SELECT (SELECT COUNT(*) FROM posts) posts, (SELECT COUNT(*) FROM posts WHERE status='removed') removed, (SELECT COUNT(*) FROM clusters WHERE status='active') clusters, (SELECT COUNT(*) FROM post_revisions) revisions, (SELECT COUNT(*) FROM cluster_events) events`),
    };
  });

  // ------------------------------------------------------------ static frontend
  if (deps.staticDir && fs.existsSync(deps.staticDir)) {
    await app.register(fastifyStatic, { root: path.resolve(deps.staticDir), prefix: '/' });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/') || req.url.startsWith('/assets/')) return reply.code(404).send({ error: 'Nicht gefunden' });
      return reply.type('text/html').sendFile('index.html');
    });
  }
  return app;
}




