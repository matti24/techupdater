import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';

const dtf = new Intl.DateTimeFormat('de-CH', { day: '2-digit', month: '2-digit', year: 'numeric' });
const dtt = new Intl.DateTimeFormat('de-CH', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const dlong = new Intl.DateTimeFormat('de-CH', { weekday: 'short', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
const dday = new Intl.DateTimeFormat('de-CH', { weekday: 'long', day: 'numeric', month: 'long' });

export const fmtDate = (s?: string | null) => (s ? dtf.format(new Date(s)) : '–');
export const fmtDateTime = (s?: string | null) => (s ? dtt.format(new Date(s)) : '–');
export const fmtLong = (s?: string | null) => (s ? dlong.format(new Date(s)) : '–');
export const fmtDay = (s?: string | null) => (s ? dday.format(new Date(s)) : '–');

export function relTime(s?: string | null): string {
  if (!s) return '–';
  const diff = Date.now() - Date.parse(s);
  const m = Math.round(diff / 60000);
  if (m < 1) return 'gerade eben';
  if (m < 60) return `vor ${m} Min.`;
  const h = Math.round(m / 60);
  if (h < 24) return `vor ${h} Std.`;
  const d = Math.round(h / 24);
  if (d < 14) return `vor ${d} ${d === 1 ? 'Tag' : 'Tagen'}`;
  return fmtDate(s);
}

export function hostOf(u: string): string {
  try {
    return new URL(u).hostname.replace(/^www\./, '');
  } catch {
    return u;
  }
}

export interface Route {
  view: string;
  params: URLSearchParams;
  id?: string;
}

export function parseHash(): Route {
  const h = window.location.hash.replace(/^#\/?/, '');
  const [path, query] = h.split('?');
  const parts = path.split('/').filter(Boolean);
  return { view: parts[0] || 'briefing', id: parts[1], params: new URLSearchParams(query ?? '') };
}

export function useRoute(): Route {
  const [route, setRoute] = useState(parseHash);
  useEffect(() => {
    const on = () => setRoute(parseHash());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

export function navigate(view: string, params: Record<string, string | undefined> = {}, id?: string) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) p.set(k, v);
  const q = p.toString();
  window.location.hash = `/${view}${id ? `/${id}` : ''}${q ? `?${q}` : ''}`;
}

export function setParam(key: string, value: string | undefined) {
  const r = parseHash();
  if (value) r.params.set(key, value);
  else r.params.delete(key);
  const q = r.params.toString();
  window.location.hash = `/${r.view}${r.id ? `/${r.id}` : ''}${q ? `?${q}` : ''}`;
}

export function useData<T>(url: string | null, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);
  const load = useCallback(async () => {
    if (!url) return;
    const my = ++seq.current;
    setLoading(true);
    try {
      const d = await api.get<T>(url);
      if (my === seq.current) {
        setData(d);
        setError(null);
      }
    } catch (e) {
      if (my === seq.current) setError((e as Error).message);
    } finally {
      if (my === seq.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, ...deps]);
  useEffect(() => {
    load();
  }, [load]);
  return { data, error, loading, reload: load, setData };
}

export function isTypingTarget(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el) return false;
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable;
}
