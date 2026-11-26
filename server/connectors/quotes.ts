import type { AppConfig } from '../config.ts';
import type { DB } from '../db.ts';
import { all, one, run, nowIso, j } from '../db.ts';
import type { SafeFetch } from '../net/fetcher.ts';

export interface Quote {
  ticker: string;
  price: number | null;
  change: number | null;
  change_pct: number | null;
  prev_close: number | null;
  as_of: string | null;
  fetched_at: string;
  provider: string;
  delay_note: string;
  error: string | null;
}

export function quotesEnabled(cfg: AppConfig): boolean {
  return cfg.quotes.provider !== 'none' && Boolean(cfg.quotes.apiKey);
}

const PROVIDER_INFO: Record<string, { label: string; delay: string; base: string }> = {
  finnhub: { label: 'Finnhub', delay: 'Letzter Kurs laut Anbieter; im kostenlosen Tarif ggf. verzögert', base: 'https://finnhub.io/api/v1' },
  alphavantage: { label: 'Alpha Vantage', delay: 'Tagesdaten (letzter Handelstag) – nicht in Echtzeit', base: 'https://www.alphavantage.co' },
};

async function fetchOne(cfg: AppConfig, fetch: SafeFetch, ticker: string): Promise<Omit<Quote, 'fetched_at'>> {
  const info = PROVIDER_INFO[cfg.quotes.provider];
  const base = cfg.quotes.baseUrl || info.base;
  const sym = encodeURIComponent(ticker);
  if (cfg.quotes.provider === 'finnhub') {
    const res = await fetch(`${base}/quote?symbol=${sym}`, { headers: { 'X-Finnhub-Token': cfg.quotes.apiKey, accept: 'application/json' }, minIntervalMs: 1100, retries: 1 });
    const d = JSON.parse(res.body);
    if (!d || typeof d.c !== 'number' || (d.c === 0 && !d.t)) throw new Error('Keine Kursdaten für dieses Symbol');
    return { ticker, price: d.c, change: d.d ?? null, change_pct: d.dp ?? null, prev_close: d.pc ?? null, as_of: d.t ? new Date(d.t * 1000).toISOString() : null, provider: info.label, delay_note: info.delay, error: null };
  }
  const res = await fetch(`${base}/query?function=GLOBAL_QUOTE&symbol=${sym}&apikey=${encodeURIComponent(cfg.quotes.apiKey)}`, { minIntervalMs: 1500, retries: 1 });
  const d = JSON.parse(res.body);
  if (d.Note || d.Information) throw new Error(String(d.Note ?? d.Information).slice(0, 160));
  const q = d['Global Quote'];
  if (!q || !q['05. price']) throw new Error('Keine Kursdaten für dieses Symbol');
  const pct = Number(String(q['10. change percent'] ?? '').replace('%', ''));
  return {
    ticker,
    price: Number(q['05. price']),
    change: Number(q['09. change']),
    change_pct: Number.isFinite(pct) ? pct : null,
    prev_close: Number(q['08. previous close']),
    as_of: q['07. latest trading day'] ? new Date(`${q['07. latest trading day']}T21:00:00Z`).toISOString() : null,
    provider: info.label,
    delay_note: info.delay,
    error: null,
  };
}

/** Refreshes quotes for tickers of recent market events. Limited per run; each ticker at most every 15 minutes. */
export async function refreshQuotes(db: DB, cfg: AppConfig, fetch: SafeFetch, opts: { tickers?: string[] } = {}) {
  if (!quotesEnabled(cfg)) return { updated: 0, skipped: 'nicht konfiguriert' };
  const tickers =
    opts.tickers ??
    [
      ...new Set(
        all(db, `SELECT market FROM clusters WHERE status='active' AND last_updated_at > ? AND json_array_length(market,'$.tickers') > 0`, new Date(Date.now() - 3 * 86400_000).toISOString()).flatMap(
          (r) => j<any>(r.market, {}).tickers ?? [],
        ),
      ),
    ];
  let updated = 0;
  const errors: string[] = [];
  for (const t of tickers.slice(0, cfg.quotes.maxPerRun)) {
    const cur = one(db, 'SELECT fetched_at FROM quotes WHERE ticker=?', t);
    if (cur && Date.now() - Date.parse(cur.fetched_at) < 15 * 60_000) continue;
    try {
      const q = await fetchOne(cfg, fetch, t);
      run(
        db,
        `INSERT OR REPLACE INTO quotes(ticker, price, change, change_pct, prev_close, as_of, fetched_at, provider, delay_note, error) VALUES(?,?,?,?,?,?,?,?,?,NULL)`,
        q.ticker, q.price, q.change, q.change_pct, q.prev_close, q.as_of, nowIso(), q.provider, q.delay_note,
      );
      updated++;
    } catch (e) {
      errors.push(`${t}: ${(e as Error).message}`);
      run(db, `INSERT INTO quotes(ticker, fetched_at, provider, error) VALUES(?,?,?,?) ON CONFLICT(ticker) DO UPDATE SET fetched_at=excluded.fetched_at, error=excluded.error`, t, nowIso(), PROVIDER_INFO[cfg.quotes.provider]?.label ?? cfg.quotes.provider, (e as Error).message.slice(0, 200));
    }
  }
  return { updated, errors };
}

export function quotesFor(db: DB, tickers: string[]): Quote[] {
  if (!tickers.length) return [];
  return all(db, `SELECT * FROM quotes WHERE ticker IN (${tickers.map(() => '?').join(',')}) AND price IS NOT NULL`, ...tickers) as Quote[];
}
