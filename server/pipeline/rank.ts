import type { DB, Row } from '../db.ts';
import { all, run, j } from '../db.ts';
import { assessIndependence, publisherOf, type MarketContext } from './cluster.ts';
import { CLAIM_LABELS, availabilitySentence, type ClaimType } from './classify.ts';

export interface Reason {
  factor: 'topic' | 'watchlist' | 'novelty' | 'source' | 'availability' | 'confirmation' | 'discussion' | 'recency' | 'market' | 'statement';
  label: string;
  detail: string;
  effect: 'up' | 'down' | 'neutral';
  weight: number;
}

export interface Relevance {
  tier: 'hoch' | 'mittel' | 'niedrig';
  reasons: Reason[];
  base: number;
  /** How substantial the event is (type, watchlist, evidence, statements) – independent of article volume. */
  materiality: number;
  materialReasons: string[];
}

const KIND_MATERIALITY: Record<string, number> = {
  earnings: 3,
  guidance: 3,
  merger: 2.5,
  ipo: 2,
  regulation: 2,
  leadership: 2,
  investment: 1.5,
  funding: 1.2,
  rating: 1.8,
  product: 1,
  macro: 1,
  capital: 0.8,
  stock_move: 0.8,
  filing: 0.5,
};

const TUTORIAL = /^(how (?:to|we|i)|q&a|build(?:ing)?|prepar(?:e|ing)|optimi[sz](?:e|ing)|getting started|a (?:guide|look)|guide|tutorial|deep dive|inside|behind the|lessons|best practices|tips|using|run(?:ning)?|accelerat(?:e|ing)|scaling|deploy(?:ing)?|fine-?tun(?:e|ing)|train(?:ing)?|benchmarking|case study|spotlight|meet|celebrating|recap|this week|weekly|monthly)\b|\b(how to|step-by-step|tutorial|cookbook|best practices)\b/i;
const LAUNCH = /\b(introducing|launch(?:es|ed|ing)?|now (?:available|generally available|in (?:preview|beta|ga))|generally available|release[sd]?|announc(?:es|ed|ing)|unveil(?:s|ed)?|debuts?|rolls? out|open[- ]sources?|v?\d+\.\d+(?:\.\d+)?)\b/i;

/**
 * Materiality: what makes an event worth a top spot in a two-minute briefing. Article volume only adds a small,
 * capped amount; repeats and commentary add nothing.
 */
