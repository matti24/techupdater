import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import zlib from 'node:zlib';
import type { LookupFunction } from 'node:net';

export class FetchError extends Error {
  status?: number;
  retryable: boolean;
  retryAfterMs?: number;
  constructor(message: string, opts: { status?: number; retryable?: boolean; retryAfterMs?: number } = {}) {
    super(message);
    this.status = opts.status;
    this.retryable = opts.retryable ?? false;
    this.retryAfterMs = opts.retryAfterMs;
  }
}

export interface FetchOptions {
  headers?: Record<string, string>;
  etag?: string | null;
  lastModified?: string | null;
  timeoutMs?: number;
  maxBytes?: number;
  retries?: number;
  minIntervalMs?: number;
  method?: 'GET' | 'HEAD';
}

export interface FetchResult {
  status: number;
  notModified: boolean;
  body: string;
  headers: Record<string, string | string[] | undefined>;
  finalUrl: string;
  etag?: string;
  lastModified?: string;
}

export interface FetcherSettings {
  userAgent: string;
  timeoutMs: number;
  maxBytes: number;
  retries: number;
  allowPrivateNetworks: boolean;
}

export function isPrivateAddress(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 192 && b === 0 && (ip.startsWith('192.0.0.') || ip.startsWith('192.0.2.'))) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === '::' || lower === '::1') return true;
    const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateAddress(mapped[1]);
    if (/^f[cd]/.test(lower)) return true;
    if (/^fe[89ab]/.test(lower)) return true;
    if (/^ff/.test(lower)) return true;
    return false;
  }
  return true;
}

/** Validates scheme/host syntax. Network-level checks happen in the lookup hook. */
export function validatePublicUrl(raw: string, allowPrivate = false): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new FetchError(`Ungültige URL: ${raw.slice(0, 120)}`);
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new FetchError(`Nicht erlaubtes Protokoll: ${u.protocol}`);
  if (u.username || u.password) throw new FetchError('URLs mit eingebetteten Zugangsdaten sind nicht erlaubt');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (!allowPrivate) {
    if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
      throw new FetchError(`Interne Adresse blockiert: ${host}`);
    }
    if (net.isIP(host) && isPrivateAddress(host)) throw new FetchError(`Private IP-Adresse blockiert: ${host}`);
  }
  return u;
}

function makeLookup(allowPrivate: boolean): LookupFunction {
  return ((hostname: string, options: any, callback: any) => {
    dns.lookup(hostname, { ...options, all: true }, (err, addresses: any) => {
      if (err) return callback(err);
      const list = (Array.isArray(addresses) ? addresses : [{ address: addresses, family: options?.family ?? 4 }]) as { address: string; family: number }[];
      if (!allowPrivate) {
        const bad = list.find((a) => isPrivateAddress(a.address));
        if (bad) return callback(new FetchError(`Ziel ${hostname} löst auf interne Adresse auf (${bad.address}) – blockiert`));
      }
      if (options?.all) return callback(null, list);
      callback(null, list[0].address, list[0].family);
    });
  }) as LookupFunction;
}

const hostQueues = new Map<string, Promise<void>>();
const hostLast = new Map<string, number>();

async function throttle(host: string, minIntervalMs: number): Promise<() => void> {
  const prev = hostQueues.get(host) ?? Promise.resolve();
  let release!: () => void;
  const mine = new Promise<void>((r) => (release = r));
  hostQueues.set(host, prev.then(() => mine));
  await prev;
  const wait = (hostLast.get(host) ?? 0) + minIntervalMs - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  return () => {
    hostLast.set(host, Date.now());
    release();
  };
}

function single(h: string | string[] | undefined): string | undefined {
  return Array.isArray(h) ? h[0] : h;
}

function parseRetryAfter(h: string | undefined): number | undefined {
  if (!h) return undefined;
  const secs = Number(h);
  if (Number.isFinite(secs)) return Math.min(secs * 1000, 120_000);
  const t = Date.parse(h);
  return Number.isFinite(t) ? Math.max(0, Math.min(t - Date.now(), 120_000)) : undefined;
}

