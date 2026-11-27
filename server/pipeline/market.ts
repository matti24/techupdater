import type { Row } from '../db.ts';
import { normalizeDashes } from './text.ts';

export type MarketKind =
  | 'merger'
  | 'ipo'
  | 'earnings'
  | 'guidance'
  | 'regulation'
  | 'leadership'
  | 'funding'
  | 'rating'
  | 'investment'
  | 'product'
  | 'stock_move'
  | 'macro'
  | 'capital'
  | 'filing';

export const MARKET_LABELS: Record<MarketKind, string> = {
  merger: 'Fusion/Übernahme',
  ipo: 'Börsengang',
  earnings: 'Quartalszahlen',
  guidance: 'Prognose',
  regulation: 'Regulierung/Recht',
  leadership: 'Führungswechsel',
  funding: 'Finanzierung/Bewertung',
  rating: 'Rating/Bonität',
  investment: 'Investition',
  product: 'Produktentscheidung',
  stock_move: 'Kursbewegung',
  macro: 'Makro/Zinsen',
  capital: 'Rückkauf/Dividende',
  filing: 'Pflichtmitteilung (SEC)',
};

/** How strongly an event type usually moves markets – used as a transparent relevance factor. */
export const MARKET_WEIGHT: Record<MarketKind, number> = {
  merger: 3,
  ipo: 2.5,
  earnings: 2.2,
  guidance: 2.2,
  regulation: 1.8,
  leadership: 1.6,
  investment: 1.4,
  funding: 1.4,
  rating: 1.5,
  stock_move: 1.2,
  filing: 1.2,
  macro: 1.5,
  product: 1,
  capital: 1,
};