export function computeMateriality(cluster: Row, members: Row[], watched: Map<string, Row>): { score: number; reasons: string[] } {
  const market = j<MarketContext>(cluster.market, {});
  const ev = j<any>(cluster.evidence, {});
  const reasons: string[] = [];
  if (market.headlineOnlyCommentary) return { score: 0, reasons: ['nur Kommentare/Einschätzungen'] };
  let score = 0;
  const kinds = (market.kinds ?? []).filter((k) => k !== 'filing' || (market.kinds ?? []).length === 1);
  const isMarket = kinds.length > 0;
  const title = String(cluster.title ?? '');
  // Guides, tutorials, case studies and blog features are useful reading, not developments.
  const howto = !isMarket && TUTORIAL.test(title);
  if (isMarket) {
    const k = kinds.reduce((a, b) => ((KIND_MATERIALITY[b] ?? 0) > (KIND_MATERIALITY[a] ?? 0) ? b : a));
    score += KIND_MATERIALITY[k] ?? 0;
    reasons.push(`Ereignistyp: ${market.labels?.[market.kinds!.indexOf(k)] ?? k}`);
  } else if (howto) {
    reasons.push('Anleitung/Fachbeitrag – keine neue Entwicklung');
  } else {
    // Tech news without market event: a launch (new model/product/version) counts, other blog posts barely.
    const claim = cluster.claim_type;
    if ((claim === 'release' || claim === 'announcement') && LAUNCH.test(title)) {
      score += 2;
      reasons.push(claim === 'release' ? 'Veröffentlichung/Launch' : 'Ankündigung');
    } else if (claim === 'release' || claim === 'announcement') score += 0.6;
    else if (claim === 'research') score += 0.4;
    else score += 0.3;
  }
  const titleOrgs = new Set(members.flatMap((m) => j<any>(m.meta, {}).titleOrgs ?? []));
  const watchedOrgs = [...titleOrgs].filter((o) => watched.has(o));
  const watchedSpeakers = (market.statements ?? []).filter((s) => s.entityId && watched.has(s.entityId) && !s.commentary);
  if (watchedOrgs.length && !howto) {
    score += isMarket ? 1.5 : 1;
    reasons.push(`beobachtet: ${watchedOrgs.map((o) => watched.get(o)!.name).slice(0, 3).join(', ')}`);
  } else if (!howto && j<string[]>(cluster.entity_ids, []).some((e) => watched.has(e))) score += 0.5;
  if (watchedSpeakers.length) {
    score += 1;
    reasons.push(`Aussage von ${[...new Set(watchedSpeakers.map((s) => s.name))].slice(0, 2).join(', ')}`);
  }
  if (ev.level === 'filing' || ev.level === 'official' || ev.level === 'original_statement') {
    // For tech news the source is usually the company blog anyway; it backs the fact but is not itself news.
    score += isMarket ? 1.5 : howto ? 0 : 0.5;
    if (!howto) reasons.push('Primärquelle');
  } else if (ev.level === 'multi_media') score += ev.speculative ? 0.3 : 0.8;
  score += Math.min(0.4, Math.log10(1 + (ev.outlets ?? 0)) * 0.3);
  return { score: Math.round(score * 100) / 100, reasons };
}

const DAY = 86400_000;

