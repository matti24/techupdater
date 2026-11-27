import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { api } from './api';
import type { Overview } from './types';
import { useRoute, navigate, setParam, isTypingTarget, relTime, useData } from './util';
import { ClusterDetailPane } from './components/ClusterDetail';
import { BriefingView } from './views/Briefing';
import { FeedView } from './views/Feed';
import { ResearchView } from './views/Research';
import { TimelineView } from './views/Timeline';
import { WatchlistView } from './views/Watchlist';
import { SourcesView } from './views/Sources';
import { SettingsView } from './views/Settings';
import { MarketsView } from './views/Markets';
import { EntityView } from './views/Entity';

interface ListNav {
  ids: number[];
  cursor: number | null;
  setCursor: (id: number | null) => void;
  onBookmark?: (id: number) => void;
  onToggleRead?: (id: number) => void;
}

interface AppCtx {
  overview: Overview | null;
  reloadOverview: () => void;
  openCluster: (id: number | null) => void;
  openId: number | null;
  registerList: (nav: ListNav | null) => void;
  patches: Map<number, { read?: boolean; bookmarked?: boolean }>;
  applyPatch: (p: { id: number; read?: boolean; bookmarked?: boolean }) => void;
  refreshKey: number;
}

const Ctx = createContext<AppCtx | null>(null);
export const useApp = () => useContext(Ctx)!;

const NAV = [
  { view: 'briefing', label: 'Briefing', key: 'b' },
  { view: 'markets', label: 'Börse & Aussagen', key: 'm' },
  { view: 'feed', label: 'Signal-Feed', key: 'f' },
  { view: 'discussions', label: 'Diskussionen', key: 'd' },
  { view: 'timeline', label: 'Zeitleiste', key: 't' },
  { view: 'research', label: 'Recherche', key: 'r' },
  { view: 'watchlist', label: 'Watchlist', key: 'w' },
  { view: 'sources', label: 'Quellen & Status', key: 's' },
  { view: 'settings', label: 'Themen', key: 'e' },
];

const SHORTCUTS: [string, string][] = [
  ['j / k', 'Nächste / vorherige Meldung'],
  ['Enter / o', 'Markierte Meldung öffnen'],
  ['Esc', 'Detailansicht oder Dialog schließen'],
  ['b', 'Lesezeichen umschalten'],
  ['m', 'Gelesen / ungelesen umschalten'],
  ['u', 'Originalquelle der offenen Meldung öffnen'],
  ['/', 'Suche fokussieren'],
  ['g dann b·m·f·d·t·r·w·s·e', 'Zu Briefing, Börse & Aussagen, Feed, Diskussionen, Zeitleiste, Recherche, Watchlist, Quellen, Themen'],
  ['Shift + R', 'Quellen jetzt aktualisieren'],
  ['?', 'Diese Hilfe'],
];

