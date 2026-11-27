import type { Connector, RawItem, ConnectorContext } from './types.ts';
import { parseFeed } from './feeds.ts';
import { all } from '../db.ts';
import { SEC_ITEMS } from '../pipeline/market.ts';
import { htmlToText, cleanText } from '../pipeline/text.ts';

/** Readable SEC summary: filing date, accession number and the official item descriptions – no markup. */
export function secSummary(rawSummary: string): string {
  const s = cleanText(rawSummary);
  const filed = s.match(/Filed:\s*(\d{4}-\d{2}-\d{2})/)?.[1];
  const acc = s.match(/AccNo:\s*([\d-]+)/)?.[1];
  const items = [...s.matchAll(/Item (\d\.\d\d):\s*(.+?)(?=\s*Item \d\.\d\d:|$)/g)].map((m) => `Item ${m[1]}: ${m[2].trim()}`);
  return [filed ? `Eingereicht: ${filed}` : '', acc ? `Aktenzeichen: ${acc}` : '', ...items].filter(Boolean).join(' · ');
}

// ---------------------------------------------------------------- Google News search (headline aggregator)

function chunk<T>(arr: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

/** Builds the search queries of a source: a fixed query or one derived from the watchlist. */
export function newsQueries(ctx: Pick<ConnectorContext, 'db' | 'source'>): string[] {
  const cfg = ctx.source.config;
  const days = Number(cfg.windowDays ?? 2);
  if (cfg.fromWatchlist === 'persons') {
    const names = all(ctx.db, `SELECT name FROM entities WHERE watched=1 AND type='person' ORDER BY name`).map((r) => `"${r.name}"`);
    return chunk(names, 6).map((c) => `(${c.join(' OR ')}) when:${days}d`);
  }
  if (cfg.fromWatchlist === 'companies') {
    const names = all(ctx.db, `SELECT name FROM entities WHERE watched=1 AND type='org' AND ticker IS NOT NULL ORDER BY name`).map((r) => (r.name.includes(' ') ? `"${r.name}"` : r.name));
    return chunk(names, 6).map((c) => `(${c.join(' OR ')}) (stock OR shares OR merger OR acquisition OR earnings OR IPO OR SEC) when:${days}d`);
  }
  return cfg.query ? [`${cfg.query}${/when:\d+[dh]/.test(cfg.query) ? '' : ` when:${days}d`}`] : [];
}

export const googleNewsConnector: Connector = {
  kind: 'gnews',
  label: 'Google News (Suche)',
  description: 'Schlagzeilen zu Suchbegriffen bzw. Watchlist-Personen und -Unternehmen über den öffentlichen Google-News-RSS. Gespeichert werden nur Schlagzeile, Herausgeber, Datum und Link.',
  readiness: (ctx) => (ctx.source.config.query || ctx.source.config.fromWatchlist ? { ready: true } : { ready: false, connection: 'error', message: 'Keine Suchanfrage hinterlegt' }),
  async run(ctx) {
    const queries = newsQueries(ctx);
    if (!queries.length) return { items: [], connection: 'connected', message: 'Keine passenden Watchlist-Einträge für eine Suche.' };
    const max = Number(ctx.source.config.maxItems ?? 30);
    const seen = new Set<string>();
    const items: RawItem[] = [];
    for (const q of queries) {
      const url = `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-US&gl=US&ceid=US:en`;
      const res = await ctx.fetch(url, { minIntervalMs: 2500 });
      const feed = parseFeed(res.body);
      for (const i of feed.items.slice(0, max)) {
        if (seen.has(i.id)) continue;
        seen.add(i.id);
        const src = i.raw?.source;
        const publisher = typeof src === 'object' ? String(src['#text'] ?? '') : String(src ?? '');
        const publisherUrl = typeof src === 'object' ? String(src['@_url'] ?? '') : '';
        const suffix = publisher ? ` - ${publisher}` : '';
        const title = suffix && i.title.endsWith(suffix) ? i.title.slice(0, -suffix.length) : i.title;
        items.push({
          externalId: i.id,
          url: i.url,
          title,
          author: publisher,
          text: '',
          publishedAt: i.published,
          kind: 'article',
          meta: { publisher: publisher || undefined, publisherUrl: publisherUrl || undefined, aggregator: 'Google News', query: q },
          links: [],
        });
      }
    }
    return { items, connection: 'connected', message: `${queries.length} Suchanfrage(n): ${queries.map((q) => q.slice(0, 60)).join(' · ')}` };
  },
};

// ---------------------------------------------------------------- SEC EDGAR current reports (8-K)

export function parseSecItems(itemsDesc: string): string[] {
  return [...new Set([...String(itemsDesc).matchAll(/(\d\.\d\d)/g)].map((m) => m[1]))];
}

export const secConnector: Connector = {
  kind: 'sec',
  label: 'SEC EDGAR (8-K)',
  description: 'Pflichtmitteilungen börsennotierter US-Unternehmen (Form 8-K) für Unternehmen mit hinterlegter CIK. Primärquelle für Fusionen, Zahlen und Personalwechsel. Kostenlos; SEC verlangt einen User-Agent mit Kontakt und max. 10 Anfragen/s.',
  readiness: () => ({ ready: true }),
  async run(ctx) {
    const form = String(ctx.source.config.form ?? '8-K');
    const maxAgeDays = Number(ctx.source.config.maxAgeDays ?? 45);
    const companies = all(ctx.db, `SELECT id, name, cik, ticker FROM entities WHERE cik IS NOT NULL AND cik <> '' ${ctx.source.config.watchedOnly === false ? '' : 'AND watched=1'} ORDER BY name`);
    const contact = process.env.SEC_CONTACT?.trim();
    const headers = { 'user-agent': `TechSignalRadar/0.1 (personal research tool${contact ? `; ${contact}` : ''})` };
    const items: RawItem[] = [];
    const problems: string[] = [];
    for (const c of companies) {
      const url = `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${encodeURIComponent(c.cik)}&type=${encodeURIComponent(form)}&dateb=&owner=include&count=10&output=atom`;
      let feed;
      try {
        const res = await ctx.fetch(url, { minIntervalMs: 250, headers });
        feed = parseFeed(res.body);
        // Identity check: the filer name reported by EDGAR must match the watchlist entry.
        const conformed = res.body.match(/<conformed-name>([^<]+)/)?.[1] ?? '';
        const first = String(c.name).toLowerCase().split(/\s+/)[0];
        if (conformed && !conformed.toLowerCase().includes(first)) {
          problems.push(`${c.name}: CIK gehört zu „${conformed}“ – übersprungen`);
          continue;
        }
      } catch (e) {
        problems.push(`${c.name}: ${(e as Error).message}`);
        continue;
      }
      for (const e of feed.items) {
        if (e.updated && Date.now() - Date.parse(e.updated) > maxAgeDays * 86400_000) continue;
        const raw = e.raw?.content ?? {};
        const itemsDesc = typeof raw === 'object' ? String(raw['items-desc'] ?? '') : '';
        const codes = parseSecItems(`${itemsDesc} ${htmlToText(String(e.raw?.summary?.['#text'] ?? e.raw?.summary ?? ''))}`);
        const meaningful = codes.filter((x) => x !== '9.01');
        const labels = meaningful.map((x) => `${x} ${SEC_ITEMS[x]?.label ?? 'Sonstiges'}`);
        const acc = e.url.match(/(\d{10}-\d{2}-\d{6})/)?.[1] ?? e.id;
        items.push({
          externalId: `${c.cik}:${acc}`,
          url: e.url,
          title: `${c.name}${c.ticker ? ` (${c.ticker})` : ''} – ${form}: ${labels.length ? labels.join('; ') : 'Pflichtmitteilung'}`,
          author: c.name,
          text: `${c.name} hat bei der SEC ein Formular ${form} eingereicht.${labels.length ? ` Gemeldete Punkte: ${labels.join('; ')}.` : ''} ${secSummary(e.html).slice(0, 500)}`.trim(),
          publishedAt: e.updated ?? e.published,
          eventDate: e.updated ?? e.published,
          kind: 'article',
          meta: { publisher: c.name, filing: { form, items: meaningful, accession: acc, cik: c.cik }, entityId: c.id, ticker: c.ticker ?? undefined },
          // Direct links to the filed documents (8-K body, press release exhibit) – fetched once per filing.
          volatileMeta: await filingDocsMeta(ctx, `${c.cik}:${acc}`, e.url, { form, items: meaningful, accession: acc, cik: c.cik }, headers),
          links: [],
        });
      }
    }
    return {
      items,
      connection: 'connected',
      message: `${companies.length} Unternehmen mit CIK geprüft${problems.length ? ` · Probleme: ${problems.slice(0, 3).join('; ')}` : ''}`,
    };
  },
};

export interface FilingDoc {
  type: string;
  label: string;
  url: string;
}

/** Readable label; the exhibit description or file name reveals press releases ("q326earningsrelease.htm"). */
export function filingDocLabel(type: string, desc: string, url: string): string {
  if (!type.startsWith('EX-99')) return `${type}-Dokument`;
  const file = url.split('/').pop() ?? '';
  if (/press|release|earnings|\bpr\b|ex99-?1/i.test(desc) || /press|release|earnings|[-_]pr[-_.]/i.test(file)) return `Pressemitteilung (${type})`;
  if (/letter|shareholder/i.test(`${desc} ${file}`)) return `Aktionärsbrief (${type})`;
  if (/presentation|slides|deck/i.test(`${desc} ${file}`)) return `Präsentation (${type})`;
  return `Anlage ${type}${desc && desc !== type ? ` – ${desc}` : ''}`;
}

/** Parses the document table of an EDGAR filing index page. */
export function parseFilingIndex(html: string): FilingDoc[] {
  const table = html.match(/<table class="tableFile"[\s\S]*?<\/table>/)?.[0] ?? '';
  const docs: FilingDoc[] = [];
  for (const row of table.match(/<tr[\s\S]*?<\/tr>/g) ?? []) {
    const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => m[1]);
    if (cells.length < 4) continue;
    const href = cells[2].match(/href="([^"]+)"/)?.[1];
    const type = cleanText(cells[3]).toUpperCase();
    if (!href || !/^(8-K|10-Q|10-K|6-K|EX-99(?:\.\d+)?)$/.test(type)) continue;
    const desc = cleanText(cells[1]);
    const url = `https://www.sec.gov${href.replace(/^\/ix\?doc=/, '')}`;
    docs.push({ type, label: filingDocLabel(type, desc, url), url });
  }
  return docs.slice(0, 6);
}

async function filingDocsMeta(ctx: ConnectorContext, externalId: string, indexUrl: string, filing: Record<string, unknown>, headers: Record<string, string>) {
  const existing = ctx.db.prepare(`SELECT meta FROM posts WHERE source_id=? AND external_id=?`).get(ctx.source.id, externalId) as { meta: string } | undefined;
  const known = existing ? JSON.parse(existing.meta || '{}').filing?.docs : undefined;
  if (known) return { filing: { ...filing, docs: known } };
  try {
    const res = await ctx.fetch(indexUrl, { minIntervalMs: 250, headers, retries: 1 });
    return { filing: { ...filing, docs: parseFilingIndex(res.body) } };
  } catch {
    return undefined;
  }
}

export function filingOf(meta: Record<string, any>) {
  return meta?.filing ? (meta.filing as { form: string; items: string[]; accession: string }) : null;
}



