import type { Row } from '../db.ts';

export type MarketKind = 'merger' | 'ipo' | 'earnings' | 'guidance' | 'regulation' | 'leadership' | 'funding' | 'stock_move' | 'macro' | 'capital' | 'filing';

export const MARKET_LABELS: Record<MarketKind, string> = {
  merger: 'Fusion/Übernahme',
  ipo: 'Börsengang',
  earnings: 'Quartalszahlen',
  guidance: 'Prognose',
  regulation: 'Regulierung/Recht',
  leadership: 'Führungswechsel',
  funding: 'Finanzierung/Bewertung',
  stock_move: 'Kursbewegung',
  macro: 'Makro/Zinsen',
  capital: 'Rückkauf/Dividende',
  filing: 'Pflichtmitteilung (SEC)',
};

/** How strongly an event type usually moves markets – used as a transparent relevance factor. */
export const MARKET_WEIGHT: Record<MarketKind, number> = {
  merger: 3,
  ipo: 2.5,
  earnings: 2,
  guidance: 2,
  regulation: 1.8,
  filing: 1.5,
  leadership: 1.5,
  funding: 1.5,
  stock_move: 1.5,
  macro: 1.5,
  capital: 1,
};

const RULES: [MarketKind, RegExp][] = [
  ['merger', /\b(mergers?|merge[sd]? (?:with|into|next|in \d|deal|talks)|(?:to|will|could|would|should|may|might|plans? to) merge|merging with|(?<!data |image |signal |customer |talent )acquisitions?|acquires|acquired by|to acquire|buyout|takeover|tender offer|übernahme|fusion|fusionieren)\b/i],
  ['ipo', /\b(ipo|initial public offering|goes public|go public|direct listing|börsengang|spac)\b/i],
  ['earnings', /\b(earnings|quarterly results|q[1-4] (?:results|revenue|profit|earnings)|beats? (?:estimates|expectations)|miss(?:es)? (?:estimates|expectations)|quartalszahlen|results of operations)\b/i],
  ['guidance', /\b(guidance|outlook|forecasts?|prognose)\b/i],
  ['regulation', /\b(antitrust|ftc|doj|lawsuits?|sues|sued|probe|investigation|fined|subpoena|export (?:controls?|ban|curbs)|regulators?|eu commission|tariffs?|kartell)\b/i],
  ['leadership', /\b(steps? down|resigns?|resignation|reinstate[sd]?|ousted|appoint(?:s|ed)? .{0,30}(?:ceo|cfo|chair)|names? .{0,30}(?:ceo|cfo|chair)|new ceo|interim ceo|departure of)\b/i],
  ['funding', /\b(raises? \$|funding round|series [a-f]\b|valued at|valuation of|investment of \$|stake in)\b/i],
  ['stock_move', /\b(shares?|stocks?) (?:jump|jumps|surge|surges|soar|soars|sink|sinks|slide|slides|fall|falls|drop|drops|plunge|plunges|rally|rallies|tumble|tumbles|slump|slumps|pop|pops|climb|climbs)|sell-?off|all-time high|record high|market (?:cap|value)|aktie (?:steigt|fällt|bricht)\b/i],
  ['macro', /\b(federal reserve|interest rates?|rate cuts?|rate hikes?|inflation|cpi|jobs report|treasury yields?|recession|leitzins)\b/i],
  ['capital', /\b(buybacks?|share repurchase|dividends?)\b/i],
];

export function marketKinds(text: string): MarketKind[] {
  const out: MarketKind[] = [];
  for (const [k, re] of RULES) if (re.test(text)) out.push(k);
  if (/\bFed\b/.test(text) && !out.includes('macro')) out.push('macro');
  return out;
}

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

const VERBS = 'says?|said|tells?|told|tweets?|tweeted|posts?|posted|writes?|wrote|warns?|warned|confirms?|confirmed|denies|denied|pledges?|pledged|announces?|announced|claims?|claimed|predicts?|predicted|argues?|argued|calls? for|slams?|vows?|reveals?|revealed|sagt|erklärt|kündigt|warnt|bestätigt|dementiert';
const VIA_X = /\b(on X|in an? (?:X )?post|posted on|tweet(?:ed|s)?|X post|wrote on X|said on X|auf X)\b/i;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export interface StatementInfo {
  entityIds: string[];
  viaX: boolean;
  verb: string;
}

/**
 * Detects that a (third-party) post reports a statement of a known person, e.g. "Musk says …" or "…, said Jensen Huang".
 * Name and verb must be adjacent, so "Analyst says Musk's Tesla …" is not attributed to Musk.
 * This is a *reported* statement – the original is not verified unless fetched from the person's own channel.
 */
export function reportedStatement(title: string, lead: string, persons: Row[]): StatementInfo | null {
  const text = `${title}. ${lead.slice(0, 600)}`;
  const ids: string[] = [];
  let verb = '';
  for (const p of persons) {
    const aliases: string[] = Array.isArray(p.aliases) ? p.aliases : JSON.parse(p.aliases || '[]');
    const last = String(p.name).split(' ').slice(-1)[0];
    const names = [p.name, ...aliases, ...(last.length >= 4 ? [last] : [])].map(esc).join('|');
    const after = new RegExp(`\\b(?:${names})\\b,?\\s+(?:[\\w-]+\\s+){0,2}?(${VERBS})\\b`, 'i');
    const before = new RegExp(`\\b(said|says|according to|wrote|posted)\\s+(?:[\\w-]+\\s+){0,2}?(?:${names})\\b(?!'s|’s)`, 'i');
    const m = text.match(after) ?? text.match(before);
    if (m) {
      ids.push(p.id);
      verb ||= m[1];
    }
  }
  return ids.length ? { entityIds: ids, viaX: VIA_X.test(text), verb } : null;
}