export function App() {
  const route = useRoute();
  const { data: overview, error: overviewError, reload: reloadOverview } = useData<Overview>('/api/overview');
  const [help, setHelp] = useState(false);
  const [menu, setMenu] = useState(false);
  const [patches, setPatches] = useState(new Map<number, { read?: boolean; bookmarked?: boolean }>());
  const [refreshKey, setRefreshKey] = useState(0);
  const listRef = useRef<ListNav | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const gPending = useRef<number>(0);
  const openId = route.params.get('c') ? Number(route.params.get('c')) : null;

  useEffect(() => {
    api.post('/api/visit').then(() => reloadOverview());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Poll job state while a refresh is running so the UI reflects progress and reloads on completion.
  const wasRunning = useRef(false);
  const wasOffline = useRef(false);
  useEffect(() => {
    const running = overview?.job.running;
    if (wasRunning.current && !running) setRefreshKey((k) => k + 1);
    if (wasOffline.current && !overviewError) setRefreshKey((k) => k + 1);
    wasRunning.current = !!running;
    wasOffline.current = !!overviewError;
    const t = setTimeout(reloadOverview, overviewError ? 5000 : running ? 2000 : 60000);
    return () => clearTimeout(t);
  }, [overview, overviewError, reloadOverview]);

  const openCluster = useCallback((id: number | null) => setParam('c', id ? String(id) : undefined), []);
  const registerList = useCallback((nav: ListNav | null) => {
    listRef.current = nav;
  }, []);
  const applyPatch = useCallback((p: { id: number; read?: boolean; bookmarked?: boolean }) => {
    setPatches((m) => {
      const n = new Map(m);
      n.set(p.id, { ...(n.get(p.id) ?? {}), ...p });
      return n;
    });
  }, []);

  const refresh = useCallback(async () => {
    await api.post('/api/ingest', { force: true });
    reloadOverview();
  }, [reloadOverview]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTypingTarget(e.target)) {
        if (e.key === 'Escape') (e.target as HTMLElement).blur();
        return;
      }
      const nav = listRef.current;
      if (Date.now() - gPending.current < 1200) {
        const target = NAV.find((n) => n.key === e.key.toLowerCase());
        gPending.current = 0;
        if (target) {
          e.preventDefault();
          navigate(target.view);
          return;
        }
      }
      switch (e.key) {
        case 'g':
          gPending.current = Date.now();
          return;
        case '?':
          setHelp((h) => !h);
          return;
        case '/':
          e.preventDefault();
          if (route.view !== 'feed' && route.view !== 'discussions') navigate('feed', { focus: '1' });
          setTimeout(() => (document.getElementById('global-search') as HTMLInputElement | null)?.focus(), 30);
          return;
        case 'Escape':
          if (help) setHelp(false);
          else if (menu) setMenu(false);
          else if (openId) openCluster(null);
          return;
        case 'R':
          refresh();
          return;
        case 'u': {
          const a = document.querySelector('.detail .detail-actions a') as HTMLAnchorElement | null;
          if (a) window.open(a.href, '_blank', 'noopener,noreferrer');
          return;
        }
      }
      if (!nav || !nav.ids.length) return;
      const idx = nav.cursor !== null ? nav.ids.indexOf(nav.cursor) : -1;
      const move = (d: number) => {
        const next = nav.ids[Math.max(0, Math.min(nav.ids.length - 1, idx + d))];
        // Update synchronously so rapid key sequences (j j Enter) see the new cursor before React re-renders.
        nav.cursor = next;
        nav.setCursor(next);
        document.querySelector(`[data-cluster-id="${next}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        if (openId) openCluster(next);
      };
      if (e.key === 'j' || e.key === 'ArrowDown') {
        e.preventDefault();
        move(idx < 0 ? 0 : 1);
      } else if (e.key === 'k' || e.key === 'ArrowUp') {
        e.preventDefault();
        move(idx < 0 ? 0 : -1);
      } else if ((e.key === 'Enter' || e.key === 'o') && nav.cursor !== null && !(e.target as HTMLElement)?.closest?.('button,a')) {
        e.preventDefault();
        openCluster(nav.cursor);
      } else if (e.key === 'b') {
        const id = openId ?? nav.cursor;
        if (id) nav.onBookmark?.(id);
      } else if (e.key === 'm') {
        const id = openId ?? nav.cursor;
        if (id) nav.onToggleRead?.(id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [route.view, openId, help, menu, openCluster, refresh]);

  useEffect(() => setMenu(false), [route.view]);

  const ctx: AppCtx = { overview, reloadOverview, openCluster, openId, registerList, patches, applyPatch, refreshKey };
  const view = route.view;
  const job = overview?.job;
  const failing = overview ? (overview.health.error ?? 0) + (overview.health.needs_credentials ?? 0) + (overview.health.budget_exhausted ?? 0) : 0;

  let main: React.ReactNode;
  switch (view) {
    case 'feed':
      main = <FeedView key="feed" mode="feed" searchRef={searchRef} />;
      break;
    case 'discussions':
      main = <FeedView key="disc" mode="discussions" searchRef={searchRef} />;
      break;
    case 'markets':
      main = <MarketsView />;
      break;
    case 'entity':
      main = <EntityView key={route.id} id={route.id ? decodeURIComponent(route.id) : undefined} />;
      break;
    case 'timeline':
      main = <TimelineView />;
      break;
    case 'research':
      main = <ResearchView />;
      break;
    case 'watchlist':
      main = <WatchlistView />;
      break;
    case 'sources':
      main = <SourcesView />;
      break;
    case 'settings':
      main = <SettingsView />;
      break;
    default:
      main = <BriefingView />;
  }

  return (
    <Ctx.Provider value={ctx}>
      <div className={`shell ${openId ? 'has-detail' : ''} ${menu ? 'menu-open' : ''}`}>
        <a href="#main" className="skip">
          Zum Inhalt springen
        </a>
        <aside className="sidebar" aria-label="Navigation">
          <div className="brand">
            <svg width="22" height="22" viewBox="0 0 32 32" aria-hidden>
              <circle cx="16" cy="16" r="13" fill="none" stroke="currentColor" strokeWidth="2.5" />
              <circle cx="16" cy="16" r="7" fill="none" stroke="currentColor" strokeWidth="1.5" opacity=".5" />
              <path d="M16 16 L26 8" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
              <circle cx="16" cy="16" r="2.6" fill="currentColor" />
            </svg>
            <span>Tech Signal Radar</span>
          </div>
          <nav>
            {NAV.map((n) => (
              <a key={n.view} href={`#/${n.view}`} className={`nav-item ${view === n.view || (view === 'briefing' && n.view === 'briefing' && !route.view) ? 'active' : ''}`} aria-current={view === n.view ? 'page' : undefined}>
                <span>{n.label}</span>
                <kbd>g {n.key}</kbd>
              </a>
            ))}
          </nav>
          <div className="side-section">
            <div className="side-h">Themen</div>
            {overview?.topics
              .filter((t) => t.enabled)
              .map((t) => (
                <a key={t.id} href={`#/feed?topic=${t.id}`} className={`side-topic ${route.params.get('topic') === t.id && view === 'feed' ? 'active' : ''}`}>
                  {t.name}
                </a>
              ))}
            <a href="#/feed?view=unread" className="side-topic">
              Ungelesen
            </a>
            <a href="#/feed?view=bookmarks" className="side-topic">
              Lesezeichen
            </a>
          </div>
          <div className="side-status">
            <a href="#/sources" className="status-line">
              <span className={`led ${failing ? 'led-warn' : 'led-ok'}`} />
              {overview ? `${overview.health.connected ?? 0} Quellen verbunden${failing ? ` · ${failing} mit Problem` : ''}` : '…'}
            </a>
            <div className="status-line fine">
              KI: {overview?.llm.enabled ? `${overview.llm.provider} · ${overview.llm.model}` : 'nicht konfiguriert (extraktiv)'}
            </div>
            <div className="status-line fine">{job?.running ? `${job.phase} · ${job.progress.done}/${job.progress.total}` : `Aktualisiert ${relTime(job?.finishedAt ?? null)}`}</div>
            <button type="button" className="btn-small" onClick={refresh} disabled={job?.running} title="Shift + R">
              {job?.running ? 'Läuft …' : 'Jetzt aktualisieren'}
            </button>
            <button type="button" className="link-btn fine" onClick={() => setHelp(true)}>
              Tastenkürzel (?)
            </button>
          </div>
        </aside>
        <header className="mobile-bar">
          <button type="button" className="btn-ghost" onClick={() => setMenu((m) => !m)} aria-expanded={menu} aria-label="Menü">
            ☰
          </button>
          <span className="brand-sm">Tech Signal Radar</span>
          <button type="button" className="btn-ghost" onClick={refresh} disabled={job?.running} aria-label="Aktualisieren">
            {job?.running ? '…' : '↻'}
          </button>
        </header>
        <div className="scrim" onClick={() => setMenu(false)} />
        <main id="main" className="main" tabIndex={-1}>
          {overviewError && (
            <div className="offline" role="alert">
              Server nicht erreichbar ({overviewError}). Angezeigte Daten können veraltet oder unvollständig sein – neuer Versuch alle 5 Sekunden.
            </div>
          )}
          {main}
        </main>
        {openId && (
          <div className="detail-wrap">
            <ClusterDetailPane id={openId} onClose={() => openCluster(null)} onChanged={applyPatch} />
          </div>
        )}
        {help && (
          <div className="modal-scrim" onClick={() => setHelp(false)}>
            <div className="modal" role="dialog" aria-modal="true" aria-label="Tastenkürzel" onClick={(e) => e.stopPropagation()}>
              <h3>Tastenkürzel</h3>
              <table className="kbd-table">
                <tbody>
                  {SHORTCUTS.map(([k, v]) => (
                    <tr key={k}>
                      <td>
                        <kbd>{k}</kbd>
                      </td>
                      <td>{v}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <button type="button" className="btn" onClick={() => setHelp(false)} autoFocus>
                Schließen
              </button>
            </div>
          </div>
        )}
      </div>
    </Ctx.Provider>
  );
}

