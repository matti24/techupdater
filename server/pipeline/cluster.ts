import type { DB, Row } from '../db.ts';
import { all, one, run, nowIso, j, tx } from '../db.ts';
import { tokenize, tfidf, cosine, strongIds, idConflict, numbersIn, shingles, jaccard, sha1, type Vec } from './text.ts';
import { matchTopics, matchEntities, classifyClaim, attributeAuthor, isCorrectionText, denialMarker, strongCaveatMarker, availabilitySentence, type ClaimType } from './classify.ts';
import { marketKinds, cashtags, reportedStatement, SEC_ITEMS, MARKET_WEIGHT, MARKET_LABELS, type MarketKind } from './market.ts';

const ROLE_RANK: Record<string, number> = { primary: 6, research: 5, person: 4, analysis: 3, media: 2, community: 1 };
const DAY = 86400_000;

type Novelty = 'new' | 'update' | 'correction' | 'repeat' | 'reaction' | 'release';

interface ClusterState {
  id: number;
  vec: Vec;
  strong: Set<string>;
  numbers: Set<string>;
  urls: Set<string>;
  links: Set<string>;
  shingleSets: { postId: number; publisher: string; set: Set<string> }[];
  repo?: string;
  last: number;
  first: number;
  tokens: Set<string>;
  onlyPapers: boolean;
  publishers: Set<string>;
  allCommunity: boolean;
  titleStrong: Set<string>;
  launch: boolean;
  titleOrgs: Set<string>;
  kinds: Set<string>;
  hasFiling: boolean;
}

/** Aggregated items (Google News, SEC) carry their real publisher per post. */
export function publisherOf(p: Row, sources: Map<string, Row>): string {
  return j<Record<string, any>>(p.meta, {}).publisher ?? sources.get(p.source_id)?.publisher ?? p.source_id;
}

const LAUNCH_RE = /\b(introduc\w*|launch\w*|releas\w*|announc\w*|unveil\w*|debut\w*|now available|ships?|rolls? out|meet)\b/i;

function postTime(p: Row): number {
  return Date.parse(p.published_at ?? p.fetched_at) || Date.now();
}

function isSpecificLink(u: string): boolean {
  try {
    const url = new URL(u);
    const parts = url.pathname.split('/').filter(Boolean);
    if (url.hostname === 'github.com') return parts.length >= 3;
    if (['x.com', 'twitter.com', 'youtube.com', 'linkedin.com', 'facebook.com', 'instagram.com', 'bsky.app'].includes(url.hostname)) return parts.length >= 2 && /status|watch|posts|post/.test(url.pathname);
    return parts.length >= 1 && !/^(about|blog|news|careers|privacy|terms|contact|feed|rss|tag|tags|category|author)$/i.test(parts[0] ?? '') || parts.length >= 2;
  } catch {
    return false;
  }
}

function leadText(p: Row): string {
  return `${p.title}\n${String(p.content_text ?? '').slice(0, 500)}`;
}