export function computeRelevance(cluster: Row, members: Row[], sources: Map<string, Row>, topics: Map<string, Row>, watched: Map<string, Row>): Relevance {
  const reasons: Reason[] = [];
  const active = members.filter((m) => m.status === 'active');
  const main = active.filter((m) => m.kind !== 'hn_comment');

  // 1) topic fit — show which terms matched, per topic
  const topicTerms = new Map<string, Set<string>>();
  let viaSourceOnly = true;
  for (const m of active) {
    const tm = j<Record<string, { terms: string[]; viaSource: boolean }>>(m.topic_matches, {});
    for (const [tid, info] of Object.entries(tm)) {
      if (!topics.has(tid)) continue;
      if (!topicTerms.has(tid)) topicTerms.set(tid, new Set());
      info.terms.forEach((t) => topicTerms.get(tid)!.add(t));
      if (info.terms.length) viaSourceOnly = false;
    }
  }
  if (topicTerms.size) {
    const detail = [...topicTerms]
      .map(([tid, terms]) => `${topics.get(tid)!.name}${terms.size ? `: ${[...terms].slice(0, 4).map((t) => `„${t}“`).join(', ')}` : ' (themenspezifische Quelle)'}`)
      .join(' · ');
    const w = Math.min(3, 1 + [...topicTerms.values()].reduce((a, s) => a + s.size, 0) * 0.4) * (viaSourceOnly ? 0.6 : 1);
    reasons.push({ factor: 'topic', label: 'Passt zu Ihren Themen', detail, effect: 'up', weight: w });
  } else {
    reasons.push({ factor: 'topic', label: 'Kein Bezug zu Ihren Themen', detail: 'Keiner der Themen-Suchbegriffe kommt vor.', effect: 'down', weight: -3 });
  }

  // 1b) market relevance (only when the Börse topic is active)
  const market = j<MarketContext>(cluster.market, {});
  if (topics.has('boerse') && market.kinds?.length && !market.headlineOnlyCommentary) {
    const who = (market.companies ?? []).map((c) => (c.ticker ? `${c.name} (${c.ticker})` : c.name)).slice(0, 4).join(', ');
    reasons.push({ factor: 'market', label: 'Börsenrelevant', detail: `${(market.labels ?? []).join(', ')}${who ? ` · ${who}` : ''}`, effect: 'up', weight: Math.min(3, market.significance ?? 1) });
  }
  const watchedStatements = (market.statements ?? []).filter((s) => s.entityId && watched.has(s.entityId));
  if (watchedStatements.length) {
    const s0 = watchedStatements[0];
    const origin = s0.origin === 'own' ? 'eigener, verifizierter Kanal' : s0.viaX ? 'laut Medienbericht über einen X-Post – Original nicht geprüft' : 'laut Medienbericht – Original nicht geprüft';
    reasons.push({ factor: 'statement', label: `Aussage von ${[...new Set(watchedStatements.map((s) => s.name))].join(', ')}`, detail: origin, effect: 'up', weight: s0.origin === 'own' ? 1.5 : 1 });
  }

  // 2) watchlist
  const w = j<string[]>(cluster.entity_ids, []).filter((id) => watched.has(id));
  if (w.length) reasons.push({ factor: 'watchlist', label: 'Watchlist', detail: w.map((id) => watched.get(id)!.name).join(', '), effect: 'up', weight: Math.min(2, 1 + w.length * 0.3) });

  // 3) source quality & directness
  const ind = assessIndependence(active, sources);
  const roles = new Set(main.map((m) => sources.get(m.source_id)?.role));
  if (ind.primary.length) {
    const p = ind.primary[0];
    const s = sources.get(p.source_id);
    const research = s?.role === 'research';
    reasons.push({
      factor: 'source',
      label: research ? 'Forschungs-Preprint' : 'Primärquelle',
      detail: research ? `${s?.name} – direkt von den Autor:innen, nicht begutachtet` : `${s?.name} (offizieller Kanal)`,
      effect: 'up',
      weight: research ? 1 : 2,
    });
  } else if (roles.has('media') || roles.has('analysis') || roles.has('person')) {
    reasons.push({ factor: 'source', label: 'Sekundärquelle', detail: [...new Set(main.map((m) => publisherOf(m, sources)))].slice(0, 6).join(', '), effect: 'neutral', weight: 0.8 });
  } else {
    reasons.push({ factor: 'source', label: 'Nur Community-Hinweis', detail: 'Bisher nur über Hacker News/Community bekannt – Originalquelle prüfen.', effect: 'down', weight: 0 });
  }

  // 4) concrete availability
  const claim = (cluster.claim_type ?? 'report') as ClaimType;
  const repoLinks = new Set(main.flatMap((m) => j<string[]>(m.links, []).filter((l) => /github\.com\/[^/]+\/[^/]+/.test(l))).map((l) => l.split('/').slice(0, 5).join('/')));
  if (claim === 'release') {
    const ev = main.map((m) => ({ m, s: availabilitySentence(String(m.content_text ?? '')) })).find((x) => x.s && sources.get(x.m.source_id)?.role !== 'community');
    const evText = ev ? `Laut ${sources.get(ev.m.source_id)?.name}: „${ev.s!.slice(0, 160)}“` : 'Laut Quelle veröffentlicht';
    reasons.push({ factor: 'availability', label: 'Sofort nutzbar', detail: `${evText}${repoLinks.size ? ` · Repository: ${[...repoLinks].slice(0, 2).join(', ')}` : ''}`, effect: 'up', weight: 1.5 });
  }
  else if (claim === 'announcement') reasons.push({ factor: 'availability', label: 'Angekündigt', detail: 'Verfügbarkeit in den Quellen nicht ausdrücklich belegt.', effect: 'neutral', weight: 0.4 });
  else if (claim === 'unconfirmed') reasons.push({ factor: 'availability', label: CLAIM_LABELS.unconfirmed, detail: 'Keine offizielle Bestätigung im Datenbestand – nicht automatisch falsch.', effect: 'neutral', weight: 0 });
  else if (claim === 'research' && repoLinks.size) reasons.push({ factor: 'availability', label: 'Code verfügbar', detail: [...repoLinks].slice(0, 2).join(', '), effect: 'up', weight: 0.8 });

  // 5) independent confirmation (copies of press releases and reports of the same origin do not count)
  const ev = j<any>(cluster.evidence, {});
  if (market.kinds?.length && ev.label) {
    const n = ev.origins?.length ?? 0;
    const weight = ev.level === 'filing' || ev.level === 'official' ? 1.5 : ev.speculative ? Math.min(1, n * 0.3) : Math.min(2, n * 0.6);
    reasons.push({ factor: 'confirmation', label: ev.label, detail: ev.detail || 'Keine weiteren Angaben.', effect: weight > 0.5 ? 'up' : 'neutral', weight });
  } else if (ind.independent.length) {
    reasons.push({ factor: 'confirmation', label: `${ind.independent.length} unabhängige Quelle${ind.independent.length > 1 ? 'n' : ''}`, detail: ind.independent.map((i) => i.publisher).join(', '), effect: 'up', weight: Math.min(2, ind.independent.length * 0.8) });
  } else {
    reasons.push({ factor: 'confirmation', label: 'Keine unabhängige Bestätigung', detail: 'Nur eine Quelle bzw. ein Herausgeber. Das bedeutet nicht, dass die Meldung falsch ist.', effect: 'neutral', weight: 0 });
  }
  if (ind.copies.length) reasons.push({ factor: 'confirmation', label: 'Übernommene Mitteilung', detail: `${[...new Set(ind.copies.map((c) => c.publisher))].join(', ')} übernimmt weitgehend denselben Text – zählt nicht als Bestätigung.`, effect: 'neutral', weight: 0 });

  // 6) discussion (log-scaled and capped – popularity is not relevance)
  const hn = main.filter((m) => m.kind === 'hn_story');
  const comments = hn.reduce((a, m) => a + Number(j<any>(m.meta, {}).comments ?? 0), 0);
  if (hn.length) reasons.push({ factor: 'discussion', label: 'Community-Diskussion', detail: `Hacker News: ${comments} Kommentare (Resonanz fließt nur gedämpft ein)`, effect: 'up', weight: Math.min(0.8, Math.log10(1 + comments) / 3) });

  // 7) recency – measured from the last material change, so a further article without news does not refresh it
  const ageDays = (Date.now() - Date.parse(cluster.last_material_at ?? cluster.last_updated_at)) / DAY;
  const decay = Math.exp(-Math.max(0, ageDays) / 5);
  const base = reasons.reduce((a, r) => a + r.weight, 0) * (0.4 + 0.6 * decay);
  if (ageDays > 7) reasons.push({ factor: 'recency', label: 'Älter als eine Woche', detail: 'Wird mit der Zeit niedriger priorisiert.', effect: 'down', weight: 0 });
  const mat = computeMateriality(cluster, members, watched);
  return { tier: base >= 6 ? 'hoch' : base >= 3.5 ? 'mittel' : 'niedrig', reasons, base, materiality: mat.score, materialReasons: mat.reasons };
}

export function rankClusters(db: DB, ids?: Iterable<number>) {
  const sources = new Map(all(db, 'SELECT * FROM sources').map((s) => [s.id, s]));
  const topics = new Map(all(db, 'SELECT * FROM topics WHERE enabled=1').map((t) => [t.id, t]));
  const watched = new Map(all(db, 'SELECT * FROM entities WHERE watched=1').map((e) => [e.id, e]));
  const list = ids ? [...ids] : all(db, `SELECT id FROM clusters WHERE status='active' AND last_updated_at > ?`, new Date(Date.now() - 30 * DAY).toISOString()).map((r) => r.id);
  for (const id of list) {
    const c = all(db, 'SELECT * FROM clusters WHERE id=?', id)[0];
    if (!c) continue;
    const members = all(db, 'SELECT * FROM posts WHERE cluster_id=?', id);
    const rel = computeRelevance(c, members, sources, topics, watched);
    run(db, 'UPDATE clusters SET relevance=?, score=? WHERE id=?', JSON.stringify(rel), rel.base, id);
  }
}


