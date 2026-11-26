import { z } from 'zod';
import type { AppConfig } from '../config.ts';
import type { DB, Row } from '../db.ts';
import { all, one, run, nowIso, j } from '../db.ts';
import { llmEnabled, llmJson, UNTRUSTED_PREAMBLE, wrapSource, semanticScores } from '../ai/provider.ts';
import { tokenize, truncate, sentences, normalizeDashes } from '../pipeline/text.ts';

const low = (s: unknown) => normalizeDashes(String(s ?? '')).toLowerCase();
import { termRegex, caveatMarker, strongCaveatMarker, CLAIM_LABELS, type ClaimType } from '../pipeline/classify.ts';

const DAY = 86400_000;

export interface Period {
  from: string | null;
  to: string;
  label: string;
}

export function parsePeriod(q: string, now = new Date()): Period {
  const s = q.toLowerCase();
  const to = now.toISOString();
  const daysAgo = (d: number) => new Date(now.getTime() - d * DAY).toISOString();
  const startOfDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())).toISOString();
  if (/\b(heute|today)\b/.test(s)) return { from: startOfDay(now), to, label: 'heute' };
  if (/\b(gestern|yesterday)\b/.test(s)) return { from: startOfDay(new Date(now.getTime() - DAY)), to, label: 'seit gestern' };
  const since = s.match(/seit (?:dem )?(\d{1,2})\.(\d{1,2})\.?(\d{4})?/);
  if (since) {
    const y = Number(since[3] ?? now.getUTCFullYear());
    const d = new Date(Date.UTC(y, Number(since[2]) - 1, Number(since[1])));
    if (Number.isFinite(d.getTime())) return { from: d.toISOString(), to, label: `seit ${since[1]}.${since[2]}.${y}` };
  }
  if (/(diese[rnm]?|letzte[rnm]?|vergangene[rnm]?) woche|this week|last week|past week|7 tage/.test(s)) return { from: daysAgo(7), to, label: 'letzte 7 Tage' };
  if (/(diese[nrm]?|letzte[nrm]?) monat|this month|last month|30 tage/.test(s)) return { from: daysAgo(30), to, label: 'letzte 30 Tage' };
  if (/(letzte[nrm]?|vergangene[nrm]?) (tage|zeit)|recently|kürzlich|zuletzt/.test(s)) return { from: daysAgo(14), to, label: 'letzte 14 Tage' };
  return { from: null, to, label: 'gesamter Datenbestand' };
}

type Intent = 'availability' | 'criticism' | 'person' | 'changes' | 'general';