/** Step 1: per-post enrichment (topics, entities, claim type, author). Only runs for new or changed content unless `everything` is set. */
export function enrichPosts(db: DB, everything = false): number[] {
  const topics = all(db, 'SELECT * FROM topics WHERE enabled=1');
  const entities = all(db, 'SELECT * FROM entities');
  const persons = entities.filter((e) => e.type === 'person');
  const orgs = entities.filter((e) => e.type === 'org');
  const sources = new Map(all(db, 'SELECT * FROM sources').map((s) => [s.id, s]));
  const todo = all(db, `SELECT * FROM posts WHERE status='active' ${everything ? '' : 'AND (processed_hash IS NULL OR processed_hash <> content_hash)'} ORDER BY COALESCE(published_at, fetched_at)`);
  const changed: number[] = [];
  tx(db, () => {
    for (const p of todo) {
      const src = sources.get(p.source_id) ?? {};
      const meta = j<Record<string, any>>(p.meta, {});
      const body = String(p.content_text ?? '');
      const topicMatches = matchTopics(p.title, body, topics, j<string[]>(src.topic_hints, []));
      const mentioned = matchEntities(`${p.title}\n${body.slice(0, 3000)}`, entities);
      const author = attributeAuthor(src, { kind: p.kind, meta });
      const entityIds = [...new Set([...(author.entityId ? [author.entityId] : []), ...mentioned])];
      const claim = classifyClaim({ kind: p.kind, title: p.title, text: body, role: src.role ?? 'media', meta });
      // Market context: event kinds (from text or SEC items), companies in the headline, cashtags.
      const lead = `${p.title}\n${body.slice(0, 400)}`;
      const filingKinds = (meta.filing?.items ?? []).map((i: string) => SEC_ITEMS[i]?.kind).filter(Boolean);
      meta.marketKinds = [...new Set([...filingKinds, ...(meta.filing ? ['filing'] : []), ...(p.kind === 'hn_comment' || p.kind === 'paper' || p.kind === 'release' ? [] : marketKinds(lead))])];
      meta.titleOrgs = matchEntities(p.title, orgs);
      meta.cashtags = cashtags(lead);
      // Reported statements ("Musk says …") – only for third-party reports, not for the person's own channel.
      const st = author.confidence === 'verified' ? null : reportedStatement(p.title, body, persons);
      if (st) {
        meta.statementBy = st.entityIds;
        meta.viaX = st.viaX;
      } else {
        delete meta.statementBy;
        delete meta.viaX;
      }
      const claimReason = st && claim.type === 'report' ? `Bericht über eine Aussage von ${st.entityIds.map((id) => persons.find((x) => x.id === id)?.name).join(', ')} – Original nicht direkt geprüft` : claim.reason;
      run(
        db,
        `UPDATE posts SET topic_ids=?, topic_matches=?, entity_ids=?, author_entity_id=?, author_confidence=?, claim_type=?, claim_reason=?, meta=? WHERE id=?`,
        JSON.stringify(topicMatches.map((t) => t.topicId)),
        JSON.stringify(Object.fromEntries(topicMatches.map((t) => [t.topicId, { terms: t.terms, viaSource: t.viaSource, score: t.score }]))),
        JSON.stringify([...new Set([...entityIds, ...(st?.entityIds ?? [])])]),
        author.entityId,
        author.confidence,
        claim.type,
        claimReason,
        JSON.stringify(meta),
        p.id,
      );
      changed.push(p.id);
    }
  });
  return changed;
}

function buildDf(db: DB): { df: Map<string, number>; n: number } {
  const rows = all(db, `SELECT title FROM posts WHERE status='active' AND COALESCE(published_at, fetched_at) > ?`, new Date(Date.now() - 45 * DAY).toISOString());
  const df = new Map<string, number>();
  for (const r of rows) for (const t of new Set(tokenize(r.title))) df.set(t, (df.get(t) ?? 0) + 1);
  return { df, n: Math.max(rows.length, 1) };
}

function clusterVecTokens(posts: Row[]): string[] {
  const toks: string[] = [];
  for (const p of posts) {
    if (p.kind === 'hn_comment') continue;
    const t = tokenize(p.title);
    toks.push(...t, ...t);
    toks.push(...tokenize(String(p.content_text ?? '').slice(0, 300)));
  }
  return toks;
}

