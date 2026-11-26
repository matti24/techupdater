import type { Row } from '../db.ts';

export type ClaimType = 'release' | 'announcement' | 'research' | 'benchmark' | 'opinion' | 'unconfirmed' | 'report';

export const CLAIM_LABELS: Record<ClaimType, string> = {
  release: 'Verfügbarer Release',
  announcement: 'Ankündigung',
  research: 'Forschungsergebnis',
  benchmark: 'Benchmark',
  opinion: 'Meinung',
  unconfirmed: 'Unbestätigte Behauptung',
  report: 'Bericht',
};

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const reCache = new Map<string, RegExp>();
export function termRegex(term: string): RegExp {
  let re = reCache.get(term);
  if (!re) {
    // Short all-caps acronyms (GPU, MCP, API) must match case-sensitively to avoid false hits.
    const caseSensitive = term.length <= 4 && term === term.toUpperCase() && /[A-Z]/.test(term);
    re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(term)}(?![\\p{L}\\p{N}])`, caseSensitive ? 'u' : 'iu');
    reCache.set(term, re);
  }
  return re;
}

export interface TopicMatch {
  topicId: string;
  terms: string[];
  score: number;
  viaSource: boolean;
}

export function matchTopics(title: string, body: string, topics: Row[], sourceHints: string[]): TopicMatch[] {
  const out: TopicMatch[] = [];
  const lead = body.slice(0, 2500);
  for (const t of topics) {
    const kws: string[] = Array.isArray(t.keywords) ? t.keywords : JSON.parse(t.keywords || '[]');
    const terms: string[] = [];
    let score = 0;
    for (const k of kws) {
      const re = termRegex(k);
      if (re.test(title)) {
        score += 2;
        terms.push(k);
      } else if (re.test(lead)) {
        score += 1;
        terms.push(k);
      }
    }
    const viaSource = sourceHints.includes(t.id);
    if (score >= 2 || (viaSource && score >= 1)) out.push({ topicId: t.id, terms: terms.slice(0, 6), score: score + (viaSource ? 1 : 0), viaSource });
    else if (viaSource) out.push({ topicId: t.id, terms: [], score: 0.5, viaSource });
  }
  return out.sort((a, b) => b.score - a.score);
}

const nameReCache = new Map<string, RegExp>();
/** Entity names: single capitalised words ("Apple", "Meta", "Oracle") match case-sensitively to avoid common nouns. */
function nameRegex(n: string): RegExp {
  let re = nameReCache.get(n);
  if (!re) {
    const proper = /^[A-Z][a-z]+$/.test(n);
    re = proper ? new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(n)}(?![\\p{L}\\p{N}])`, 'u') : termRegex(n);
    nameReCache.set(n, re);
  }
  return re;
}

export function matchEntities(text: string, entities: Row[]): string[] {
  const hits: string[] = [];
  for (const e of entities) {
    const names: string[] = [e.name, ...(Array.isArray(e.aliases) ? e.aliases : JSON.parse(e.aliases || '[]'))];
    if (names.some((n) => n.length >= 3 && nameRegex(n).test(text))) hits.push(e.id);
  }
  return hits;
}

interface ClaimInput {
  kind: string;
  title: string;
  text: string;
  role: string;
  meta: Record<string, any>;
}

const RX = {
  unconfirmed: /\b(reportedly|rumou?rs?|rumou?red|leak(ed|s)?|sources (say|said|familiar)|according to (people|sources|a report)|allegedly|is said to|unconfirmed|unannounced|spotted|hints? at|could (soon )?launch|in talks)\b/i,
  benchmark: /\b(benchmarks?|SWE-bench|Terminal-Bench|leaderboard|MMLU|GPQA|ARC-AGI|HumanEval|LiveCodeBench|MLPerf|evals?|outperforms?|state[- ]of[- ]the[- ]art|SOTA|tops? the)\b/i,
  announce: /\b(announc\w*|introduc\w*|unveil\w*|coming soon|waitlist|plans? to|will (launch|release|ship|be available|arrive)|roadmap|preview|beta|early access|partners? with|partnership)\b/i,
  research: /\b(paper|we propose|we present|study|preprint|research|findings|dataset|experiments?)\b/i,
  opinion: /\b(I think|I believe|my take|in my (view|opinion)|thoughts on|why I|opinion|essay|reflections?|lessons|we should|should we|hot take|the case (for|against))\b/i,
  askTell: /^(ask|tell) hn\b/i,
};