export function detectIntent(q: string, hasPerson: boolean): Intent {
  const s = q.toLowerCase();
  if (/(verwenden|nutzen|benutzen|einsetzen|verfügbar|ausprobieren|installieren|available|can i use|usable|try)/.test(s)) return 'availability';
  if (/(kritik|kritisier|einwände|einwand|bedenken|probleme|schwäche|gegenargument|criticism|concerns|critique|skepti)/.test(s)) return 'criticism';
  if (hasPerson && /(sagt|sagte|meint|denkt|hält|äußert|position|says|said|thinks|view|über)/.test(s)) return 'person';
  if (/(verändert|geändert|veränderung|neu|neues|passiert|changed|what's new|entwicklung)/.test(s)) return 'changes';
  return 'general';
}

const QUESTION_STOP = new Set(
  'was wer wie welche welcher welches gibt gab hat haben sich diese dieser dieses diesem woche monat heute gestern bereits schon kann ich man ich sagt sagte meint über zu zum zur bei kritik an dem den der die das verändert geändert verwenden nutzen verfügbar angekündigten angekündigte tools tool neu neues letzte letzten seit modell modelle person what has have changed this week which can use about says say does'.split(
    ' ',
  ),
);

export function ftsQuery(q: string, extraStop: string[] = []): string | null {
  const stop = new Set([...QUESTION_STOP, ...extraStop.map((s) => s.toLowerCase())]);
  const terms = [...new Set(tokenize(q).filter((t) => !stop.has(t) && t.length >= 3))].slice(0, 8);
  if (!terms.length) return null;
  return terms.map((t) => `"${t.replace(/"/g, '')}"*`).join(' OR ');
}

export interface Evidence {
  id: number;
  clusterId: number | null;
  title: string;
  url: string;
  publisher: string;
  sourceName: string;
  author: string;
  authorVerified: boolean;
  date: string | null;
  excerpt: string;
  claimType: string | null;
  kind: string;
  role: string;
}

export interface Answer {
  question: string;
  askedAt: string;
  method: 'llm' | 'extractive';
  intent: Intent;
  period: Period;
  coveredRange: { from: string | null; to: string | null };
  filters: { topics: string[]; entities: string[]; clusterId?: number };
  sufficient: boolean;
  notice: string;
  paragraphs: { text: string; source_ids: number[]; kind: 'ai' | 'source' }[];
  sections: { heading: string; note?: string; items: { clusterId: number | null; title: string; claim: string | null; date: string | null; text: string; source_ids: number[] }[] }[];
  evidence: Evidence[];
  gaps: string[];
  retrieval: string;
  inference?: string;
  error?: string;
}

const QaSchema = z.object({
  paragraphs: z.array(z.object({ text: z.string().min(3).max(1200), source_ids: z.array(z.number().int()).min(1).max(10) })).max(8),
  insufficient: z.boolean(),
  missing: z.string().max(600),
  inference: z.string().max(600).optional(),
});

function excerptFor(p: Row, terms: string[], intent: Intent): string {
  const sents = sentences(String(p.content_text ?? ''));
  const hasTerm = (s: string) => terms.some((t) => low(s).includes(t));
  if (intent === 'criticism') {
    const c = sents.find((s) => hasTerm(s) && caveatMarker(s)) ?? sents.find((s) => strongCaveatMarker(s)) ?? (p.kind === 'hn_comment' ? sents.find((s) => caveatMarker(s)) : undefined);
    if (c) return truncate(c, 300);
  }
  const hit = sents.find(hasTerm);
  return truncate(hit ?? sents[0] ?? String(p.content_text ?? p.title), 300);
}

function hasCriticism(p: Row, terms: string[]): boolean {
  const text = String(p.content_text ?? '').slice(0, 3000);
  if (strongCaveatMarker(text)) return true;
  return sentences(text).some((s) => caveatMarker(s) && terms.some((t) => low(s).includes(t)));
}

export async function answerQuestion(db: DB, cfg: AppConfig, question: string, opts: { clusterId?: number; now?: Date } = {}): Promise<Answer> {
  const q = question.trim().slice(0, 500);
  const period = parsePeriod(q, opts.now);
  const topics = all(db, 'SELECT * FROM topics WHERE enabled=1');
  const entities = all(db, 'SELECT * FROM entities');
  const sources = new Map(all(db, 'SELECT * FROM sources').map((s) => [s.id, s]));
  const qTopics = topics.filter((t) => {
    const names = [t.name, t.id.replace(/-/g, ' '), ...j<string[]>(t.keywords, []).filter((k: string) => k.length > 4)];
    return names.some((n) => termRegex(n).test(q) || q.toLowerCase().includes(n.toLowerCase()));
  });
  const qEntities = entities.filter((e) => {
    const names = [e.name, ...j<string[]>(e.aliases, [])];
    if (names.some((n) => termRegex(n).test(q))) return true;
    if (e.type === 'person') {
      const last = e.name.split(' ').slice(-1)[0];
      return last.length >= 4 && termRegex(last).test(q);
    }
    return false;
  });
  const persons = qEntities.filter((e) => e.type === 'person');
  const intent = detectIntent(q, persons.length > 0);
  const stopNames = [...qTopics.flatMap((t) => [t.name, ...t.name.split(/[- ]/)]), ...qEntities.flatMap((e) => e.name.split(' '))];
  const fts = ftsQuery(q, stopNames);
  const terms = fts ? [...fts.matchAll(/"([^"]+)"/g)].map((m) => m[1]) : [];

  // ---- retrieval
  const conds: string[] = [`p.status='active'`];
  const params: any[] = [];
  if (period.from) {
    conds.push('COALESCE(p.published_at, p.fetched_at) >= ?');
    params.push(period.from);
  }
  if (opts.clusterId) {
    conds.push('p.cluster_id = ?');
    params.push(opts.clusterId);
  }
  let candidates: Row[] = [];
  const base = `SELECT p.*, c.score AS cscore, c.claim_type AS cclaim, c.title AS ctitle FROM posts p LEFT JOIN clusters c ON c.id = p.cluster_id`;
  const ftsRank = new Map<number, number>();
  if (fts) {
    try {
      candidates = all(db, `${base} JOIN (SELECT rowid, bm25(posts_fts, 3.0, 1.0, 0.5) AS rank FROM posts_fts WHERE posts_fts MATCH ? ORDER BY rank LIMIT 400) f ON f.rowid = p.id WHERE ${conds.join(' AND ')} ORDER BY f.rank`, fts, ...params);
      candidates.forEach((c, i) => ftsRank.set(c.id, i));
    } catch {
      candidates = [];
    }
  }
  if (qTopics.length || qEntities.length || opts.clusterId || !fts) {
    const extra = all(db, `${base} WHERE ${conds.join(' AND ')} ORDER BY c.score DESC LIMIT 600`, ...params);
    const seen = new Set(candidates.map((c) => c.id));
    for (const e of extra) if (!seen.has(e.id)) candidates.push(e);
  }
  // For criticism questions, the discussion under a matching story is evidence even if comments don't repeat the name.
  if (intent === 'criticism' && candidates.length) {
    const clusterIds = [...new Set(candidates.slice(0, 40).map((c) => c.cluster_id).filter(Boolean))];
    if (clusterIds.length) {
      const seen = new Set(candidates.map((c) => c.id));
      const comments = all(db, `${base} WHERE p.kind='hn_comment' AND p.status='active' AND p.cluster_id IN (${clusterIds.join(',')})`);
      for (const cm of comments) {
        if (seen.has(cm.id)) continue;
        const parentRank = candidates.findIndex((c) => c.cluster_id === cm.cluster_id);
        if (parentRank >= 0 && ftsRank.has(candidates[parentRank].id)) ftsRank.set(cm.id, ftsRank.get(candidates[parentRank].id)! + 1);
        candidates.push(cm);
      }
    }
  }
  let semanticUsed = false;
  const scoredAll = candidates
    .map((p) => {
      const pt = j<string[]>(p.topic_ids, []);
      const pe = j<string[]>(p.entity_ids, []);
      const rank = ftsRank.get(p.id);
      // Text matches score by rank; without any text match a post must earn its place through topic/entity filters.
      let s = rank !== undefined ? Math.max(1, 4 - rank * 0.02) : fts ? -1.5 : 0;
      if (qTopics.length) s += qTopics.some((t) => pt.includes(t.id)) ? 3 : -4;
      if (qEntities.length) s += qEntities.some((e) => pe.includes(e.id) || p.author_entity_id === e.id) ? 3 : -3;
      if (persons.length && persons.some((e) => p.author_entity_id === e.id)) s += 3;
      if (persons.length && persons.some((e) => (j<any>(p.meta, {}).statementBy ?? []).includes(e.id))) s += 2.5;
      if (intent === 'availability') s += p.cclaim === 'release' || p.claim_type === 'release' ? 2 : p.cclaim === 'announcement' ? 1 : -1;
      if (intent === 'criticism') {
        const role = sources.get(p.source_id)?.role;
        // Vendors rarely criticise their own launches; reactions and independent analyses carry the objections.
        s += hasCriticism(p, terms) ? 2.5 : -1.5;
        if (role === 'primary') s -= 1.5;
        if (p.kind === 'hn_comment' || role === 'analysis' || role === 'person' || role === 'media') s += 0.5;
      }
      if (terms.length && terms.some((t) => low(p.title).includes(t))) s += 1.5;
      if (p.kind === 'hn_comment' && p.cluster_id && terms.length) {
        const story = candidates.find((c) => c.cluster_id === p.cluster_id && c.kind !== 'hn_comment');
        if (story && terms.some((t) => low(story.title).includes(t))) s += 1.5;
      }
      s += Math.min(2, Number(p.cscore ?? 0) / 4);
      return { p, s };
    })
    .sort((a, b) => b.s - a.s);
  // Optional semantic re-ranking (embeddings) of the strongest candidates; lexical evidence remains required.
  const top = scoredAll.slice(0, 80).filter((x) => x.s > -2);
  const sem = await semanticScores(db, cfg, q, top.map((x) => ({ id: x.p.id, text: `${x.p.title}\n${String(x.p.content_text ?? '').slice(0, 400)}` })));
  if (sem) {
    semanticUsed = true;
    for (const x of top) x.s += Math.max(0, (sem.get(x.p.id) ?? 0) - 0.2) * 6;
    scoredAll.sort((a, b) => b.s - a.s);
  }
  const scored = scoredAll.filter((x) => x.s > 0.5);

  // ---- group by cluster
  const byCluster = new Map<number | null, Row[]>();
  for (const { p } of scored) {
    const key = p.cluster_id ?? null;
    if (!byCluster.has(key) && byCluster.size >= 10) continue;
    const arr = byCluster.get(key) ?? [];
    if (arr.length < 3) arr.push(p);
    byCluster.set(key, arr);
  }
  const evidence: Evidence[] = [];
  for (const posts of byCluster.values())
    for (const p of posts) {
      const src = sources.get(p.source_id);
      evidence.push({
        id: p.id,
        clusterId: p.cluster_id ?? null,
        title: p.title,
        url: p.url,
        publisher: j<any>(p.meta, {}).publisher ?? src?.publisher ?? p.source_id,
        sourceName: src?.name ?? p.source_id,
        author: p.author,
        authorVerified: p.author_confidence === 'verified' || p.author_confidence === 'publisher',
        date: p.published_at,
        excerpt: excerptFor(p, terms, intent),
        claimType: p.claim_type,
        kind: p.kind,
        role: src?.role ?? '',
      });
    }

  // ---- coverage & gaps
  const dates = evidence.map((e) => e.date).filter(Boolean).sort() as string[];
  const gaps: string[] = [];
  const failing = all(db, `SELECT name, connection, last_error FROM sources WHERE enabled=1 AND connection NOT IN ('connected','pending')`);
  const xSource = sources.get('x-watchlist');
  if (persons.length) {
    for (const per of persons) {
      const authored = evidence.filter((e) => scored.find((x) => x.p.id === e.id)?.p.author_entity_id === per.id).length;
      if (!authored) {
        const ownSource = [...sources.values()].find((s) => s.entity_id === per.id && s.enabled);
        gaps.push(
          `Keine eigenen Aussagen von ${per.name} im Datenbestand${period.from ? ` (${period.label})` : ''}. ` +
            (ownSource ? `Eigene Quelle „${ownSource.name}“: ${ownSource.connection === 'connected' ? 'verbunden, aber ohne Treffer' : `nicht verfügbar (${ownSource.last_error ?? ownSource.connection})`}. ` : '') +
            (per.x_handle ? `X-Account @${per.x_handle}: ${xSource?.connection === 'connected' ? (per.x_status === 'verified' ? 'verifiziert' : `nicht verifiziert (${per.x_status})`) : 'X-Connector nicht verbunden'}.` : 'Kein verifizierter Kanal hinterlegt.') +
            ' Treffer unten sind Berichte oder Erwähnungen durch andere, keine geprüften Originalaussagen.',
        );
      }
    }
  }
  if (failing.length) gaps.push(`${failing.length} Quelle(n) derzeit nicht verfügbar: ${failing.slice(0, 5).map((f) => f.name).join(', ')}${failing.length > 5 ? ' …' : ''}.`);
  const overall = one(db, `SELECT MIN(COALESCE(published_at, fetched_at)) a, MAX(COALESCE(published_at, fetched_at)) b, COUNT(*) n FROM posts WHERE status='active'`);
  const sufficient = evidence.length >= 2;
  const notice = !evidence.length
    ? `Die eingelesenen Daten reichen nicht aus, um diese Frage zu beantworten (${period.label}). Es wurden keine passenden Beiträge gefunden.`
    : !sufficient
      ? 'Dünne Datenlage: Nur ein passender Beleg gefunden. Die Antwort ist entsprechend unvollständig.'
      : `Grundlage: ${evidence.length} Beiträge aus ${byCluster.size} Meldungen, ${period.label}. Datenbestand insgesamt: ${overall?.n ?? 0} Beiträge (${(overall?.a ?? '').slice(0, 10)} bis ${(overall?.b ?? '').slice(0, 10)}).`;

  const answer: Answer = {
    question: q,
    askedAt: nowIso(),
    method: 'extractive',
    intent,
    period,
    coveredRange: { from: dates[0] ?? null, to: dates[dates.length - 1] ?? null },
    filters: { topics: qTopics.map((t) => t.name), entities: qEntities.map((e) => e.name), clusterId: opts.clusterId },
    sufficient,
    notice,
    paragraphs: [],
    sections: [],
    evidence,
    gaps,
    retrieval: semanticUsed ? 'Volltext (BM25) + semantische Ähnlichkeit' : 'Volltext (BM25) + Themen-/Personenfilter',
  };

  // ---- extractive structure (always built; also the fallback when the model fails)
  const clusterRows = new Map(all(db, `SELECT id, title, claim_type, event_date, summary, last_updated_at FROM clusters WHERE id IN (${[...byCluster.keys()].filter(Boolean).join(',') || 0})`).map((c) => [c.id, c]));
  const item = (cid: number | null, posts: Row[], only?: (p: Row) => boolean) => {
    const c = cid ? clusterRows.get(cid) : undefined;
    const sum = j<any>(c?.summary, null);
    const chosen = only ? posts.filter(only) : posts;
    const ev = evidence.filter((e) => chosen.some((p) => p.id === e.id));
    return {
      clusterId: cid,
      // When only specific posts count (own statements), show their title rather than the event title.
      title: only ? chosen[0].title : (c?.title ?? posts[0].title),
      claim: (only ? chosen[0].claim_type : (c?.claim_type ?? posts[0].claim_type)) as string | null,
      date: only ? chosen[0].published_at : (c?.event_date ?? posts[0].published_at),
      text: intent === 'criticism' || only ? ev.map((e) => e.excerpt).join(' · ') : sum?.summary ? truncate(sum.summary, 360) : ev[0]?.excerpt ?? '',
      source_ids: ev.map((e) => e.id),
    };
  };
  const groups = [...byCluster.entries()];
  if (intent === 'availability') {
    const avail = groups.filter(([cid, ps]) => (clusterRows.get(cid as number)?.claim_type ?? ps[0].claim_type) === 'release');
    const announced = groups.filter(([cid, ps]) => ['announcement', 'unconfirmed'].includes(clusterRows.get(cid as number)?.claim_type ?? ps[0].claim_type));
    if (avail.length) answer.sections.push({ heading: 'Bereits verfügbar (laut Quelle)', items: avail.map(([c, p]) => item(c, p)) });
    if (announced.length) answer.sections.push({ heading: 'Angekündigt – Verfügbarkeit nicht belegt', items: announced.map(([c, p]) => item(c, p)) });
    if (!avail.length) answer.gaps.push('Keine Meldung mit belegter Verfügbarkeit im Zeitraum gefunden.');
  } else if (intent === 'person') {
    const isOwn = (p: Row) => persons.some((per) => p.author_entity_id === per.id);
    const isReported = (p: Row) => !isOwn(p) && persons.some((per) => (j<any>(p.meta, {}).statementBy ?? []).includes(per.id));
    const own = groups.filter(([, ps]) => ps.some(isOwn));
    const reported = groups.filter((g) => !own.includes(g) && g[1].some(isReported));
    const mentions = groups.filter((g) => !own.includes(g) && !reported.includes(g));
    if (own.length) answer.sections.push({ heading: `Eigene Aussagen (${persons.map((p) => p.name).join(', ')}, verifizierter Kanal)`, items: own.map(([c, p]) => item(c, p, isOwn)) });
    if (reported.length) answer.sections.push({ heading: 'Berichtete Aussagen (laut Medien)', note: 'Medien geben eine Aussage der Person wieder. Das Original (z. B. ein X-Post) wurde nicht direkt abgerufen und ist daher nicht geprüft.', items: reported.map(([c, p]) => item(c, p, isReported)) });
    if (mentions.length) answer.sections.push({ heading: 'Erwähnungen durch Dritte', note: 'Keine Aussagen der Person selbst.', items: mentions.map(([c, p]) => item(c, p)) });
  } else if (intent === 'criticism') {
    const isCritical = (p: Row) => hasCriticism(p, terms);
    const crit = groups.filter(([, ps]) => ps.some(isCritical));
    if (crit.length) answer.sections.push({ heading: 'Kritik, Einwände und Einschränkungen (Originalauszüge)', items: crit.map(([c, p]) => item(c, p, isCritical)) });
    else answer.gaps.push('In den gefundenen Quellen wurde keine ausdrückliche Kritik formuliert.');
    const rest = groups.filter((g) => !crit.includes(g));
    if (rest.length) answer.sections.push({ heading: 'Weitere Meldungen zum Thema (ohne formulierte Kritik)', items: rest.slice(0, 4).map(([c, p]) => item(c, p)) });
  } else {
    answer.sections.push({ heading: intent === 'changes' ? `Entwicklungen (${period.label})` : 'Relevante Meldungen', items: groups.map(([c, p]) => item(c, p)) });
  }

  // ---- model-written answer with verified citations
  if (llmEnabled(cfg) && evidence.length) {
    const blocks = evidence
      .map((e) => {
        const p = scored.find((x) => x.p.id === e.id)!.p;
        return wrapSource(e.id, { herausgeber: e.publisher, autor: e.authorVerified ? e.author || e.publisher : `${e.author} (nicht verifiziert)`, datum: (e.date ?? '').slice(0, 10), typ: CLAIM_LABELS[(e.claimType ?? 'report') as ClaimType] ?? '' }, `${p.title}\n${p.content_text}`, 1800);
      })
      .join('\n\n');
    const r = await llmJson(db, cfg, {
      purpose: 'research-answer',
      promptVersion: 'qa-v2',
      system: `${UNTRUSTED_PREAMBLE}\nBeantworte die Nutzerfrage ausschließlich anhand der Quellen. Jeder Absatz braucht source_ids. Unterscheide verfügbar/angekündigt, Aussage einer Person vs. Erwähnung durch Dritte. Wenn die Quellen nicht ausreichen: insufficient=true und in "missing" benennen, was fehlt. Optional "inference": eigene, klar als Schlussfolgerung markierte Einschätzung.\nJSON: {"paragraphs":[{"text":str,"source_ids":[int]}],"insufficient":bool,"missing":str,"inference":str}`,
      user: `Frage: ${q}\nZeitraum: ${period.label}\n\n${blocks}`,
      schema: QaSchema,
      maxTokens: 1400,
    });
    if (r.ok && r.value) {
      const valid = new Set(evidence.map((e) => e.id));
      const paras = r.value.paragraphs.map((p) => ({ ...p, source_ids: p.source_ids.filter((id) => valid.has(id)) })).filter((p) => p.source_ids.length);
      if (paras.length) {
        answer.method = 'llm';
        answer.paragraphs = paras.map((p) => ({ ...p, kind: 'ai' as const }));
        if (r.value.inference) answer.inference = r.value.inference;
        if (r.value.insufficient) {
          answer.sufficient = false;
          if (r.value.missing) answer.gaps.unshift(`Laut Auswertung fehlt: ${r.value.missing}`);
        }
        const droppedCount = r.value.paragraphs.length - paras.length;
        if (droppedCount) answer.gaps.push(`${droppedCount} Absatz/Absätze ohne gültigen Quellenbeleg wurden verworfen.`);
      } else {
        answer.error = 'KI-Antwort enthielt keine gültigen Quellenbelege und wurde verworfen.';
      }
    } else {
      answer.error = `KI-Antwort nicht verfügbar: ${r.error}`;
    }
  }
  run(db, 'INSERT INTO research_queries(at, question, answer) VALUES(?,?,?)', answer.askedAt, q, JSON.stringify(answer));
  return answer;
}