function loadClusterState(db: DB, clusterId: number, idf: { df: Map<string, number>; n: number }, sources: Map<string, Row>): ClusterState {
  const members = all(db, `SELECT * FROM posts WHERE cluster_id=? AND status='active'`, clusterId);
  const st: ClusterState = {
    id: clusterId,
    vec: tfidf(clusterVecTokens(members), idf.df, idf.n),
    strong: new Set(),
    numbers: new Set(),
    urls: new Set(),
    links: new Set(),
    shingleSets: [],
    last: 0,
    first: Infinity,
    tokens: new Set(),
    onlyPapers: members.length > 0 && members.every((m) => m.kind === 'paper'),
    publishers: new Set(members.filter((m) => m.kind !== 'hn_comment').map((m) => publisherOf(m, sources))),
    allCommunity: members.every((m) => sources.get(m.source_id)?.role === 'community'),
    titleStrong: new Set(members.filter((m) => m.kind !== 'hn_comment').flatMap((m) => strongIds(m.title))),
    launch: members.some((m) => m.kind !== 'hn_comment' && LAUNCH_RE.test(m.title)),
    titleOrgs: new Set(members.flatMap((m) => j<any>(m.meta, {}).titleOrgs ?? [])),
    kinds: new Set(members.flatMap((m) => j<any>(m.meta, {}).marketKinds ?? [])),
    hasFiling: members.some((m) => j<any>(m.meta, {}).filing),
  };
  for (const m of members) {
    const meta = j<Record<string, any>>(m.meta, {});
    strongIds(leadText(m)).forEach((s) => st.strong.add(s));
    numbersIn(leadText(m)).forEach((s) => st.numbers.add(s));
    st.urls.add(m.canonical_url);
    if (meta.targetUrl) st.urls.add(meta.targetUrl);
    j<string[]>(m.links, []).filter(isSpecificLink).forEach((l) => st.links.add(l));
    tokenize(`${m.title} ${m.content_text}`).forEach((t) => st.tokens.add(t));
    if (m.kind !== 'hn_comment') st.shingleSets.push({ postId: m.id, publisher: publisherOf(m, sources), set: shingles(m.content_text || m.title) });
    if (m.kind === 'release' && meta.repo) st.repo = meta.repo;
    st.last = Math.max(st.last, postTime(m));
    st.first = Math.min(st.first, postTime(m));
  }
  return st;
}

function event(db: DB, clusterId: number, postId: number | null, type: string, note: string, at?: string) {
  run(db, 'INSERT INTO cluster_events(cluster_id,post_id,at,type,note) VALUES(?,?,?,?,?)', clusterId, postId, at ?? nowIso(), type, note);
}

function judgeNovelty(p: Row, src: Row, st: ClusterState, sources: Map<string, Row>): { novelty: Novelty; note: string; copyOf?: number } {
  const meta = j<Record<string, any>>(p.meta, {});
  const lead = leadText(p);
  if (p.kind === 'release' && st.repo && meta.repo === st.repo) return { novelty: 'release', note: `Neuer Release ${meta.tag ?? ''}`.trim() };
  if (isCorrectionText(lead)) return { novelty: 'correction', note: 'Enthält eine Korrektur/Aktualisierung früherer Angaben' };
  const sh = shingles(p.content_text || p.title);
  for (const s of st.shingleSets) {
    if (sh.size >= 8 && jaccard(sh, s.set) >= 0.45) {
      return { novelty: 'repeat', note: `Weitgehend textgleich mit ${s.publisher || 'einer anderen Quelle'} – übernommene Mitteilung, keine unabhängige Bestätigung`, copyOf: s.postId };
    }
  }
  if (src.role === 'community' || p.kind === 'hn_story' || p.kind === 'hn_comment') return { novelty: 'reaction', note: p.kind === 'hn_comment' ? 'Kommentar in der Diskussion' : 'Community-Diskussion zum Ereignis' };
  const newStrong = strongIds(lead).filter((s) => !st.strong.has(s));
  const newNums = numbersIn(lead).filter((n) => !st.numbers.has(n));
  const toks = [...new Set(tokenize(`${p.title} ${p.content_text}`))];
  const novelRatio = toks.length ? toks.filter((t) => !st.tokens.has(t)).length / toks.length : 0;
  if (newStrong.length || newNums.length >= 2 || novelRatio > 0.55) {
    const bits = [...newStrong.slice(0, 3), ...newNums.slice(0, 3)];
    return { novelty: 'update', note: bits.length ? `Neue Details: ${bits.join(', ')}` : 'Ergänzende Informationen (überwiegend neuer Text)' };
  }
  return { novelty: 'repeat', note: 'Keine wesentlichen neuen Details gegenüber bekannten Quellen' };
}

