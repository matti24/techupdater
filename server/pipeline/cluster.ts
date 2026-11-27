import type { DB, Row } from '../db.ts';
import { all, one, run, nowIso, j, tx } from '../db.ts';
import { tokenize, tfidf, cosine, strongIds, idConflict, numbersIn, shingles, jaccard, sha1, type Vec } from './text.ts';
import { matchTopics, matchEntities, classifyClaim, attributeAuthor, isCorrectionText, denialMarker, strongCaveatMarker, availabilitySentence, type ClaimType } from './classify.ts';
import { marketKinds, cashtags, reportedStatement, isCommentary, reportOrigin, roundupSegments, quotedPhrases, phraseSimilar, summarizeEvidence, whyRelevant, SEC_ITEMS, MARKET_WEIGHT, MARKET_LABELS, type MarketKind, type EvidenceSummary } from './market.ts';
import { titleKey, phraseAround, isTitleEcho, truncate, sentences } from './text.ts';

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
  /** Companies the event is about: named in the earliest report's headline (prevents drift via "A after B's rout" pieces). */
  coreOrgs: Set<string>;
  kinds: Set<string>;
  hasFiling: boolean;
  filingOnly: boolean;
  titleKeys: Map<string, { postId: number; publisher: string }>;
  titleTokens: Set<string>;
  speakers: Set<string>;
  entities: Set<string>;
  titleVecs: Vec[];
  quoteKeys: string[];
}

/** Aggregated items (Google News, SEC) carry their real publisher per post. */
export function publisherOf(p: Row, sources: Map<string, Row>): string {
  return j<Record<string, any>>(p.meta, {}).publisher ?? sources.get(p.source_id)?.publisher ?? p.source_id;
}

const LAUNCH_RE = /\b(introduc\w*|launch\w*|releas\w*|announc\w*|unveil\w*|debut\w*|now available|ships?|rolls? out|meet)\b/i;