/** Shopping/deal content is never a market event (e.g. "Black Friday Green Deals Hub"). */
const PROMO = /\b(black friday|cyber monday|prime day|gift guide|deals? hub|best deals|green deals|% off|coupons?|promo codes?|on sale|price drops?|bargains?|giveaway|last chance)\b/i;
const STOCKS = /\b(stocks?|shares?|nasdaq|s&p|dow|wall street|futures|markets?)\b/i;
/** Corporate context that turns "merge"/"merger" into a company combination. */
const CORPORATE = /\b(deal|talks|negotiat\w*|shareholders?|board|billion|trillion|all-stock|valuation|regulators?|antitrust|approv\w*|combined company|bid|offer|tie-up|megacorporation|majority control|stake)\b|\$\d/i;
/** Product consolidation ("merges Chat and Work", "Merger of Chat and Work") is a product decision, not M&A. */
const PRODUCT_TERM = '(?:[A-Z][\\w-]*|apps?|features?|products?|services?|tools?|tabs?|accounts?|workspaces?|plans?|subscriptions?)';
const PRODUCT_MERGE = new RegExp(`\\b[Mm]erg(?:es|ed|ing|er of)\\s+(?:its\\s+|the\\s+|two\\s+)?${PRODUCT_TERM}\\s+(?:and|with|into)\\s+${PRODUCT_TERM}\\b`);
const ACQUIRE = /\b(acquires|acquired by|to acquire|agrees? to (?:buy|acquire)|buys (?:\w+ ){0,3}(?:for|in a) \$|takeover|buyout|tender offer|(?<!data |image |signal |customer |talent |user |land |skill |knowledge )acquisitions? (?:of|for|deal|talks|bid)|übernahme)/i;
/** "Personalis Acquisition" – a capitalised company name before the noun (case-sensitive on purpose). */
const NAMED_ACQUISITION = /\b(?!(?:Data|Image|Talent|Customer|User|Signal|Land|Skill|Knowledge|The|A|An|Its|Of|For|Robot)\b)[A-Z][\w-]+ [Aa]cquisition\b(?! (?:Corp|Corporation|Company|Co\b|Holdings|Inc|Ltd|Partners)| ?\([A-Z]{2,6}\b)/;
const MERGE = /\b(mergers?|merge[sd]?|merging|fusion|fusionieren)\b/i;

const RULES: [MarketKind, RegExp][] = [
  ['ipo', /\b(ipo|initial public offering|goes public|go public|direct listing|börsengang|spac|ipo price)\b/i],
  ['earnings', /\b(earnings|quarterly results|q[1-4] (?:results|revenue|profit|earnings|sales)|(?:fiscal|full-year) results|beats? (?:estimates|expectations)|miss(?:es)? (?:estimates|expectations)|quartalszahlen|results of operations|revenue (?:rose|fell|jumps?|grows?|climbs?|up|down)|profit (?:rose|fell|jumps?|up|down))\b/i],
  ['guidance', /\b(guidance|outlook|forecasts? (?:for|of|cut|raised)|(?:cuts?|raises?|lowers?|lifts?|slashes?|trims?|boosts?) (?:its |full-year |annual |sales |revenue )*(?:forecast|outlook|guidance|target)|prognose)\b/i],
  ['regulation', /\b(antitrust|ftc|doj|lawsuits?|sues|sued|probe|investigation|fined|fine of|subpoena|export (?:controls?|ban|curbs?|restrictions?)|regulators?|eu commission|tariffs?|kartell|pardon\w*|indict\w*|court rul\w*|ruling)\b/i],
  ['leadership', /\b(steps? down|resigns?|resignation|reinstate[sd]?|ousted|returns? as (?:ceo|chief)|back as (?:\w+ )?ceo|appoint(?:s|ed)? .{0,30}(?:ceo|cfo|chair)|names? .{0,30}(?:ceo|cfo|chair)|new ceo|interim ceo|departure of|succession)\b/i],
  ['funding', /\b(raises? \$|funding round|series [a-f]\b|valued at|valuation of|credit facilit\w*|bond (?:sale|offering)|debt (?:offering|raise)|stake in)\b/i],
  // Credit rating actions by agencies – not analyst buy/sell ratings.
  ['rating', /\b(credit (?:rating|warning|outlook|downgrade|upgrade)|rating could be (?:cut|downgraded|raised)|(?:moody'?s|fitch|s&p(?: global)?(?: ratings)?)\b.{0,40}\b(?:downgrade\w*|upgrade\w*|rating|outlook|credit))\b/i],
  ['investment', /\b(invest(?:s|ing|ment)? (?:of )?\$?\d|capex|capital expenditure|(?:to build|builds?) .{0,30}(?:plant|fab|factory|data cent(?:er|re))|data cent(?:er|re)s? (?:deal|investment|project|plan)|\$\d+(?:\.\d+)? ?(?:billion|bn|trillion) (?:investment|plan|deal|commitment)|commits? \$)/i],
  ['stock_move', /\b(?:shares?|stocks?) (?:jump|jumps|surge|surges|soar|soars|sink|sinks|slide|slides|fall|falls|fell|drop|drops|dropped|plunge|plunges|rally|rallies|tumble|tumbles|slump|slumps|slumped|pop|pops|climb|climbs|rise|rises|rose|sank)\b|\b(?:slides?|falls?|fell|drops?|sinks?|sank|jumps?|surges?|soars?|rises?|rose|gains?|tumbles?|plunges?|climbs?|rall(?:y|ies)|dips?|sheds?|loses?|slumps?)\s+(?:as much as |more than |nearly |about )?\d+(?:\.\d+)?\s?%|sell-?off|all-time high|record high|(?:market (?:cap|value)) (?:of|hits|tops|passes)|after-hours|premarket|aktie (?:steigt|fällt|bricht)/i],
  ['macro', /\b(federal reserve|interest rates?|rate cuts?|rate hikes?|inflation|cpi|jobs report|treasury yields?|recession|leitzins)\b/i],
  ['capital', /\b(buybacks?|share repurchase|dividends?)\b/i],
];

const PRODUCT = /\b(launch(?:es|ed)?|unveil(?:s|ed)?|introduc(?:es|ed)|rolls? out|discontinu\w*|shuts? down|kills? off|raises prices|price (?:hike|increase|cut))\b/i;

/**
 * Market event kinds from a headline. Only the headline is used: article bodies mention tariffs, deals etc.
 * in passing and produced false categories (e.g. a Black Friday deals page as "Regulierung").
 */
export function marketKinds(title: string, opts: { orgsInTitle?: number } = {}): MarketKind[] {
  const t = normalizeDashes(title);
  if (PROMO.test(t)) {
    if (!STOCKS.test(t)) return [];
    // e.g. "K-beauty stocks rally ahead of Black Friday" – keep the market movement only.
    return RULES.filter(([k, re]) => (k === 'stock_move' || k === 'macro') && re.test(t)).map(([k]) => k);
  }
  const out: MarketKind[] = [];
  const productMerge = PRODUCT_MERGE.test(t) && !CORPORATE.test(t) && (opts.orgsInTitle ?? 0) < 2;
  if (!productMerge && (ACQUIRE.test(t) || NAMED_ACQUISITION.test(t) || (MERGE.test(t) && (CORPORATE.test(t) || (opts.orgsInTitle ?? 0) >= 2)))) out.push('merger');
  for (const [k, re] of RULES) if (re.test(t)) out.push(k);
  if (/\bFed\b/.test(t) && !out.includes('macro')) out.push('macro');
  if (productMerge || (!out.length && (opts.orgsInTitle ?? 0) >= 1 && PRODUCT.test(t))) out.push('product');
  return [...new Set(out)];
}

/** Opinion, forecasts and buy/sell advice: useful context, but never an event of its own. */
const COMMENTARY = /\?\s*$|^(prediction|opinion|analysis|column|commentary|exclusive interview|why|how|what|thinking of|here'?s)\b|\b(should you buy|is it time to buy|(?:buy|sell) (?:this|these|the) stock|stocks? to buy|a (?:smart|great|good) buy|here'?s (?:why|what|how|my)|what investors need to know|could be worth|will be worth|history says|my .{0,20}prediction|i (?:hate|love|bought|sold)|(?:\d+|three|two|five) (?:reasons|stocks|things)|smartest|millionaire|retire|best .{0,20}stocks?|worst .{0,20}stocks?|vs\.? .{0,20}which|investors should|is .{0,30}a buy|buy (?:the )?dip|explained|what (?:it|this) means|undervalued|overvalued|price target|could (?:soar|double|triple|reach|hit|climb|surge|skyrocket|crash|plunge))\b/i;
export const isCommentary = (title: string) => COMMENTARY.test(normalizeDashes(title));

export function cashtags(text: string): string[] {
  return [...new Set([...text.matchAll(/\$([A-Z]{1,5})\b/g)].map((m) => m[1]))];
}

/** 8-K item numbers → German meaning and market kind. */
export const SEC_ITEMS: Record<string, { label: string; kind: MarketKind }> = {
  '1.01': { label: 'Abschluss einer wesentlichen Vereinbarung', kind: 'merger' },
  '1.02': { label: 'Beendigung einer wesentlichen Vereinbarung', kind: 'merger' },
  '1.03': { label: 'Insolvenz', kind: 'regulation' },
  '2.01': { label: 'Abschluss einer Übernahme/Veräußerung', kind: 'merger' },
  '2.02': { label: 'Geschäftsergebnisse', kind: 'earnings' },
  '2.03': { label: 'Neue Finanzverbindlichkeit', kind: 'funding' },
  '2.05': { label: 'Restrukturierung/Stellenabbau', kind: 'guidance' },
  '2.06': { label: 'Wesentliche Wertminderung', kind: 'earnings' },
  '3.01': { label: 'Börsennotierung/Delisting', kind: 'ipo' },
  '3.02': { label: 'Nicht registrierte Aktienverkäufe', kind: 'funding' },
  '4.01': { label: 'Wechsel des Wirtschaftsprüfers', kind: 'regulation' },
  '5.01': { label: 'Kontrollwechsel', kind: 'merger' },
  '5.02': { label: 'Wechsel in Vorstand/Aufsichtsrat', kind: 'leadership' },
  '5.03': { label: 'Satzungsänderung', kind: 'regulation' },
  '5.07': { label: 'Abstimmungsergebnisse der Aktionäre', kind: 'filing' },
  '7.01': { label: 'Regulation-FD-Mitteilung', kind: 'filing' },
  '8.01': { label: 'Sonstige wesentliche Ereignisse', kind: 'filing' },
  '9.01': { label: 'Anlagen/Finanzangaben', kind: 'filing' },
};

// ---------------------------------------------------------------- statements (who said what)

const VERB_LIST =
  'says|said|tells|told|tweets|tweeted|posts|posted|writes|wrote|warns|warned|confirms|confirmed|denies|denied|pledges|pledge|pledged|announces|announced|claims|claimed|predicts|predicted|argues|argued|calls for|slams|vows|vowed|reveals|revealed|admits|admitted|insists|insisted|apologizes|apologised|apologized|defends|defended|promises|promised|threatens|threatened|criticizes|criticises|praises|praised|sagt|erklärt|warnt|bestätigt|dementiert';
const VERB_RE = new RegExp(`\\b(${VERB_LIST})\\b`, 'i');
/** Words that may precede a speaker's name ("Nvidia CEO Jensen Huang", "President Trump"). */
const ROLE_WORDS = /^(ceo|cfo|cto|chief|executive|founder|co-founder|cofounder|chair|chairman|chairwoman|president|vice|former|billionaire|boss|head|director|secretary|senator|sen\.|rep\.|governor|fed|minister|chancellor|analyst|investor|the|of|and|&|its|his|her|nvidia|tesla|spacex|openai|apple|microsoft|google|alphabet|amazon|meta|amd|intel|us|u\.s\.|white|house)$/i;
const SKIP_SUBJECT = /^(reportedly|also|now|just|again|publicly|privately|quietly|repeatedly|finally|officially)$/i;
/** Capitalised headline words that never belong to a person's name ("Here's What History Says …"). */
const NOT_NAME = /^(here['’]?s|what|why|how|who|when|where|which|this|that|these|those|history|everyone|everybody|nobody|someone|wall|street|market|markets|stock|stocks|shares|ai|tech|report|reports|data|study|new|top|big|key|why['’]s)$/i;
/** Verbs that introduce what was said; for other verbs (apologizes, defends, slams …) the verb is part of the content. */
const CONTENT_VERB = /^(says|said|tells|told|tweets|tweeted|posts|posted|writes|wrote|warns|warned|claims|claimed|predicts|predicted|argues|argued|insists|insisted|reveals|revealed|admits|admitted|sagt|erklärt|warnt)$/i;
const INSTITUTIONS = /^(white house|wall street|supreme court|the report|report|reports|analysts?|investors?|sources|officials|lawmakers|senators|democrats|republicans|regulators|critics|experts|study|survey|data|filing|lawsuit|court|judge)$/i;
const OUTLETS = /\b(reuters|bloomberg|cnbc|wsj|wall street journal|financial times|ft|new york times|nyt|ny post|new york post|the information|axios|semafor|business insider|forbes|the verge|techcrunch|fox news|cnn|associated press|ap)\b/i;

export interface Speaker {
  entityId: string | null;
  name: string;
}

export interface StatementInfo {
  speakers: Speaker[];
  about: string[];
  viaX: boolean;
  verb: string;
  /** What was said, condensed from the headline (media wording, not a verified quote). */
  claim: string;
  /** Occasion if the report names it (earnings call, interview, memo, …). */
  occasion: string | null;
  /** Normalised quoted phrase, used to recognise reports of the same remark. */
  quoteKey: string | null;
}

/** Quoted phrases in a headline („…“, "…", ‘…’) with at least three words, normalised. */
export function quotedPhrases(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/["“„«‘']([^"“”„»«‘’']{12,160})["”“»’']/g)) {
    const norm = m[1].toLowerCase().replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ').trim();
    if (norm.split(' ').length >= 3) out.push(norm);
  }
  return out;
}

export function phraseSimilar(a: string, b: string): boolean {
  const ta = new Set(a.split(' '));
  const tb = new Set(b.split(' '));
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  return inter / Math.max(1, Math.min(ta.size, tb.size)) >= 0.75;
}

const OCCASIONS: [RegExp, string][] = [
  [/\b(earnings call|conference call|investor call|analyst call|q[1-4] call)\b/i, 'Earnings Call'],
  [/\b(town ?hall|all-hands|staff meeting|internal meeting)\b/i, 'interne Mitarbeiterversammlung'],
  [/\b(memo|internal email|letter to (?:staff|employees))\b/i, 'internes Memo'],
  [/\bshareholder letter|letter to shareholders\b/i, 'Aktionärsbrief'],
  [/\b(annual meeting|shareholder meeting|agm)\b/i, 'Hauptversammlung'],
  [/\b(podcast)\b/i, 'Podcast'],
  [/\binterview\b/i, 'Interview'],
  [/\b(keynote|conference|summit|forum|davos|ces|gtc|build|i\/o|wwdc|re:invent)\b/i, 'Konferenz/Keynote'],
  [/\b(testimony|hearing|senate|congress)\b/i, 'Anhörung'],
  [/\b(on X|X post|tweet|posted|truth social)\b/i, 'Social-Media-Post'],
  [/\b(press conference|briefing|oval office|reporters)\b/i, 'Pressegespräch'],
];

export function statementOccasion(text: string): string | null {
  for (const [re, label] of OCCASIONS) if (re.test(text)) return label;
  return null;
}

/** Condensed content of a reported statement: the part after "X says", or the quote/clause before ", says X". */
export function statementClaim(text: string, verbIndex: number, verb: string, inverted: boolean): string {
  let s = inverted ? text.slice(0, verbIndex).replace(/[,–—:-]\s*$/, '') : CONTENT_VERB.test(verb) ? text.slice(verbIndex + verb.length) : text.slice(verbIndex);
  if (!inverted) {
    const before = text.slice(0, verbIndex);
    // "“Six months behind …”: Nadella admits …" – the quote before the speaker is the content.
    const leadQuote = before.match(/^["“„‘']([^"”“’']{8,})["”’']/);
    if (leadQuote) s = leadQuote[1];
  }
  s = s
    .trim()
    .replace(/^(?:that|,|:)\s*/i, '');
  if (/^(tells|told)$/i.test(verb)) s = s.replace(/^(?:\S+\s+){1,3}?(?=(?:that|he|she|it|they|we|i|the)\s)/i, '').replace(/^that\s+/i, '');
  s = s
    .split(/(?<=[.!?”"])\s+(?=[A-Z])|\s+[–—|]\s+|\.\s+That['’]s\b/)[0]
    .replace(/^["“„‘']+|["”’'.]+$/g, '')
    .replace(/^‘|’$/g, '')
    .trim();
  // Unbalanced quote marks left over from cutting the headline.
  // Apostrophes inside words ("doesn’t") are not quote marks.
  const closing = (s.match(/(?<!\p{L})’|’(?!\p{L})/gu) ?? []).length;
  if ((s.match(/‘/g) ?? []).length !== closing) s = s.replace(/‘|(?<!\p{L})’|’(?!\p{L})/gu, '');
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
}

/** Roundup/briefing headlines that bundle several topics ("Key facts: A; B; C"). */
export function roundupSegments(title: string): string[] | null {
  const t = normalizeDashes(title);
  const prefixed = /^(key facts|morning brief(?:ing)?|evening brief(?:ing)?|what we'?re watching|stocks to watch|market (?:wrap|recap)|daily (?:brief|recap)|week in review|news (?:roundup|digest)|tech news|top stories)\b\s*[:|–-]\s*/i.test(t);
  const body = t.replace(/^[^:]{0,40}:\s*/, prefixed ? '' : '$&');
  const parts = body.split(/\s*[;|]\s*/).map((s) => s.trim()).filter((s) => s.length > 6);
  return prefixed || parts.length >= 3 ? (parts.length ? parts : [body]) : null;
}

function esc(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchPerson(chunk: string, persons: Row[]): Row | undefined {
  const c = chunk.trim().replace(/['’]s$/, '');
  for (const p of persons) {
    const aliases: string[] = Array.isArray(p.aliases) ? p.aliases : JSON.parse(p.aliases || '[]');
    const last = String(p.name).split(' ').slice(-1)[0];
    const names = [p.name, ...aliases, ...(last.length >= 4 ? [last] : [])];
    if (names.some((n) => new RegExp(`(?:^|\\s)${esc(n)}$`, 'i').test(c))) return p;
  }
  return undefined;
}

function speakersFromSubject(subject: string, persons: Row[], orgs: Row[]): Speaker[] {
  const out: Speaker[] = [];
  for (const raw of subject.split(/\s*(?:,|\band\b|&)\s*/i)) {
    const chunk = raw.trim();
    if (!chunk) continue;
    const words = chunk.split(/\s+/);
    // The subject must be a name phrase: only capitalised words or role words – no clause ("I hate that …").
    if (words.some((w) => !/^[A-Z0-9“"‘'(]/.test(w) && !ROLE_WORDS.test(w))) return [];
    const person = matchPerson(chunk, persons);
    if (person) {
      out.push({ entityId: person.id, name: person.name });
      continue;
    }
    if (orgs.some((o) => new RegExp(`(?:^|\\s)${esc(o.name)}$`, 'i').test(chunk))) continue;
    const nameWords = words.filter((w) => /^[A-Z][\w.'’-]+$/.test(w) && !ROLE_WORDS.test(w));
    const name = nameWords.slice(-3).join(' ');
    if (nameWords.length >= 2 && !nameWords.some((w) => NOT_NAME.test(w)) && !INSTITUTIONS.test(name) && !OUTLETS.test(name)) out.push({ entityId: null, name });
  }
  return out;
}

/**
 * Who actually said something. The speaker is the grammatical subject before the verb ("Trump says … Huang" → Trump)
 * or the name after an attribution ("…, said Jensen Huang"). People who are only talked about end up in `about`.
 * The result describes a *reported* statement unless the post comes from the person's own verified channel.
 */
export function reportedStatement(title: string, lead: string, persons: Row[], orgs: Row[] = []): StatementInfo | null {
  for (const text of [normalizeDashes(title), normalizeDashes(lead.split(/(?<=[.!?])\s/)[0] ?? '')]) {
    if (!text) continue;
    let speakers: Speaker[] = [];
    let verb = '';
    let verbIndex = 0;
    let inverted = false;
    // Inverted attribution: "…, said Nvidia CEO Jensen Huang"
    const inv = text.match(/[,"”’:]\s*(?:said|says|according to)\s+((?:[A-Z][\w.'’-]+\s+){0,4}[A-Z][\w.'’-]+)/);
    if (inv) {
      const p = matchPerson(inv[1], persons) ?? persons.find((x) => inv[1].includes(x.name));
      if (p) speakers = [{ entityId: p.id, name: p.name }];
      verb = 'said';
      verbIndex = inv.index ?? 0;
      inverted = true;
    }
    if (!speakers.length) {
      const m = text.match(VERB_RE);
      if (m && m.index !== undefined) {
        // Subject = text before the verb, after an optional "Report:" prefix or a preceding sentence ("…? Gary Black says").
        const before = text
          .slice(0, m.index)
          .replace(/^.*[:?!.—–|]\s+/, '')
          .trim();
        const words = before.split(/\s+/).filter((w) => !SKIP_SUBJECT.test(w));
        if (words.length && words.length <= 7) speakers = speakersFromSubject(words.join(' '), persons, orgs);
        verb = m[1];
        verbIndex = m.index;
      }
    }
    if (speakers.length) {
      const speakerIds = new Set(speakers.map((s) => s.entityId));
      const about = persons.filter((p) => !speakerIds.has(p.id) && new RegExp(`\\b(?:${esc(p.name)}|${esc(String(p.name).split(' ').slice(-1)[0])})\\b(?!\\s+Accounts?\\b)`).test(title)).map((p) => p.id);
      const quotes = quotedPhrases(text);
      return {
        speakers,
        about,
        viaX: /\b(on X|in an? (?:X )?post|posted on|tweet(?:ed|s)?|X post|wrote on X|said on X|auf X)\b/i.test(`${title} ${lead.slice(0, 400)}`),
        verb,
        claim: statementClaim(text, verbIndex, verb, inverted),
        occasion: statementOccasion(`${title} ${lead.slice(0, 400)}`),
        quoteKey: quotes[0] ?? null,
      };
    }
  }
  return null;
}

// ---------------------------------------------------------------- origins of media reports

const ORIGIN_NAMES: [RegExp, string][] = [
  [/\b(?:the )?financial times\b|\bFT\b/, 'Financial Times'],
  [/\bbloomberg\b/i, 'Bloomberg'],
  [/\breuters\b/i, 'Reuters'],
  [/\b(?:the )?wall street journal\b|\bWSJ\b/, 'Wall Street Journal'],
  [/\b(?:ny|new york) post\b/i, 'New York Post'],
  [/\bthe information\b/i, 'The Information'],
  [/\bcnbc\b/i, 'CNBC'],
  [/\b(?:the )?new york times\b|\bNYT\b/, 'New York Times'],
  [/\baxios\b/i, 'Axios'],
  [/\bsemafor\b/i, 'Semafor'],
];

/**
 * The original source a report relies on ("according to the Financial Times", "…: NY Post", "reportedly").
 * Returns null if the article presents its own reporting.
 */
export function reportOrigin(title: string, body: string): string | null {
  const text = `${title}\n${body.slice(0, 1500)}`;
  const cue = text.match(/according to (?:a (?:report|story) (?:by|from|in) )?(?:the )?([A-Z][\w&.'’ -]{1,40})|([A-Z][\w&.'’ ]{1,30}) (?:first )?report(?:ed|s)\b|:\s*([A-Z][\w&. ]{1,20})$/m);
  const named = cue ? (cue[1] ?? cue[2] ?? cue[3] ?? '') : '';
  for (const [re, name] of ORIGIN_NAMES) if (named && re.test(named)) return name;
  if (/\breportedly\b|\b(?:report|reports):|:\s*reports?\s*$|\bsources (?:say|said|familiar)|\bpeople familiar\b|\baccording to (?:a )?reports?\b/i.test(text)) return 'unbenannter Ursprungsbericht';
  return null;
}

const SPECULATIVE = /\b(talks?|negotiat\w*|reportedly|could|may|might|considering|consider|plans? to|weighs?|exploring|explores|nears?|race to|potential|possible|rumou?r\w*|in discussions|eyes|mulls?)\b/i;
export const isSpeculative = (title: string) => SPECULATIVE.test(title);

export interface EvidenceSummary {
  level: 'filing' | 'official' | 'original_statement' | 'research' | 'multi_media' | 'single_media' | 'reported_statement' | 'community' | 'none';
  label: string;
  detail: string;
  speculative: boolean;
  origins: string[];
  articles: number;
  outlets: number;
  commentary: number;
  primary: { postId: number; label: string; url: string }[];
}

interface EvidenceInput {
  id: number;
  title: string;
  url: string;
  kind: string;
  role: string;
  publisher: string;
  origin: string | null;
  commentary: boolean;
  copy: boolean;
  filing: boolean;
  ownStatement: boolean;
  reportedStatement: boolean;
  /** Best direct document of a filing (press release exhibit or 8-K body). */
  filingLabel?: string;
}

/** Evidence wording that names the backed fact, e.g. "Mehrere Medien berichten über Gespräche" instead of "bestätigt". */
export function summarizeEvidence(items: EvidenceInput[], topicHint: { kinds: string[] }): EvidenceSummary {
  const filings = items.filter((i) => i.filing);
  const official = items.filter((i) => !i.filing && (i.role === 'primary' || (i.ownStatement && i.role !== 'media')));
  const research = items.filter((i) => i.role === 'research');
  const reports = items.filter((i) => !i.filing && !i.commentary && !i.copy && (i.role === 'media' || i.role === 'analysis' || i.role === 'person') && !official.includes(i));
  const commentary = items.filter((i) => i.commentary).length;
  const community = items.filter((i) => i.role === 'community');
  const origins = new Map<string, Set<string>>();
  for (const r of reports) {
    const o = r.origin ?? r.publisher;
    if (!origins.has(o)) origins.set(o, new Set());
    origins.get(o)!.add(r.publisher);
  }
  const outlets = new Set(items.filter((i) => !i.filing && i.role !== 'community').map((i) => i.publisher)).size;
  const speculative = reports.length > 0 && reports.filter((r) => SPECULATIVE.test(r.title)).length >= Math.ceil(reports.length / 2);
  const about = topicHint.kinds.includes('merger') || topicHint.kinds.includes('ipo') ? 'Gespräche/Pläne' : 'Pläne bzw. Möglichkeiten';
  const originList = [...origins.keys()];
  const primary = [
    ...filings.map((f) => ({ postId: f.id, label: f.filingLabel ?? 'SEC-Einreichung (Index)', url: f.url })),
    ...official.map((o) => ({ postId: o.id, label: o.ownStatement ? `Originalaussage (${o.publisher})` : `Offizielle Mitteilung (${o.publisher})`, url: o.url })),
    ...research.map((r) => ({ postId: r.id, label: 'Preprint', url: r.url })),
  ].slice(0, 6);
  const mediaDetail = reports.length
    ? `${items.filter((i) => !i.filing && i.role !== 'community').length} Artikel von ${outlets} Medien; unabhängige Ursprünge: ${originList.length} (${originList.slice(0, 4).join(', ')}${originList.length > 4 ? ' …' : ''})${commentary ? ` · ${commentary} Kommentar/Einordnung` : ''}`
    : '';
  const base = { speculative, origins: originList, articles: items.length, outlets, commentary, primary };
  if (filings.length)
    return { ...base, level: 'filing', label: 'Durch SEC-Pflichtmitteilung belegt', detail: `Einreichung bei der SEC liegt vor.${mediaDetail ? ` Dazu: ${mediaDetail}.` : ''}` };
  if (official.length && official.every((o) => o.ownStatement))
    return { ...base, level: 'original_statement', label: 'Aussage im Original belegt', detail: `Aus dem eigenen Kanal abgerufen.${mediaDetail ? ` Dazu: ${mediaDetail}.` : ''}` };
  if (official.length)
    return { ...base, level: 'official', label: 'Offizielle Mitteilung', detail: `Quelle: ${[...new Set(official.map((o) => o.publisher))].join(', ')}.${mediaDetail ? ` Dazu: ${mediaDetail}.` : ''}` };
  if (research.length) return { ...base, level: 'research', label: 'Preprint (nicht begutachtet)', detail: mediaDetail || 'Forschungsarbeit auf arXiv.' };
  const onlyReportedStatement = reports.length > 0 && reports.every((r) => r.reportedStatement);
  if (onlyReportedStatement)
    return { ...base, level: 'reported_statement', label: 'Aussage laut Medienbericht · Original nicht geprüft', detail: mediaDetail };
  if (originList.length >= 2)
    return speculative
      ? { ...base, level: 'multi_media', label: `Mehrere Medien berichten über ${about} – keine offizielle Bestätigung`, detail: mediaDetail }
      : { ...base, level: 'multi_media', label: `Von ${originList.length} unabhängigen Medien berichtet`, detail: mediaDetail };
  if (originList.length === 1)
    return speculative
      ? { ...base, level: 'single_media', label: `Ein Medienbericht über ${about} – unbestätigt`, detail: mediaDetail }
      : { ...base, level: 'single_media', label: reports.length > 1 ? `${reports.length} Medien, ein gemeinsamer Ursprung (${originList[0]})` : 'Einzelner Medienbericht', detail: mediaDetail };
  if (community.length) return { ...base, level: 'community', label: 'Nur Community-Hinweis', detail: 'Originalquelle prüfen.' };
  if (commentary) return { ...base, level: 'none', label: 'Nur Kommentare/Einschätzungen', detail: `${commentary} Kommentar/Einordnung, kein Sachbericht.` };
  return { ...base, level: 'none', label: 'Keine Belege im Datenbestand', detail: '' };
}

// ---------------------------------------------------------------- why it matters (rule-based)

const WHY: Partial<Record<MarketKind, (who: string) => string>> = {
  merger: (w) => `Fusion/Übernahme kann Bewertung, Aktionärsstruktur und Kontrolle${w ? ` bei ${w}` : ''} verändern.`,
  ipo: (w) => `Börsengang/Notierung: neue handelbare Aktie bzw. Kursreferenz${w ? ` (${w})` : ''}.`,
  earnings: (w) => `Quartalszahlen sind Grundlage für Kursreaktion und Analystenschätzungen${w ? ` zu ${w}` : ''}.`,
  guidance: (w) => `Geänderte Prognose verschiebt Erwartungen an Umsatz/Gewinn${w ? ` von ${w}` : ''}.`,
  regulation: (w) => `Regulierung/Recht: mögliches Risiko oder Auflage${w ? ` für ${w}` : ''}.`,
  leadership: (w) => `Führungswechsel kann Strategie und Governance${w ? ` bei ${w}` : ''} betreffen.`,
  funding: (w) => `Finanzierung, Bewertung oder Kreditwürdigkeit${w ? ` von ${w}` : ''} betroffen.`,
  investment: (w) => `Große Investitionsentscheidung${w ? ` von ${w}` : ''} – wirkt auf Kosten und Wachstumserwartung.`,
  product: (w) => `Produktentscheidung${w ? ` von ${w}` : ''} – relevant für Kunden und Wettbewerb, Börsenbezug indirekt.`,
  stock_move: (w) => `Berichtete Kursbewegung${w ? ` bei ${w}` : ''}.`,
  macro: () => 'Makroökonomischer Faktor – wirkt auf den Gesamtmarkt inkl. Tech-Werte.',
  capital: (w) => `Kapitalrückfluss an Aktionäre${w ? ` von ${w}` : ''}.`,
  filing: (w) => `Pflichtmitteilung bei der SEC${w ? ` von ${w}` : ''}.`,
};

export function whyRelevant(kinds: string[], companies: { name: string; ticker: string | null; watched?: boolean }[]): string {
  const k = (kinds.find((x) => x !== 'filing' && x !== 'stock_move') ?? kinds[0]) as MarketKind | undefined;
  if (!k) return '';
  const listed = companies.filter((c) => c.ticker);
  const who = (listed.length ? listed : companies).slice(0, 3).map((c) => (c.ticker ? `${c.name} (${c.ticker})` : c.name)).join(', ');
  const watched = companies.filter((c) => c.watched).map((c) => c.name);
  return `${WHY[k]?.(who) ?? ''}${watched.length ? ` Beobachtet: ${watched.slice(0, 3).join(', ')}.` : ''}`.trim();
}