/** Step 2: incremental clustering of posts that have no cluster yet. */
export function clusterPosts(db: DB): Set<number> {
  const touched = new Set<number>();
  const sources = new Map(all(db, 'SELECT * FROM sources').map((s) => [s.id, s]));
  const idf = buildDf(db);
  const pending = all(db, `SELECT * FROM posts WHERE status='active' AND cluster_id IS NULL ORDER BY COALESCE(published_at, fetched_at)`);
  if (!pending.length) return touched;
  const windowStart = Math.min(...pending.map(postTime)) - 10 * DAY;
  const states = new Map<number, ClusterState>();
  for (const c of all(db, `SELECT id FROM clusters WHERE status='active' AND last_updated_at >= ?`, new Date(windowStart).toISOString())) {
    states.set(c.id, loadClusterState(db, c.id, idf, sources));
  }
  const byUrl = (u: string) => [...states.values()].find((s) => s.urls.has(u) || s.links.has(u));

  tx(db, () => {
    for (const p of pending) {
      const src = sources.get(p.source_id) ?? {};
      const meta = j<Record<string, any>>(p.meta, {});
      const t = postTime(p);
      let target: ClusterState | undefined;
      let how = '';

      if (p.kind === 'hn_comment' && meta.parentPostId) {
        const parent = one(db, 'SELECT cluster_id FROM posts WHERE id=?', meta.parentPostId);
        if (parent?.cluster_id) target = states.get(parent.cluster_id) ?? loadClusterState(db, parent.cluster_id, idf, sources);
        how = 'Kommentar zur Story';
      }
      const vec = tfidf([...tokenize(p.title), ...tokenize(p.title), ...tokenize(String(p.content_text ?? '').slice(0, 300))], idf.df, idf.n);
      const strong = strongIds(leadText(p));
      const isCommunity = src.role === 'community' || p.kind === 'hn_story';
      const titleVec = tfidf(tokenize(p.title), idf.df, idf.n);
      const titleStrong = strongIds(p.title);
      const publisher = publisherOf(p, sources);
      const pOrgs: string[] = meta.titleOrgs ?? [];
      const pKinds: string[] = (meta.marketKinds ?? []).filter((k: string) => k !== 'filing');
      // Link matches are strong evidence for community shares. Articles often link to related older posts of the same
      // publisher or (newsletters) to everything, so for them the title itself must point at the same event.
      const linkOk = (s: ClusterState) => {
        if (idConflict(strong, s.strong)) return false;
        if (isCommunity) return true;
        const samePub = s.publishers.size === 1 && s.publishers.has(publisher);
        const sim = cosine(vec, s.vec);
        if (samePub) return sim >= 0.6 && strong.some((x) => s.strong.has(x));
        return titleStrong.some((x) => s.strong.has(x)) || cosine(titleVec, s.vec) >= 0.3;
      };
      if (!target) {
        const viaUrl = byUrl(p.canonical_url);
        if (viaUrl && linkOk(viaUrl)) target = viaUrl;
        if (!target)
          for (const l of j<string[]>(p.links, []).filter(isSpecificLink)) {
            const s = [...states.values()].find((x) => x.urls.has(l));
            if (s && linkOk(s)) {
              target = s;
              break;
            }
          }
        if (target) how = 'verlinkt dieselbe Originalquelle';
      }
      if (!target && p.kind === 'release' && meta.repo) {
        target = [...states.values()].find((s) => s.repo === meta.repo && Math.abs(t - s.last) <= 4 * DAY);
        if (target) how = 'Release-Serie desselben Repositorys';
      }
      if (!target && p.kind !== 'hn_comment') {
        let best = 0;
        for (const s of states.values()) {
          if (Math.abs(t - s.last) > 7 * DAY && Math.abs(t - s.first) > 7 * DAY) continue;
          if (s.repo && p.kind === 'release') continue;
          // SEC filings are standalone primary records; their templated titles must not merge different companies.
          if (meta.filing || s.hasFiling) continue;
          if (idConflict(strong, s.strong)) continue;
          const sim = cosine(vec, s.vec);
          const shared = strong.filter((x) => s.strong.has(x));
          const paperGate = p.kind === 'paper' || s.onlyPapers;
          // The same publisher rarely writes two posts about one event; distinct posts of a series must stay apart.
          const samePublisher = s.publishers.size === 1 && s.publishers.has(publisher) && !isCommunity;
          const titleOnly = isCommunity && s.allCommunity;
          // Coverage of the same launch: both titles announce/launch the same specific identifier.
          const sameLaunch = !samePublisher && LAUNCH_RE.test(p.title) && s.launch && titleStrong.some((x) => s.titleStrong.has(x)) && sim >= 0.12;
          // Very specific product names (name + version + variant, e.g. "gpt-6.2-astra") in both titles.
          const specific = !samePublisher && titleStrong.some((x) => s.titleStrong.has(x) && (/-\d[\d.]*[a-z]?-[a-z]{2,}$/.test(x) || /^[a-z]{2,}-[a-z]{2,}-\d/.test(x))) && sim >= 0.15;
          // Same company story (e.g. Tesla + SpaceX merger talks) covered by many outlets with differing headlines.
          const sharedOrgs = pOrgs.filter((o) => s.titleOrgs.has(o));
          const sharedKinds = pKinds.filter((k) => s.kinds.has(k));
          const strongKind = sharedKinds.some((k) => ['merger', 'ipo', 'earnings', 'leadership'].includes(k));
          const sameStory = !samePublisher && !paperGate && Math.abs(t - s.last) <= 5 * DAY && sharedKinds.length > 0 && (sharedOrgs.length >= 2 || (sharedOrgs.length >= 1 && strongKind && sim >= 0.25));
          const ok = paperGate
            ? sim >= 0.62
            : samePublisher
              ? shared.length >= 1 && sim >= 0.6
              : titleOnly
                ? (shared.length >= 1 && sim >= 0.45) || sim >= 0.68
                : sameStory || sameLaunch || specific || (shared.length >= 1 && sim >= 0.3) || sim >= 0.6;
          const score = sim + shared.length * 0.15 + (sameStory ? 0.2 + sharedOrgs.length * 0.1 : 0);
          if (ok && score > best) {
            best = score;
            target = s;
            how = sameStory && !shared.length ? `gleiche Unternehmens-Story (${sharedOrgs.join(', ')} · ${sharedKinds.map((k) => MARKET_LABELS[k as MarketKind]).join(', ')})` : shared.length ? `gleiche Kennung (${shared.slice(0, 2).join(', ')}), Textähnlichkeit ${sim.toFixed(2)}` : `hohe Titelähnlichkeit (${sim.toFixed(2)})`;
          }
        }
      }

      if (target) {
        const nov = judgeNovelty(p, src, target, sources);
        const nmeta = nov.copyOf ? { ...meta, copyOf: nov.copyOf } : meta;
        run(db, 'UPDATE posts SET cluster_id=?, novelty=?, novelty_note=?, processed_hash=content_hash, meta=? WHERE id=?', target.id, nov.novelty, `${nov.note} · Zuordnung: ${how}`, JSON.stringify(nmeta), p.id);
        const evType = nov.novelty === 'release' ? 'release' : nov.novelty === 'correction' ? 'correction' : nov.novelty === 'update' ? 'new_info' : nov.novelty === 'reaction' ? 'reaction' : 'new_source';
        if (p.kind !== 'hn_comment') event(db, target.id, p.id, evType, `${src.name ?? p.source_id}: ${nov.note}`, p.published_at ?? undefined);
        // extend state so later posts in this batch see the new member
        const fresh = loadClusterState(db, target.id, idf, sources);
        states.set(target.id, fresh);
        touched.add(target.id);
      } else {
        const now = nowIso();
        const pTime = new Date(Math.min(t, Date.now())).toISOString();
        const r = run(db, `INSERT INTO clusters(title, first_seen_at, last_updated_at, event_date) VALUES(?,?,?,?)`, p.title, now, pTime, p.event_date ?? p.published_at);
        const cid = Number(r.lastInsertRowid);
        run(db, `UPDATE posts SET cluster_id=?, novelty='new', novelty_note='Erste Quelle zu diesem Ereignis', processed_hash=content_hash WHERE id=?`, cid, p.id);
        event(db, cid, p.id, p.kind === 'release' ? 'release' : 'created', `${src.name ?? p.source_id}: ${p.kind === 'release' ? `Release ${meta.tag ?? ''}` : 'Erste Meldung'}`, p.published_at ?? undefined);
        states.set(cid, loadClusterState(db, cid, idf, sources));
        touched.add(cid);
      }
    }
  });
  return touched;
}