export function classifyClaim(i: ClaimInput): { type: ClaimType; reason: string } {
  const lead = `${i.title}\n${i.text.slice(0, 700)}`;
  const hit = (re: RegExp, s: string) => s.match(re)?.[0];
  if (i.kind === 'release') {
    return i.meta?.prerelease
      ? { type: 'announcement', reason: 'GitHub-Vorabversion (Pre-Release)' }
      : { type: 'release', reason: `GitHub-Release ${i.meta?.tag ?? ''} veröffentlicht`.trim() };
  }
  if (i.kind === 'hn_comment') return { type: 'opinion', reason: 'Kommentar in einer Hacker-News-Diskussion' };
  let m = hit(RX.unconfirmed, lead);
  if (m && i.role !== 'primary') return { type: 'unconfirmed', reason: `Formulierung „${m}“ – Quelle beruft sich nicht auf eine offizielle Bestätigung` };
  if (i.kind === 'paper') {
    m = hit(RX.benchmark, i.title);
    return m ? { type: 'benchmark', reason: `Preprint mit Benchmark-Fokus („${m}“ im Titel)` } : { type: 'research', reason: 'arXiv-Preprint (nicht begutachtet)' };
  }
  if (i.kind === 'hn_story' && RX.askTell.test(i.title)) return { type: 'opinion', reason: 'Ask/Tell HN – Diskussionsbeitrag der Community' };
  m = hit(RX.benchmark, i.title);
  if (m) return { type: 'benchmark', reason: `Benchmark-Bezug im Titel („${m}“)` };
  const availS = availabilitySentence(lead);
  if (availS) return { type: 'release', reason: `Verfügbarkeit genannt („${availS.match(AVAILABLE_SENT)?.[0] ?? 'available'}“)` };
  // Third parties "introduce" guests or topics; only vendors announce products in running text.
  m = hit(RX.announce, i.role === 'primary' ? lead : i.title);
  if (m) return { type: 'announcement', reason: `Ankündigungs-Formulierung („${m}“), Verfügbarkeit nicht ausdrücklich genannt` };
  m = hit(RX.opinion, lead);
  if (m || i.role === 'person' || i.role === 'analysis') return { type: 'opinion', reason: m ? `Meinungsäußerung („${m}“)` : 'Persönlicher Blog/Analyse – Einschätzung des Autors' };
  m = hit(RX.research, lead);
  if (m && (i.role === 'primary' || i.role === 'research')) return { type: 'research', reason: `Forschungsbezug („${m}“)` };
  if (i.role === 'primary') return { type: 'announcement', reason: 'Offizielle Mitteilung des Herausgebers' };
  return { type: 'report', reason: i.kind === 'hn_story' ? 'Von der Community geteilter Link' : 'Bericht einer Sekundärquelle' };
}

/**
 * Author attribution: a post is only attributed to an entity if the identity is backed by the source itself
 * (official feed of the org, personal blog with verified owner, verified X account). Name matches alone are "mentions".
 */
export function attributeAuthor(source: Row, item: { kind: string; meta?: Record<string, any> }): { entityId: string | null; confidence: 'verified' | 'publisher' | 'none'; note: string } {
  if (item.kind === 'x_post' && item.meta?.entityId) return { entityId: item.meta.entityId, confidence: 'verified', note: 'X-Account per API mit Anzeigename abgeglichen' };
  if (source.kind === 'sec' && item.meta?.entityId) return { entityId: item.meta.entityId, confidence: 'publisher', note: 'SEC-Pflichtmitteilung des Unternehmens (CIK geprüft)' };
  if (source.role === 'person' && source.entity_id) return { entityId: source.entity_id, confidence: 'verified', note: 'Persönliche Website der Person' };
  if (source.role === 'analysis' && source.entity_id) return { entityId: source.entity_id, confidence: 'verified', note: 'Newsletter der Person' };
  if (source.role === 'primary' && source.entity_id) return { entityId: source.entity_id, confidence: 'publisher', note: 'Offizieller Kanal des Herausgebers' };
  return { entityId: null, confidence: 'none', note: item.kind === 'hn_story' || item.kind === 'hn_comment' ? 'HN-Nutzername – keine Identitätszuordnung' : 'Autor laut Feed, nicht verifiziert' };
}

const CORRECTION = /\b(correction|corrected|erratum|errata|we previously (said|reported|stated)|an earlier version of this|clarification|retract(ed|ion)|update:|updated:|editor'?s note|has been updated|berichtigung|korrektur)\b/i;
export const isCorrectionText = (s: string) => CORRECTION.test(s);

const AVAILABLE_SENT = /\b(now available|generally available|available (?:today|now|in|for|to|via|on)|is (?:now )?live|rolling out (?:now|today|to)|out now|you can (?:now )?(?:use|try|download|install)|pip install|npm install|brew install|ships? today)\b/i;
const NOT_YET = /\b(will be|not yet|coming soon|soon|later this|next (?:week|month|year|quarter)|planned|waitlist|expected to|would be|isn'?t available|not available|unavailable)\b/i;

/** First sentence in which a source states concrete availability (and does not hedge it). */
export function availabilitySentence(text: string): string | null {
  for (const s of String(text).split(/(?<=[.!?])\s+|\n+/)) {
    if (s.length > 12 && s.length < 400 && AVAILABLE_SENT.test(s) && !NOT_YET.test(s)) return s.trim();
  }
  return null;
}

const CAVEAT = /\b(however|but|although|caveat|limitation|limited|only (works|available|for)|not (yet|available|clear|true|the case)|doesn'?t|does not|isn'?t|misleading|overstat\w*|cherry-?pick\w*|skeptic\w*|concern\w*|problem\w*|issue[s]?|unclear|contamina\w*|regress\w*|worse|fails?|failed|broken|expensive|cost)\b/i;
export const caveatMarker = (s: string) => s.match(CAVEAT)?.[0];

/** Explicit objections only – used to flag a discussion so that ordinary "but"s do not create artificial controversy. */
const STRONG_CAVEAT = /\b(misleading|overstat\w*|overhyped|cherry-?pick\w*|skeptic\w*|i doubt|doubtful|disagree|not (?:true|the case|convinc\w*)|contamina\w*|regress\w*|doesn'?t (?:work|scale|hold up)|does not (?:work|scale|hold up)|benchmark gaming|flawed|bogus|vaporware|unverified|no evidence)\b/i;
export const strongCaveatMarker = (s: string) => s.match(STRONG_CAVEAT)?.[0];

const DENIAL = /\b(not true|(?:is|are|was|were) (?:false|fake|incorrect|inaccurate|wrong)|denied|denies|deny|debunk\w*|no plans to|not accurate|misreport\w*|inaccurate report\w*|did not happen|never said|fake quote|falsely attributed|misattributed|fabricated (?:quote|post)|dementi\w*|bestreitet|dementiert)\b/i;
export const denialMarker = (s: string) => s.match(DENIAL)?.[0];