function requestOnce(url: URL, opts: Required<Pick<FetchOptions, 'timeoutMs' | 'maxBytes'>> & FetchOptions, s: FetcherSettings): Promise<FetchResult & { location?: string }> {
  return new Promise((resolve, reject) => {
    const lib = url.protocol === 'https:' ? https : http;
    const headers: Record<string, string> = {
      'user-agent': s.userAgent,
      accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, application/json;q=0.9, */*;q=0.5',
      'accept-encoding': 'gzip, deflate, br',
      ...(opts.headers ?? {}),
    };
    if (opts.etag) headers['if-none-match'] = opts.etag;
    if (opts.lastModified) headers['if-modified-since'] = opts.lastModified;
    const req = lib.request(
      url,
      { method: opts.method ?? 'GET', headers, lookup: makeLookup(s.allowPrivateNetworks), timeout: opts.timeoutMs },
      (res) => {
        const status = res.statusCode ?? 0;
        const base = { status, headers: res.headers, finalUrl: url.toString() };
        if (status >= 300 && status < 400 && status !== 304) {
          res.resume();
          return resolve({ ...base, notModified: false, body: '', location: single(res.headers.location) });
        }
        if (status === 304) {
          res.resume();
          return resolve({ ...base, notModified: true, body: '' });
        }
        const declared = Number(single(res.headers['content-length']));
        if (Number.isFinite(declared) && declared > opts.maxBytes) {
          res.destroy();
          return reject(new FetchError(`Antwort zu groß (${declared} Bytes)`));
        }
        let stream: NodeJS.ReadableStream = res;
        const enc = (single(res.headers['content-encoding']) ?? '').toLowerCase();
        if (enc === 'gzip') stream = res.pipe(zlib.createGunzip());
        else if (enc === 'deflate') stream = res.pipe(zlib.createInflate());
        else if (enc === 'br') stream = res.pipe(zlib.createBrotliDecompress());
        const chunks: Buffer[] = [];
        let size = 0;
        stream.on('data', (c: Buffer) => {
          size += c.length;
          if (size > opts.maxBytes) {
            res.destroy();
            reject(new FetchError(`Antwort überschreitet Limit von ${opts.maxBytes} Bytes`));
            return;
          }
          chunks.push(c);
        });
        stream.on('error', (e: Error) => reject(new FetchError(`Dekodierfehler: ${e.message}`, { retryable: true })));
        stream.on('end', () => {
          const body = Buffer.concat(chunks).toString('utf8');
          if (status >= 400) {
            const retryable = status === 429 || status >= 500;
            return reject(
              new FetchError(`HTTP ${status}${body ? `: ${body.replace(/\s+/g, ' ').slice(0, 160)}` : ''}`, {
                status,
                retryable,
                retryAfterMs: parseRetryAfter(single(res.headers['retry-after'])),
              }),
            );
          }
          resolve({
            ...base,
            notModified: false,
            body,
            etag: single(res.headers.etag),
            lastModified: single(res.headers['last-modified']),
          });
        });
      },
    );
    req.on('timeout', () => req.destroy(new FetchError(`Zeitüberschreitung nach ${opts.timeoutMs} ms`, { retryable: true })));
    req.on('error', (e: any) => {
      if (e instanceof FetchError) return reject(e);
      const code = e?.code ? ` (${e.code})` : '';
      reject(new FetchError(`Netzwerkfehler: ${e?.message ?? e}${code}`, { retryable: !/CERT|SSL|TLS/i.test(String(e?.code ?? e?.message)) }));
    });
    req.end();
  });
}

export function createFetcher(s: FetcherSettings) {
  return async function safeFetch(rawUrl: string, opts: FetchOptions = {}): Promise<FetchResult> {
    const retries = opts.retries ?? s.retries;
    const full = { timeoutMs: opts.timeoutMs ?? s.timeoutMs, maxBytes: opts.maxBytes ?? s.maxBytes, ...opts };
    let attempt = 0;
    for (;;) {
      try {
        let url = validatePublicUrl(rawUrl, s.allowPrivateNetworks);
        for (let hop = 0; hop < 6; hop++) {
          const release = await throttle(url.host, opts.minIntervalMs ?? 1000);
          let res;
          try {
            res = await requestOnce(url, full, s);
          } finally {
            release();
          }
          if (res.location) {
            url = validatePublicUrl(new URL(res.location, url).toString(), s.allowPrivateNetworks);
            continue;
          }
          return res;
        }
        throw new FetchError('Zu viele Weiterleitungen');
      } catch (e) {
        const err = e instanceof FetchError ? e : new FetchError(String((e as Error)?.message ?? e), { retryable: true });
        if (!err.retryable || attempt >= retries) throw err;
        const backoff = err.retryAfterMs ?? Math.min(30_000, 800 * 2 ** attempt + Math.random() * 400);
        await new Promise((r) => setTimeout(r, backoff));
        attempt++;
      }
    }
  };
}

export type SafeFetch = ReturnType<typeof createFetcher>;