/** Step 3: content changes of already clustered posts (revisions, arXiv versions, corrections). */
export function handleRevisions(db: DB): Set<number> {
  const touched = new Set<number>();
  const rows = all(db, `SELECT * FROM posts WHERE status='active' AND cluster_id IS NOT NULL AND processed_hash IS NOT NULL AND processed_hash <> content_hash`);
  for (const p of rows) {
    const meta = j<Record<string, any>>(p.meta, {});
    const note = meta.lastRevisionNote ?? 'Inhalt geändert';
    const isCorr = isCorrectionText(leadText(p)) || /Neue Version/.test(note);
    event(db, p.cluster_id, p.id, isCorr ? 'correction' : 'content_updated', `${note} (${p.title.slice(0, 80)})`);
    run(db, `UPDATE posts SET processed_hash=content_hash, novelty=CASE WHEN ? THEN 'correction' ELSE novelty END, novelty_note=CASE WHEN ? THEN ? ELSE novelty_note END WHERE id=?`, isCorr ? 1 : 0, isCorr ? 1 : 0, note, p.id);
    touched.add(p.cluster_id);
  }
  return touched;
}

export interface Independence {
  primary: Row[];
  independent: { publisher: string; postId: number }[];
  copies: { publisher: string; postId: number; copyOf: number }[];
  community: Row[];
}

