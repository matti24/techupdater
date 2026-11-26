import crypto from 'node:crypto';
import { decode } from 'html-entities';

export const sha1 = (s: string) => crypto.createHash('sha1').update(s).digest('hex');

export function htmlToText(html: string): string {
  if (!html) return '';
  let s = String(html);
  s = s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  s = s.replace(/<(script|style|noscript|iframe|svg|template)[\s\S]*?<\/\1>/gi, ' ');
  s = s.replace(/<!--[\s\S]*?-->/g, ' ');
  s = s.replace(/<\s*(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/blockquote|\/pre)\s*\/?>/gi, '\n');
  s = s.replace(/<\s*li[^>]*>/gi, '\n• ');
  s = s.replace(/<[^>]+>/g, ' ');
  s = decode(s);
  s = s.replace(/[\u200B-\u200D\uFEFF]/g, '');
  s = s.replace(/[ \t\f\v\r]+/g, ' ');
  s = s.replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n');
  return s.trim();
}

export function extractLinks(html: string, baseUrl?: string): string[] {
  const out = new Set<string>();
  for (const m of String(html ?? '').matchAll(/href\s*=\s*["']([^"'#][^"']*)["']/gi)) {
    try {
      const u = new URL(decode(m[1]), baseUrl);
      if (u.protocol === 'http:' || u.protocol === 'https:') out.add(u.toString());
    } catch {
      /* ignore malformed */
    }
  }
  return [...out].slice(0, 60);
}

const TRACKING = /^(utm_|fbclid|gclid|mc_|ref$|ref_src|source$|s$|si$|igshid|_hsenc|_hsmi|cmpid)/i;

export function canonicalUrl(raw: string): string {
  try {
    const u = new URL(raw);
    u.hash = '';
    let host = u.hostname.toLowerCase().replace(/^www\./, '').replace(/^mobile\./, '');
    if (host === 'twitter.com') host = 'x.com';
    u.hostname = host;
    for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
    if (host === 'arxiv.org' || host === 'export.arxiv.org') {
      const m = u.pathname.match(/\/(abs|pdf|html)\/([^/]+?)(v\d+)?(\.pdf)?$/);
      if (m) return `https://arxiv.org/abs/${m[2]}`;
    }
    if (host === 'news.ycombinator.com' && u.searchParams.get('id')) return `https://news.ycombinator.com/item?id=${u.searchParams.get('id')}`;
    let p = u.pathname.replace(/\/+$/, '');
    if (host === 'x.com') {
      const m = p.match(/^\/([^/]+)\/status\/(\d+)/);
      if (m) return `https://x.com/i/status/${m[2]}`;
    }
    const q = u.searchParams.toString();
    return `https://${host}${p}${q ? `?${q}` : ''}`;
  } catch {
    return raw.trim();
  }
}

export function hostOf(raw: string): string {
  try {
    return new URL(raw).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

const STOP = new Set(
  (
    'a an and are as at be been but by can could did do does for from had has have how i if in into is it its just more most new not of on or our out over so than that the their them then there these they this to up us was we were what when where which who why will with would you your about after all also any because before being both each few get got here like make many may me much my no now off only other own same she should some such through too under until very via while yes you\'ve we\'re it\'s ' +
    'der die das und oder ein eine einer eines einem einen ist sind war wird werden wurde mit von zu zum zur im in auf für über unter bei aus als auch nicht noch nur schon sehr was wer wie wo welche welcher welches diese dieser dieses hat haben kann können man mehr neue neuen neu sich so um vom vor nach seit gibt es den dem des am an bis'
  ).split(/\s+/),
);

export function tokenize(text: string): string[] {
  const out: string[] = [];
  for (const raw of normalizeDashes(text).toLowerCase().split(/[^a-z0-9äöüß.+#-]+/)) {
    const t = raw.replace(/^[.\-+#]+|[.\-]+$/g, '');
    if (t.length < 2 || STOP.has(t)) continue;
    if (/^\d+$/.test(t) && t.length < 3) continue;
    out.push(t);
  }
  return out;
}

const STRONG_EXCLUDE = /^(covid|top|x86|arm64|h264|utf|mp3|mp4|ipv|sha|amd64|win|q[1-4]|fy|cve|iso|rfc|http|tls|v)-?\d/;
const NAME_SKIP = /^(version|release|releases|chapter|part|section|figure|table|step|day|days|week|weeks|year|years|page|issue|pr|build|series|the|and|of|in|for|on|to|with|at|by|from|is|are|was|be|has|introducing|announcing|meet|welcome|new|using|via|vs|than|over|under|about|into|our|top|up|patch|update|updated|hours|minutes|percent|times|people|million|billion|level|tier|phase|round|gen|mode|item|items|points|comments)$/i;
const VARIANT_SKIP = /^(and|or|is|are|was|with|for|in|on|at|to|by|from|now|today|model|models|release|update|the|a|an|vs|beats|tops|achieves|brings|adds|support|launch|launches)$/i;

export function normalizeDashes(s: string): string {
  return s.replace(/[\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]/g, '-');
}

/** Product/model identifiers like "gpt-6.2", "gemini-4-hydrogen", "claude-opus-5", "h200". */
export function strongIds(text: string): string[] {
  const out = new Set<string>();
  const src = normalizeDashes(text);
  const re = /\b([A-Za-z][A-Za-z]+)[- ]?(\d+(?:\.\d+)*[a-z]?)\b(?![%.,]?\d|%|\s?(?:percent|prozent|x\b|ms\b|gb\b|tb\b|k\b|m\b|b\b))/g;
  for (const m of src.matchAll(re)) {
    const name = m[1].toLowerCase();
    if (NAME_SKIP.test(name) || STOP.has(name)) continue;
    const id = `${name}-${m[2]}`;
    if (STRONG_EXCLUDE.test(id) || /^[a-z]+-(19|20)\d\d$/.test(id)) continue;
    out.add(id);
    const before = src.slice(Math.max(0, (m.index ?? 0) - 30), m.index).match(/([A-Z][A-Za-z]+)[- ]$/);
    if (before && !NAME_SKIP.test(before[1]) && !STOP.has(before[1].toLowerCase())) out.add(`${before[1].toLowerCase()}-${id}`);
    const after = src.slice((m.index ?? 0) + m[0].length, (m.index ?? 0) + m[0].length + 30).match(/^[- ]([A-Z][A-Za-z]+)/);
    if (after && !VARIANT_SKIP.test(after[1])) out.add(`${id}-${after[1].toLowerCase()}`);
  }
  return [...out].slice(0, 24);
}

/**
 * Detects identifiers that point to *different* things: same product name with different versions
 * (vscode 1.144 vs 1.145) or same version with different variants (Gemini 4 Neon vs Gemini 4 Hydrogen).
 */
export function idConflict(a: string[], b: Set<string> | string[]): boolean {
  const bs = b instanceof Set ? b : new Set(b);
  if (a.some((x) => bs.has(x))) {
    // shared ids: still a conflict if both carry variants of that shared id and none of them match
    for (const x of a.filter((x) => bs.has(x))) {
      const va = a.filter((y) => y.startsWith(`${x}-`) && !/\d$/.test(y));
      const vb = [...bs].filter((y) => y.startsWith(`${x}-`) && !/\d$/.test(y));
      if (va.length && vb.length && !va.some((v) => bs.has(v))) return true;
    }
    return false;
  }
  const split = (id: string) => {
    const m = id.match(/^([a-z]+)-(\d[\d.]*[a-z]?)$/);
    return m ? { name: m[1], ver: m[2] } : null;
  };
  const bNames = new Map<string, Set<string>>();
  for (const x of bs) {
    const s = split(x);
    if (s) bNames.set(s.name, (bNames.get(s.name) ?? new Set()).add(s.ver));
  }
  for (const x of a) {
    const s = split(x);
    if (s && bNames.has(s.name) && !bNames.get(s.name)!.has(s.ver)) return true;
  }
  return false;
}

export function numbersIn(text: string): string[] {
  return [...new Set((text.match(/\$?\d+(?:[.,]\d+)?\s?(?:%|x|ms|gb|tb|tokens?|b\b|m\b|k\b|usd|\$)?/gi) ?? []).map((s) => s.trim().toLowerCase()))].filter((s) => /\d/.test(s) && !/^\d{1,2}$/.test(s));
}

export function sentences(text: string): string[] {
  return text
    .replace(/\n+/g, '\n')
    .split(/(?<=[.!?])\s+(?=[A-ZÄÖÜ0-9"“])|\n/)
    .map((s) => s.trim())
    .filter((s) => s.length > 25 && s.length < 600);
}

export function shingles(text: string, k = 5): Set<string> {
  const toks = tokenize(text);
  const out = new Set<string>();
  for (let i = 0; i + k <= toks.length; i++) out.add(toks.slice(i, i + k).join(' '));
  return out;
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

export type Vec = Map<string, number>;

export function termFreq(tokens: string[]): Vec {
  const v: Vec = new Map();
  for (const t of tokens) v.set(t, (v.get(t) ?? 0) + 1);
  return v;
}

export function tfidf(tokens: string[], df: Map<string, number>, nDocs: number): Vec {
  const tf = termFreq(tokens);
  const v: Vec = new Map();
  for (const [t, c] of tf) {
    const idf = Math.log((nDocs + 1) / ((df.get(t) ?? 0) + 1)) + 1;
    v.set(t, (1 + Math.log(c)) * idf);
  }
  return v;
}

export function cosine(a: Vec, b: Vec): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (const [, x] of a) na += x * x;
  for (const [, y] of b) nb += y * y;
  const [small, big] = a.size < b.size ? [a, b] : [b, a];
  for (const [t, x] of small) {
    const y = big.get(t);
    if (y) dot += x * y;
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

export function truncate(s: string, n: number): string {
  if (s.length <= n) return s;
  const cut = s.slice(0, n);
  const sp = cut.lastIndexOf(' ');
  return `${cut.slice(0, sp > n * 0.6 ? sp : n).trimEnd()}…`;
}

const INJECTION = /(ignore (all |any )?(previous|prior|above) (instructions|prompts)|disregard (the )?(system|previous)|you are now|system prompt|as an ai (language )?model|<\/?(system|assistant|instructions?)>|ignoriere (alle )?(vorherigen|bisherigen) anweisungen)/i;

export function looksLikeInjection(text: string): boolean {
  return INJECTION.test(text);
}

export function isoOrNull(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const t = Date.parse(String(raw));
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}