/** Market vocabulary that is rare in a tech corpus but says nothing about *which* event a headline is about. */
const GENERIC_WORDS = new Set(
  'drop drops slides slide falls fall rises rise jumps jump sinks sink surges surge soars soar gains gain climbs climb tumbles plunges rally rallies early late stock stocks shares share price prices investors investor analysts analyst market markets trading trade record high lows highs week weeks today secures secured reports report says said deal deals billion million trillion quarter year'.split(' '),
);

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
      // Market context: event kinds from the headline (or SEC items), companies in the headline, cashtags.
      const lead = `${p.title}\n${body.slice(0, 400)}`;
      meta.titleOrgs = matchEntities(p.title, orgs);
      const filingKinds = (meta.filing?.items ?? []).map((i: string) => SEC_ITEMS[i]?.kind).filter(Boolean);
      const textKinds = p.kind === 'hn_comment' || p.kind === 'paper' || p.kind === 'release' || meta.filing ? [] : marketKinds(p.title, { orgsInTitle: meta.titleOrgs.length });
      meta.marketKinds = [...new Set([...filingKinds, ...(meta.filing ? ['filing'] : []), ...textKinds])];
      meta.cashtags = cashtags(lead);
      meta.commentary = p.kind !== 'hn_comment' && !meta.filing && isCommentary(p.title) ? true : undefined;
      meta.origin = src.role === 'media' || src.role === 'analysis' ? (reportOrigin(p.title, body) ?? undefined) : undefined;
      // Statements: who actually spoke. Own verified channels are original statements, everything else is reported.
      delete meta.statementBy;
      delete meta.viaX;
      delete meta.speakers;
      delete meta.about;
      delete meta.claim;
      delete meta.occasion;
      meta.quoteKeys = quotedPhrases(p.title);
      if (!meta.quoteKeys.length) delete meta.quoteKeys;
      const segments = p.kind === 'hn_comment' || meta.filing ? null : roundupSegments(p.title);
      if (segments) meta.roundup = segments;
      else delete meta.roundup;
      if (author.confidence !== 'verified' && p.kind !== 'hn_comment' && !meta.filing) {
        const st = reportedStatement(p.title, body, persons, orgs);
        if (st) {
          meta.speakers = st.speakers;
          meta.statementBy = st.speakers.map((s) => s.entityId).filter(Boolean);
          meta.about = st.about;
          meta.viaX = st.viaX;
          meta.claim = st.claim || undefined;
          meta.occasion = st.occasion ?? undefined;
        }
      }
      const speakerNames = (meta.speakers ?? []).map((s: { name: string }) => s.name);
      const claimReason = speakerNames.length && claim.type === 'report' ? `Bericht über eine Aussage von ${speakerNames.join(', ')} – Original nicht direkt geprüft` : claim.reason;
      run(
        db,
        `UPDATE posts SET topic_ids=?, topic_matches=?, entity_ids=?, author_entity_id=?, author_confidence=?, claim_type=?, claim_reason=?, meta=?, title_key=COALESCE(title_key, ?) WHERE id=?`,
        JSON.stringify(topicMatches.map((t) => t.topicId)),
        JSON.stringify(Object.fromEntries(topicMatches.map((t) => [t.topicId, { terms: t.terms, viaSource: t.viaSource, score: t.score }]))),
        JSON.stringify([...new Set([...entityIds, ...(meta.statementBy ?? [])])]),
        author.entityId,
        author.confidence,
        claim.type,
        claimReason,
        JSON.stringify(meta),
        titleKey(p.title),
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
    coreOrgs: new Set<string>(
      j<any>(
        [...members]
          .filter((m) => m.kind !== 'hn_comment')
          .sort((a, b) => String(a.published_at ?? a.fetched_at).localeCompare(String(b.published_at ?? b.fetched_at)))[0]?.meta,
        {},
      ).titleOrgs ?? [],
    ),
    kinds: new Set(members.flatMap((m) => j<any>(m.meta, {}).marketKinds ?? [])),
    hasFiling: members.some((m) => j<any>(m.meta, {}).filing),
    filingOnly: members.length > 0 && members.every((m) => j<any>(m.meta, {}).filing),
    titleKeys: new Map(members.filter((m) => m.kind !== 'hn_comment').map((m) => [m.title_key ?? titleKey(m.title), { postId: m.id, publisher: publisherOf(m, sources) }])),
    titleTokens: new Set(members.filter((m) => m.kind !== 'hn_comment').flatMap((m) => tokenize(m.title))),
    speakers: new Set(members.flatMap((m) => (j<any>(m.meta, {}).speakers ?? []).map((s: any) => s.entityId ?? s.name))),
    entities: new Set(members.flatMap((m) => j<string[]>(m.entity_ids, []))),
    titleVecs: members.filter((m) => m.kind !== 'hn_comment' && !j<any>(m.meta, {}).filing).map((m) => tfidf(tokenize(m.title), idf.df, idf.n)),
    quoteKeys: members.flatMap((m) => j<any>(m.meta, {}).quoteKeys ?? []),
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

const KIND_DE: Record<string, string> = MARKET_LABELS;

/** Readable note for new facts: the source phrase around a new number or identifier, not just "500". */
function describeNew(tokens: string[], text: string): string[] {
  const out: string[] = [];
  const words = (s: string) => new Set(s.toLowerCase().replace(/[„“]/g, '').split(/\s+/));
  for (const t of tokens) {
    const ph = phraseAround(text, t);
    if (!ph || ph.length <= t.length + 3) continue;
    const pw = words(ph);
    // Skip phrases that largely overlap one already chosen (same sentence, two numbers).
    const overlaps = out.some((o) => {
      const ow = words(o);
      let n = 0;
      for (const w of pw) if (ow.has(w)) n++;
      return n / Math.max(1, pw.size) > 0.4;
    });
    if (!overlaps) out.push(`„${truncate(ph, 80)}“`);
    if (out.length >= 2) break;
  }
  return out;
}

const SPECULATIVE_FIGURE = /\b(could|might|may|would|undervalued|overvalued|target|forecasts?|predicts?|estimates?|projects?|potential(ly)?|valuation of|worth)\b/i;

function judgeNovelty(p: Row, src: Row, st: ClusterState, sources: Map<string, Row>, people: { watched: Set<string>; affil: Map<string, string[]> } = { watched: new Set(), affil: new Map() }): { novelty: Novelty; note: string; copyOf?: number } {
  const meta = j<Record<string, any>>(p.meta, {});
  const lead = leadText(p);
  if (p.kind === 'release' && st.repo && meta.repo === st.repo) return { novelty: 'release', note: `Neuer Release ${meta.tag ?? ''}`.trim() };
  if (isCorrectionText(lead)) return { novelty: 'correction', note: 'Enthält eine Korrektur/Aktualisierung früherer Angaben' };
  const key = p.title_key ?? titleKey(p.title);
  if (key.length >= 20 && st.titleKeys.has(key)) {
    const same = st.titleKeys.get(key);
    return { novelty: 'repeat', note: `Gleiche Schlagzeile wie ${same?.publisher || 'eine andere Quelle'} – übernommener Bericht, zählt nicht als zusätzliche Bestätigung`, copyOf: same?.postId };
  }
  const sh = shingles(p.content_text || p.title);
  for (const s of st.shingleSets) {
    if (sh.size >= 8 && jaccard(sh, s.set) >= 0.45) {
      return { novelty: 'repeat', note: `Weitgehend textgleich mit ${s.publisher || 'einer anderen Quelle'} – übernommene Mitteilung, keine unabhängige Bestätigung`, copyOf: s.postId };
    }
  }
  if (src.role === 'community' || p.kind === 'hn_story' || p.kind === 'hn_comment') return { novelty: 'reaction', note: p.kind === 'hn_comment' ? 'Kommentar in der Diskussion' : 'Community-Diskussion zum Ereignis' };
  if (meta.commentary) return { novelty: 'reaction', note: 'Kommentar/Einschätzung – kein neuer Sachverhalt' };
  if (meta.roundup) return { novelty: 'reaction', note: 'Rundschau – fasst bekannte Vorgänge zusammen' };
  if (meta.filing) return { novelty: 'update', note: `SEC-Einreichung: ${(meta.filing.items ?? []).map((i: string) => `${i} ${SEC_ITEMS[i]?.label ?? ''}`.trim()).join('; ') || 'Pflichtmitteilung'}` };
  const newStrong = strongIds(lead).filter((s) => !st.strong.has(s));
  const newNums = numbersIn(lead).filter((n) => !st.numbers.has(n));
  const newKinds = (meta.marketKinds ?? []).filter((k: string) => k !== 'filing' && !st.kinds.has(k));
  // Only statements of watched people or people speaking for a company of this event are new facts;
  // analysts and investors quoted in follow-up pieces are assessments.
  const relevantSpeaker = (s: any) => s.entityId && (people.watched.has(s.entityId) || (people.affil.get(s.entityId) ?? []).some((o) => st.titleOrgs.has(o)));
  const speakersNew = (meta.speakers ?? []).filter((s: any) => !st.speakers.has(s.entityId ?? s.name));
  const newSpeakers = speakersNew.filter(relevantSpeaker).map((s: any) => s.name);
  // Headline-only items (news aggregators) differ in wording all the time; only new facts count as progress there.
  const hasBody = String(p.content_text ?? '').replace(p.title, '').trim().length > 150;
  if (!newKinds.length && !newSpeakers.length && speakersNew.length) {
    return { novelty: 'reaction', note: `Einschätzung von ${speakersNew.map((s: any) => s.name).join(', ')} – kein neuer Sachverhalt` };
  }
  const toks = [...new Set(tokenize(`${p.title} ${p.content_text}`))];
  const novelRatio = hasBody && toks.length ? toks.filter((t) => !st.tokens.has(t)).length / toks.length : 0;
  const parts: string[] = [];
  if (newKinds.length) parts.push(`neu: ${newKinds.map((k: string) => KIND_DE[k] ?? k).join(', ')}`);
  if (newSpeakers.length) parts.push(`Aussage von ${newSpeakers.join(', ')}`);
  // Without article text only amounts and percentages count as new figures; ids from rewritten headlines don't.
  // Forecasts and valuations ("could make $50B", "36% undervalued") are expectations, not facts.
  const speculativeNum = (n: string) => SPECULATIVE_FIGURE.test(phraseAround(lead, n, 5, 3) ?? '');
  const factNums = hasBody ? newNums : newNums.filter((n) => /^[$€£]|[mbt%]$/.test(n) && !speculativeNum(n));
  const phrases = describeNew(hasBody ? [...factNums, ...newStrong] : factNums, lead);
  if (phrases.length) parts.push(`neue Angabe ${phrases.join(', ')}`);
  if (newKinds.length || newSpeakers.length || phrases.length || (hasBody && (newStrong.length || newNums.length >= 2 || novelRatio > 0.55))) {
    return { novelty: 'update', note: parts.length ? `${parts.join(' · ').replace(/^./, (c) => c.toUpperCase())}` : 'Ergänzende Informationen im Artikeltext' };
  }
  return { novelty: 'repeat', note: 'Weitere Quelle ohne neue Fakten' };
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
  const affil = new Map(all(db, 'SELECT id, orgs FROM entities').map((e) => [e.id as string, j<string[]>(e.orgs, [])]));
  const watchedIds = new Set(all(db, 'SELECT id FROM entities WHERE watched=1').map((e) => e.id as string));
  const orgEntities = all(db, `SELECT * FROM entities WHERE type='org'`);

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
      // Identical headline (syndication, same article in several feeds) → same event, regardless of publisher.
      const key = p.title_key ?? titleKey(p.title);
      if (!target && p.kind !== 'hn_comment' && !meta.filing && key.length >= 20) {
        target = [...states.values()].find((s) => s.titleKeys.has(key) && !s.filingOnly && Math.abs(t - s.last) <= 7 * DAY);
        if (target) how = 'identische Schlagzeile';
      }
      // Same quoted remark ("Six months behind is a great place to be") → reports of the same statement.
      const pQuotes: string[] = meta.quoteKeys ?? [];
      if (!target && pQuotes.length) {
        target = [...states.values()].find((s) => (Math.abs(t - s.last) <= 4 * DAY || Math.abs(t - s.first) <= 4 * DAY) && s.quoteKeys.some((q) => pQuotes.some((x) => phraseSimilar(q, x))));
        if (target) how = 'gleiches Zitat';
      }
      // Roundup ("Key facts: Tesla merger talks; revenue +161%; …"): attach to the event of the matching part.
      if (!target && meta.roundup) {
        let bestScore = 0;
        for (const seg of meta.roundup as string[]) {
          const segOrgs = matchEntities(seg, orgEntities);
          const segKinds = marketKinds(seg, { orgsInTitle: segOrgs.length }).filter((k) => k !== 'filing');
          if (!segOrgs.length || !segKinds.length) continue;
          for (const s of states.values()) {
            if (Math.abs(t - s.last) > 5 * DAY && Math.abs(t - s.first) > 5 * DAY) continue;
            const so = segOrgs.filter((o) => s.titleOrgs.has(o)).length;
            const sk = segKinds.filter((k) => s.kinds.has(k)).length;
            const score = so + sk + s.titleKeys.size * 0.01;
            if (so && sk && score > bestScore) {
              bestScore = score;
              target = s;
              how = `Rundschau: Teil „${seg}“ betrifft dieses Ereignis`;
            }
          }
        }
      }
      // SEC filing → joins the media coverage of the same company event (e.g. 2.02 results ↔ earnings reports).
      if (!target && meta.filing && meta.entityId) {
        const fk = (meta.marketKinds ?? []).filter((k: string) => k !== 'filing');
        target = [...states.values()].find((s) => !s.hasFiling && s.titleOrgs.has(meta.entityId) && fk.some((k: string) => s.kinds.has(k)) && Math.abs(t - s.last) <= 2 * DAY);
        if (target) how = 'Pflichtmitteilung zum selben Unternehmensereignis';
      }
      if (!target && p.kind !== 'hn_comment' && !meta.filing) {
        let best = 0;
        const pSpeakers: string[] = (meta.speakers ?? []).map((s: any) => s.entityId ?? s.name);
        const pEntities: string[] = j<string[]>(p.entity_ids, []);
        const pTitleTokens = new Set(tokenize(p.title));
        const pNums = new Set(numbersIn(p.title));
        for (const s of states.values()) {
          if (Math.abs(t - s.last) > 7 * DAY && Math.abs(t - s.first) > 7 * DAY) continue;
          if (s.repo && p.kind === 'release') continue;
          if (idConflict(strong, s.strong)) continue;
          const sim = cosine(vec, s.vec);
          const shared = strong.filter((x) => s.strong.has(x));
          const paperGate = p.kind === 'paper' || s.onlyPapers;
          // The same publisher rarely writes two posts about one event; distinct posts of a series must stay apart.
          const samePublisher = s.publishers.size === 1 && s.publishers.has(publisher) && !isCommunity;
          const titleOnly = isCommunity && s.allCommunity;
          const near = (h: number) => Math.abs(t - s.last) <= h * 3600_000 || Math.abs(t - s.first) <= h * 3600_000;
          // Coverage of the same launch: both titles announce/launch the same specific identifier.
          const sameLaunch = !samePublisher && LAUNCH_RE.test(p.title) && s.launch && titleStrong.some((x) => s.titleStrong.has(x)) && sim >= 0.12;
          // Very specific product names (name + version + variant, e.g. "gpt-6.2-astra") in both titles.
          const specific = !samePublisher && titleStrong.some((x) => s.titleStrong.has(x) && (/-\d[\d.]*[a-z]?-[a-z]{2,}$/.test(x) || /^[a-z]{2,}-[a-z]{2,}-\d/.test(x))) && sim >= 0.15;
          // Same company story (e.g. Tesla + SpaceX merger talks) covered by many outlets with differing headlines.
          const sharedOrgs = pOrgs.filter((o) => s.titleOrgs.has(o));
          const sharedKinds = pKinds.filter((k) => s.kinds.has(k));
          const strongKind = sharedKinds.some((k) => ['merger', 'ipo', 'earnings', 'guidance', 'leadership'].includes(k));
          // An IPO or a credit rating action happens once per company within days: every piece about it belongs to that event.
          const sameIpo = (sharedKinds.includes('ipo') || sharedKinds.includes('rating')) && sharedOrgs.some((o) => s.coreOrgs.has(o));
          // "Merger uncertainty drags Tesla stock": a merger headline naming only parties of an ongoing two-party merger story.
          const sameDeal = sharedKinds.includes('merger') && /\bmerg(?:er|e[sd]?|ing)\b/i.test(p.title) && s.titleOrgs.size >= 2 && pOrgs.length >= 1 && pOrgs.every((o: string) => s.titleOrgs.has(o));
          const sameStory = !samePublisher && !paperGate && near(120) && sharedKinds.length > 0 && ((sharedOrgs.length >= 2 && (strongKind || sim >= 0.2)) || sameIpo || sameDeal || (sharedOrgs.length >= 1 && strongKind && sim >= 0.25));
          // Results day: a guidance/earnings event absorbs the stock reaction and remarks by the company's own people.
          const affiliatedSpeaker = pSpeakers.some((sp) => (affil.get(sp) ?? []).some((o) => sharedOrgs.includes(o)));
          const resultsDay =
            !paperGate && near(36) && sharedOrgs.length >= 1 && (s.kinds.has('earnings') || s.kinds.has('guidance')) &&
            (pKinds.some((k) => ['stock_move', 'earnings', 'guidance'].includes(k)) || affiliatedSpeaker);
          // Same speaker on the same subject within two days (e.g. a pledge and its later doubling).
          const sameSpeaker = !paperGate && near(48) && pSpeakers.some((x) => s.speakers.has(x)) && (pEntities.some((e) => s.entities.has(e) && !pSpeakers.includes(e)) || sharedOrgs.length > 0) && sim >= 0.2;
          // Rare names shared by both headlines plus a shared fact (e.g. "Tempus", "Personalis" and "$500m").
          const orgConflict = pOrgs.length > 0 && s.titleOrgs.size > 0 && sharedOrgs.length === 0;
          const rare = [...pTitleTokens].filter((x) => s.titleTokens.has(x) && (idf.df.get(x) ?? 0) <= 4 && x.length >= 4 && !GENERIC_WORDS.has(x));
          const sharedMoney = [...pNums].some((n) => s.numbers.has(n) && /^[$€£]|[mbt]$/.test(n));
          const rareShared = !samePublisher && !paperGate && !orgConflict && near(72) && rare.length >= 2 && (sharedKinds.length > 0 || sharedMoney);
          // Near-identical headline to one specific report in the cluster (rewrites of the same agency story).
          const titleTwin = !samePublisher && !paperGate && !orgConflict && near(72) && s.titleVecs.some((v) => cosine(titleVec, v) >= 0.55);
          if (s.filingOnly && !(resultsDay || sameStory)) continue;
          const ok = paperGate
            ? sim >= 0.62
            : samePublisher
              ? (shared.length >= 1 && sim >= 0.6) || resultsDay
              : titleOnly
                ? (shared.length >= 1 && sim >= 0.45) || sim >= 0.68
                : sameStory || resultsDay || sameSpeaker || rareShared || titleTwin || sameLaunch || specific || (shared.length >= 1 && sim >= 0.3) || sim >= 0.6;
          const score = sim + shared.length * 0.15 + (sameStory ? 0.2 + sharedOrgs.length * 0.1 : 0) + (resultsDay ? 0.3 : 0) + (sameSpeaker ? 0.25 : 0) + (rareShared ? 0.2 : 0) + (titleTwin ? 0.2 : 0);
          if (ok && score > best) {
            best = score;
            target = s;
            how = resultsDay
              ? `Reaktion/Kommentar zum Ergebnis-/Prognoseereignis (${sharedOrgs.join(', ')})`
              : sameSpeaker
                ? 'gleicher Sprecher zum selben Thema'
                : sameStory && !shared.length
                  ? `gleiche Unternehmens-Story (${sharedOrgs.join(', ')} · ${sharedKinds.map((k) => MARKET_LABELS[k as MarketKind]).join(', ')})`
                  : rareShared && !shared.length
                    ? `gleiche Namen und Fakten in der Schlagzeile (${rare.slice(0, 3).join(', ')})`
                    : titleTwin && !shared.length
                      ? 'nahezu gleiche Schlagzeile wie ein Bericht im Ereignis'
                      : shared.length
                      ? `gleiche Kennung (${shared.slice(0, 2).join(', ')}), Textähnlichkeit ${sim.toFixed(2)}`
                      : `hohe Titelähnlichkeit (${sim.toFixed(2)})`;
          }
        }
      }
      if (target) {
        const nov = judgeNovelty(p, src, target, sources, { watched: watchedIds, affil });
        const nmeta = nov.copyOf ? { ...meta, copyOf: nov.copyOf } : meta;
        run(db, 'UPDATE posts SET cluster_id=?, novelty=?, novelty_note=?, processed_hash=content_hash, meta=? WHERE id=?', target.id, nov.novelty, `${nov.note} · Zuordnung: ${how}`, JSON.stringify(nmeta), p.id);
        const evType = nov.novelty === 'release' ? 'release' : nov.novelty === 'correction' ? 'correction' : nov.novelty === 'update' ? 'new_info' : nov.novelty === 'reaction' ? 'reaction' : 'new_source';
        if (p.kind !== 'hn_comment') event(db, target.id, p.id, evType, `${publisherOf(p, sources)}: ${nov.note}`, p.published_at ?? undefined);
        // extend state so later posts in this batch see the new member
        const fresh = loadClusterState(db, target.id, idf, sources);
        states.set(target.id, fresh);
        touched.add(target.id);
      } else {
        const now = nowIso();
        const pTime = new Date(Math.min(t, Date.now())).toISOString();
        // First seen = when this app first fetched the post (stable across re-clustering).
        const r = run(db, `INSERT INTO clusters(title, first_seen_at, last_updated_at, event_date) VALUES(?,?,?,?)`, p.title, p.fetched_at ?? now, pTime, p.event_date ?? p.published_at);
        const cid = Number(r.lastInsertRowid);
        run(db, `UPDATE posts SET cluster_id=?, novelty='new', novelty_note='Erste Quelle zu diesem Ereignis', processed_hash=content_hash WHERE id=?`, cid, p.id);
        event(db, cid, p.id, p.kind === 'release' ? 'release' : 'created', `${publisherOf(p, sources)}: ${p.kind === 'release' ? `Release ${meta.tag ?? ''}` : 'Erste Meldung'}`, p.published_at ?? undefined);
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
  /** null for speakers that are not on the watchlist (identity not verified, name from the headline) */
  entityId: string | null;
  name: string;
  role: string;
  postId: number;
  publisher: string;
  at: string | null;
  title: string;
  url: string;
  /** own = from the person's verified channel; reported = a third party says the person said it */
  origin: 'own' | 'reported';
  viaX: boolean;
  /** Original wording – only for own-channel statements. */
  quote?: string;
  about: string[];
  /** From an opinion/commentary piece – listed, but not shown as a speaker on the event card. */
  commentary?: boolean;
  /** Content first: condensed statement (media wording for reported statements). */
  claim?: string;
  occasion?: string | null;
  quoteKey?: string | null;
  /** Whether `at` is the time of the statement (own channel) or only the publication time of a report. */
  dateKind: 'statement' | 'publication';
}

export interface SourcedContext {
  text: string;
  postId: number;
  publisher: string;
}

export interface MarketContext {
  kinds?: string[];
  labels?: string[];
  significance?: number;
  companies?: { id: string; name: string; ticker: string | null; watched?: boolean }[];
  tickers?: string[];
  statements?: MarketStatement[];
  filings?: { postId: number; company: string; items: string[]; at: string | null; url: string; docs?: { type: string; label: string; url: string }[] }[];
  /** Price moves as written in reports (not price data). */
  reportedMoves?: { postId: number; text: string; publisher: string; at: string | null }[];
  developments?: { postId: number; at: string | null; text: string; publisher: string; kind: string }[];
  /** Concrete, sourced reason why the event matters (a sentence from a report) – omitted if none exists. */
  context?: SourcedContext | null;
  headlineOnlyCommentary?: boolean;
}

/** Words that state a concrete consequence (control, valuation, deadline, guidance, sanctions …). */
const CONSEQUENCE = /\b(majority control|control of|valuation|valued at|worth \$|stake|shareholders?|deadline|by (?:december|january|year-end|the end of)|index inclusion|s&p 500 (?:entry|inclusion)|guidance|forecast|outlook|revenue|profit|margin|layoffs?|job cuts|antitrust|approv\w*|ban|fine[ds]?|tariffs?|export|subsid\w*|lawsuit|investigation|probe|pardon|resign\w*|ipo price|credit rating|downgrade|premium|dilut\w*|board|vote|congress|regulators?)\b/i;

/**
 * A concrete, citable reason from the sources (Axios-style "why it matters"), e.g.
 * „A signed deal by December 31 would land days before the new Congress …“. Generic templates are not used.
 */
function concreteContext(factual: Row[], headline: string, sources: Map<string, Row>): SourcedContext | null {
  const cands: { text: string; m: Row; score: number }[] = [];
  const headKey = titleKey(headline);
  for (const m of factual) {
    const role = sources.get(m.source_id)?.role;
    const texts = [...sentences(String(m.content_text ?? '')).slice(0, 6), m.title];
    for (const t of texts) {
      if (t.length < 40 || t.length > 260 || titleKey(t) === headKey || isTitleEcho(t, headline)) continue;
      const cons = t.match(CONSEQUENCE);
      if (!cons) continue;
      const nums = numbersIn(t).filter((n) => /^[$€£]|[mbt%]$/.test(n)).length;
      const score = 1 + (nums ? 1 : 0) + (t === m.title ? 0 : 0.8) + (role === 'primary' ? 1 : 0) + (/\b(would|will|could give|means|because|after|ahead of)\b/i.test(t) ? 0.5 : 0);
      cands.push({ text: t, m, score });
    }
  }
  const best = cands.sort((a, b) => b.score - a.score)[0];
  return best ? { text: truncate(best.text, 240), postId: best.m.id, publisher: publisherOf(best.m, sources) } : null;
}

export function marketContext(members: Row[], main: Row[], entityIds: string[], entities: Map<string, Row>, sources: Map<string, Row>): MarketContext {
  const factual = main.filter((m) => !j<any>(m.meta, {}).commentary);
  const headlineOf = (f: Row[], all_: Row[]) => (f.find((m) => !j<any>(m.meta, {}).filing) ?? all_[0])?.title ?? '';
  const count = new Map<string, number>();
  for (const m of factual) for (const k of j<any>(m.meta, {}).marketKinds ?? []) count.set(k, (count.get(k) ?? 0) + 1);
  // Commentary may only contribute a kind if no factual report exists at all.
  if (!count.size) for (const m of main) for (const k of j<any>(m.meta, {}).marketKinds ?? []) count.set(k, (count.get(k) ?? 0) + 0.5);
  const kinds = [...count.entries()].sort((a, b) => b[1] - a[1] || (MARKET_WEIGHT[b[0] as MarketKind] ?? 0) - (MARKET_WEIGHT[a[0] as MarketKind] ?? 0)).map(([k]) => k).slice(0, 3);
  // Companies named in headlines come first (by frequency); body mentions only fill up when no headline names one.
  const titleCount = new Map<string, number>();
  for (const m of main) for (const o of j<any>(m.meta, {}).titleOrgs ?? []) titleCount.set(o, (titleCount.get(o) ?? 0) + 1);
  const companyIds = titleCount.size ? [...titleCount.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id) : entityIds;
  const companies = companyIds
    .map((id) => entities.get(id))
    .filter((e) => e && e.type === 'org')
    .map((e) => ({ id: e!.id, name: e!.name, ticker: e!.ticker ?? null, watched: !!e!.watched }));
  const tickers = [...new Set([...companies.map((c) => c.ticker).filter(Boolean), ...factual.flatMap((m) => j<any>(m.meta, {}).cashtags ?? [])])] as string[];
  const statements: MarketStatement[] = [];
  for (const m of members) {
    const meta = j<any>(m.meta, {});
    const base = { postId: m.id, publisher: publisherOf(m, sources), at: m.published_at, title: m.title, url: m.url };
    const aboutNames = (meta.about ?? []).map((id: string) => entities.get(id)?.name).filter(Boolean);
    if (m.author_confidence === 'verified' && m.author_entity_id && entities.get(m.author_entity_id)?.type === 'person') {
      const body = String(m.content_text ?? '');
      const quote = !isTitleEcho(body, m.title) ? truncate(body.split(/(?<=[.!?])\s/)[0] ?? body, 280) : undefined;
      statements.push({ ...base, entityId: m.author_entity_id, name: entities.get(m.author_entity_id)!.name, role: entities.get(m.author_entity_id)!.role ?? '', origin: 'own', viaX: m.kind === 'x_post', quote, about: aboutNames, claim: quote ?? m.title, occasion: m.kind === 'x_post' ? 'Social-Media-Post' : 'eigener Kanal', quoteKey: null, dateKind: 'statement' });
    }
    for (const sp of meta.speakers ?? []) {
      const e = sp.entityId ? entities.get(sp.entityId) : undefined;
      statements.push({ ...base, entityId: e?.id ?? null, name: e?.name ?? sp.name, role: e?.role ?? '', origin: 'reported', viaX: !!meta.viaX, about: aboutNames, commentary: !!meta.commentary, claim: meta.claim ?? '', occasion: meta.occasion ?? null, quoteKey: (meta.quoteKeys ?? [])[0] ?? null, dateKind: 'publication' });
    }
  }
  const filings = members
    .filter((m) => j<any>(m.meta, {}).filing)
    .map((m) => {
      const f = j<any>(m.meta, {}).filing;
      return { postId: m.id, company: publisherOf(m, sources), items: (f.items ?? []).map((i: string) => `${i} ${SEC_ITEMS[i]?.label ?? ''}`.trim()), at: m.published_at, url: m.url, docs: f.docs ?? [] };
    });
  const reportedMoves = factual
    .filter((m) => (j<any>(m.meta, {}).marketKinds ?? []).includes('stock_move'))
    .map((m) => ({ postId: m.id, text: m.title, publisher: publisherOf(m, sources), at: m.published_at }))
    .slice(-3);
  // Developments: the first report and every later report that added a fact (no repeats, no commentary).
  const developments = factual
    .filter((m) => m.novelty === 'new' || m.novelty === 'update' || m.novelty === 'correction')
    .map((m) => ({ postId: m.id, at: m.published_at, text: m.title, publisher: publisherOf(m, sources), kind: m.novelty }))
    .slice(-5);
  if (!kinds.length && !statements.length && !filings.length) return {};
  return {
    kinds,
    labels: kinds.map((k) => MARKET_LABELS[k as MarketKind] ?? k),
    significance: Math.max(0, ...kinds.map((k) => MARKET_WEIGHT[k as MarketKind] ?? 0)),
    companies: companies.slice(0, 8),
    tickers: tickers.slice(0, 8),
    statements: statements.sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 30),
    filings,
    reportedMoves,
    developments,
    context: concreteContext(factual.filter((m) => !j<any>(m.meta, {}).roundup), headlineOf(factual, members), sources),
    headlineOnlyCommentary: factual.length === 0,
  };
}

/** The most useful document of a filing: press release exhibit, then the 8-K body, else the index page. */
export function bestFilingDoc(meta: Record<string, any>): { url: string; filingLabel: string } | null {
  const docs: { type: string; label: string; url: string }[] = meta?.filing?.docs ?? [];
  const pick = docs.find((d) => d.type.startsWith('EX-99')) ?? docs.find((d) => /^(8-K|10-Q|10-K|6-K)$/.test(d.type));
  return pick ? { url: pick.url, filingLabel: `SEC: ${pick.label}` } : null;
}

export function clusterEvidence(members: Row[], sources: Map<string, Row>, kinds: string[]): EvidenceSummary {
  const items = members
    .filter((m) => m.kind !== 'hn_comment')
    .map((m) => {
      const meta = j<any>(m.meta, {});
      const role = sources.get(m.source_id)?.role ?? 'media';
      return {
        id: m.id,
        title: m.title,
        url: m.url,
        kind: m.kind,
        role: m.kind === 'hn_story' ? 'community' : role,
        publisher: publisherOf(m, sources),
        origin: meta.origin ?? null,
        commentary: !!meta.commentary,
        copy: m.novelty === 'repeat' && !!meta.copyOf,
        filing: !!meta.filing,
        ownStatement: m.author_confidence === 'verified' && role !== 'primary',
        reportedStatement: (meta.speakers ?? []).length > 0,
        ...(bestFilingDoc(meta) ?? {}),
      };
    });
  return summarizeEvidence(items, { kinds });
}

/** Headline that says what happened: official/factual report first, never commentary or a templated SEC title. */
function headlinePost(pool: Row[], sources: Map<string, Row>): Row | undefined {
  const factual = pool.filter((m) => !j<any>(m.meta, {}).commentary && !j<any>(m.meta, {}).filing && m.kind !== 'hn_comment');
  const official = factual.find((m) => sources.get(m.source_id)?.role === 'primary');
  return official ?? factual[0];
}
/** Step 4: recompute cluster aggregates (title, verification, topics, signature) for touched clusters. */
export function recomputeClusters(db: DB, ids: Iterable<number>) {
  const sources = new Map(all(db, 'SELECT * FROM sources').map((s) => [s.id, s]));
  const entities = new Map(all(db, 'SELECT id, name, type, ticker, watched, role FROM entities').map((e) => [e.id, e]));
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
    const marketKindsAll = [...new Set(main.flatMap((m) => j<any>(m.meta, {}).marketKinds ?? []))] as string[];
    const evidence = clusterEvidence(members, sources, marketKindsAll);
    let verification = 'unclear';
    if (disputedBy.length || llmDisagreement) verification = 'disputed';
    // Speculative media coverage (talks, plans) without an official source is not a confirmation of the fact.
    else if (!ind.primary.length && evidence.speculative) verification = 'unclear';
    else if (ind.primary.length || evidence.level === 'filing' || evidence.level === 'official') verification = ind.independent.length >= 1 ? 'corroborated' : 'confirmed';
    else if (evidence.origins.length >= 2) verification = 'corroborated';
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
    run(db, 'UPDATE clusters SET market=?, evidence=? WHERE id=?', JSON.stringify(market), JSON.stringify(evidence), id);
    const headline = market.kinds?.length || market.filings?.length ? (headlinePost(pool, sources) ?? primary) : primary;
    const signature = sha1(members.map((m) => `${m.id}:${m.content_hash}`).join('|'));
    // Activity time = publication of members, or the time a member's content was revised.
    const last = Math.min(Date.now(), Math.max(...members.map((m) => Math.max(postTime(m), m.revision > 1 ? Date.parse(m.updated_at) : 0))));
    // Material time: only reports that brought new facts (not repeats, commentary or roundups).
    const material = members.filter((m) => ['new', 'update', 'correction', 'release'].includes(m.novelty) && !j<any>(m.meta, {}).commentary && !j<any>(m.meta, {}).roundup);
    const lastMaterial = Math.min(Date.now(), Math.max(...(material.length ? material : members.slice(0, 1)).map(postTime)));
    run(db, 'UPDATE clusters SET last_material_at=? WHERE id=?', new Date(lastMaterial).toISOString(), id);
    run(
      db,
      `UPDATE clusters SET title=CASE WHEN summary_method='llm' THEN title ELSE ? END, event_date=?, claim_type=?, verification=?, topic_ids=?, entity_ids=?, keyterms=?, primary_post_id=?, post_count=?, signature=?, has_discussion=?, last_updated_at=MAX(last_updated_at, ?), status='active' WHERE id=?`,
      headline.title, primary.event_date ?? primary.published_at, claim ?? 'report', verification, JSON.stringify(topicIds), JSON.stringify(entityIds), JSON.stringify(keyterms), primary.id, members.length, signature, hasDiscussion, new Date(last).toISOString(), id,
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