export function assessIndependence(members: Row[], sources: Map<string, Row>): Independence {
  const primary = members.filter((m) => ['primary', 'research'].includes(sources.get(m.source_id)?.role) || (m.kind === 'x_post' && m.author_confidence === 'verified'));
  const primaryPublishers = new Set(primary.map((m) => publisherOf(m, sources)));
  const indep = new Map<string, number>();
  const copies: Independence['copies'] = [];
  for (const m of members) {
    const s = sources.get(m.source_id);
    if (!s || s.role === 'community' || m.kind === 'hn_comment') continue;
    const meta = j<Record<string, any>>(m.meta, {});
    const pub = publisherOf(m, sources);
    if (m.novelty === 'repeat' && meta.copyOf) {
      copies.push({ publisher: pub, postId: m.id, copyOf: meta.copyOf });
      continue;
    }
    if (primaryPublishers.has(pub)) continue;
    if (!indep.has(pub)) indep.set(pub, m.id);
  }
  return {
    primary,
    independent: [...indep].map(([publisher, postId]) => ({ publisher, postId })),
    copies,
    community: members.filter((m) => sources.get(m.source_id)?.role === 'community'),
  };
}

const CLAIM_PRIORITY: ClaimType[] = ['release', 'benchmark', 'research', 'announcement', 'unconfirmed', 'report', 'opinion'];

export interface MarketStatement {
  entityId: string;
  name: string;
  postId: number;
  publisher: string;
  at: string | null;
  title: string;
  /** own = from the person's verified channel; reported = a third party says the person said it */
  origin: 'own' | 'reported';
  viaX: boolean;
}

export interface MarketContext {
  kinds?: string[];
  labels?: string[];
  significance?: number;
  companies?: { id: string; name: string; ticker: string | null }[];
  tickers?: string[];
  statements?: MarketStatement[];
  filings?: { postId: number; company: string; items: string[]; at: string | null; url: string }[];
}

export function marketContext(members: Row[], main: Row[], entityIds: string[], entities: Map<string, Row>, sources: Map<string, Row>): MarketContext {
  const count = new Map<string, number>();
  for (const m of main) for (const k of j<any>(m.meta, {}).marketKinds ?? []) count.set(k, (count.get(k) ?? 0) + 1);
  const kinds = [...count.entries()].sort((a, b) => b[1] - a[1] || (MARKET_WEIGHT[b[0] as MarketKind] ?? 0) - (MARKET_WEIGHT[a[0] as MarketKind] ?? 0)).map(([k]) => k).slice(0, 3);
  const companies = entityIds.map((id) => entities.get(id)).filter((e) => e && e.type === 'org').map((e) => ({ id: e!.id, name: e!.name, ticker: e!.ticker ?? null }));
  const tickers = [...new Set([...companies.map((c) => c.ticker).filter(Boolean), ...main.flatMap((m) => j<any>(m.meta, {}).cashtags ?? [])])] as string[];
  const statements: MarketStatement[] = [];
  for (const m of members) {
    const meta = j<any>(m.meta, {});
    const base = { postId: m.id, publisher: publisherOf(m, sources), at: m.published_at, title: m.title };
    if (m.author_confidence === 'verified' && m.author_entity_id && entities.get(m.author_entity_id)?.type === 'person') {
      statements.push({ ...base, entityId: m.author_entity_id, name: entities.get(m.author_entity_id)!.name, origin: 'own', viaX: m.kind === 'x_post' });
    }
    for (const id of meta.statementBy ?? []) if (entities.has(id)) statements.push({ ...base, entityId: id, name: entities.get(id)!.name, origin: 'reported', viaX: !!meta.viaX });
  }
  const filings = members
    .filter((m) => j<any>(m.meta, {}).filing)
    .map((m) => {
      const f = j<any>(m.meta, {}).filing;
      return { postId: m.id, company: publisherOf(m, sources), items: (f.items ?? []).map((i: string) => `${i} ${SEC_ITEMS[i]?.label ?? ''}`.trim()), at: m.published_at, url: m.url };
    });
  if (!kinds.length && !statements.length && !filings.length) return {};
  return {
    kinds,
    labels: kinds.map((k) => MARKET_LABELS[k as MarketKind] ?? k),
    significance: Math.max(0, ...kinds.map((k) => MARKET_WEIGHT[k as MarketKind] ?? 0)),
    companies: companies.slice(0, 8),
    tickers: tickers.slice(0, 8),
    statements: statements.sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 20),
    filings,
  };
}

/** Step 4: recompute cluster aggregates (title, verification, topics, signature) for touched clusters. */
export function recomputeClusters(db: DB, ids: Iterable<number>) {
  const sources = new Map(all(db, 'SELECT * FROM sources').map((s) => [s.id, s]));
  const entities = new Map(all(db, 'SELECT id, name, type, ticker, watched FROM entities').map((e) => [e.id, e]));
  for (const id of ids) {
    const members = all(db, `SELECT * FROM posts WHERE cluster_id=? AND status='active' ORDER BY COALESCE(published_at, fetched_at)`, id);
    if (!members.length) {
      run(db, `UPDATE clusters SET status='empty', post_count=0 WHERE id=?`, id);
      continue;
    }
    const main = members.filter((m) => m.kind !== 'hn_comment');
    const pool = main.length ? main : members;
    const allReleasesSameRepo = pool.every((m) => m.kind === 'release') && new Set(pool.map((m) => j<any>(m.meta, {}).repo)).size === 1;
    const primary = allReleasesSameRepo
      ? pool[pool.length - 1]
      : [...pool].sort((a, b) => (ROLE_RANK[sources.get(b.source_id)?.role] ?? 0) - (ROLE_RANK[sources.get(a.source_id)?.role] ?? 0) || postTime(a) - postTime(b))[0];
    const ind = assessIndependence(members, sources);
    // A denial only makes an event disputed if another publisher in the cluster states the opposite.
    const publishersInCluster = new Set(main.map((m) => publisherOf(m, sources)));
    const disputedBy = publishersInCluster.size >= 2 ? main.filter((m) => denialMarker(leadText(m))) : [];
    const existing = one(db, 'SELECT summary FROM clusters WHERE id=?', id);
    const llmDisagreement = j<any>(existing?.summary, {})?.disagreement?.kind === 'genuine';
    let verification = 'unclear';
    if (disputedBy.length || llmDisagreement) verification = 'disputed';
    else if (ind.independent.length >= 2 || (ind.primary.length && ind.independent.length >= 1)) verification = 'corroborated';
    else if (ind.primary.length) verification = 'confirmed';
    const claims = pool.map((m) => m.claim_type as ClaimType).filter(Boolean);
    const primaryClaim = primary.claim_type as ClaimType;
    let claim = ind.primary.length ? (CLAIM_PRIORITY.find((c) => ind.primary.some((p) => p.claim_type === c)) ?? primaryClaim) : primaryClaim ?? CLAIM_PRIORITY.find((c) => claims.includes(c));
    // An announcement becomes a release once any (non-community) source states concrete availability.
    if (claim === 'announcement' && main.some((m) => sources.get(m.source_id)?.role !== 'community' && availabilitySentence(String(m.content_text ?? '')))) claim = 'release';
    const topicIds = [...new Set(members.flatMap((m) => j<string[]>(m.topic_ids, [])))];
    const entityIds = [...new Set(members.flatMap((m) => j<string[]>(m.entity_ids, [])))];
    const keyterms = [...new Set(main.flatMap((m) => strongIds(leadText(m))))].slice(0, 12);
    const reactions = members.filter((m) => m.kind === 'hn_comment' || sources.get(m.source_id)?.role !== 'primary');
    const caveats = reactions.filter((m) => strongCaveatMarker(String(m.content_text ?? '').slice(0, 1500))).length;
    const hasDiscussion = verification === 'disputed' || caveats >= 2 || (caveats >= 1 && reactions.length >= 3) || (j<any>(existing?.summary, {})?.positions?.length ?? 0) >= 2 ? 1 : 0;
    const market = marketContext(members, main, entityIds, entities, sources);
    run(db, 'UPDATE clusters SET market=? WHERE id=?', JSON.stringify(market), id);
    const signature = sha1(members.map((m) => `${m.id}:${m.content_hash}`).join('|'));
    // Activity time = publication of members, or the time a member's content was revised.
    const last = Math.min(Date.now(), Math.max(...members.map((m) => Math.max(postTime(m), m.revision > 1 ? Date.parse(m.updated_at) : 0))));
    run(
      db,
      `UPDATE clusters SET title=CASE WHEN summary_method='llm' THEN title ELSE ? END, event_date=?, claim_type=?, verification=?, topic_ids=?, entity_ids=?, keyterms=?, primary_post_id=?, post_count=?, signature=?, has_discussion=?, last_updated_at=MAX(last_updated_at, ?), status='active' WHERE id=?`,
      primary.title, primary.event_date ?? primary.published_at, claim ?? 'report', verification, JSON.stringify(topicIds), JSON.stringify(entityIds), JSON.stringify(keyterms), primary.id, members.length, signature, hasDiscussion, new Date(last).toISOString(), id,
    );
    if (verification === 'disputed') {
      for (const d of disputedBy) {
        const exists = one(db, `SELECT id FROM cluster_events WHERE cluster_id=? AND post_id=? AND type='dispute'`, id, d.id);
        if (!exists) event(db, id, d.id, 'dispute', `${sources.get(d.source_id)?.name}: widerspricht („${denialMarker(leadText(d))}“)`, d.published_at ?? undefined);
      }
    }
  }
}

/** Full local processing pass (no network). Returns clusters whose content changed. */
export function processPending(db: DB): Set<number> {
  enrichPosts(db);
  const touched = new Set<number>([...handleRevisions(db), ...clusterPosts(db)]);
  for (const c of all(db, `SELECT id FROM clusters WHERE status='active' AND signature=''`)) touched.add(c.id);
  recomputeClusters(db, touched);
  return touched;
}

/** After topic/watchlist changes: re-derive topics and entities for all posts and refresh all cluster aggregates. */
export function reenrichAll(db: DB) {
  enrichPosts(db, true);
  processPending(db);
  recomputeClusters(db, all(db, `SELECT id FROM clusters WHERE status='active'`).map((r) => r.id));
}






