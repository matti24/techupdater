import { useEffect, useMemo, useState, type RefObject } from 'react';
import { api, qs } from '../api';
import type { ClusterItem } from '../types';
import { useApp } from '../App';
import { useRoute, setParam, useData } from '../util';
import { ClusterRow } from '../components/ClusterRow';
import { useClusterList } from '../components/useClusterList';
import { Empty, CLAIM_LABEL, VERIFICATION, ExternalLink } from '../components/bits';
import { entityHref } from '../components/EventCard';

interface Props {
  mode: 'feed' | 'discussions';
  searchRef: RefObject<HTMLInputElement | null>;
}

const VIEWS: [string, string][] = [
  ['', 'Alle'],
  ['unread', 'Ungelesen'],
  ['bookmarks', 'Lesezeichen'],
  ['watchlist', 'Meine Watchlist'],
  ['primary', 'Primärquellen'],
];

export function FeedView({ mode, searchRef }: Props) {
  const route = useRoute();
  const { overview, openCluster, openId, refreshKey } = useApp();
  const p = route.params;
  const [q, setQ] = useState(p.get('q') ?? '');
  const [limit, setLimit] = useState(60);
  const query = {
    topic: p.get('topic'),
    entity: p.get('entity'),
    claim: p.get('claim'),
    verification: p.get('verification'),
    view: mode === 'discussions' ? 'discussions' : p.get('view'),
    q: p.get('q'),
    sort: p.get('sort'),
    days: p.get('days'),
    includeOffTopic: p.get('all') === '1' ? '1' : undefined,
    limit,
  };
  const url = `/api/clusters${qs(query)}`;
  const { data, loading, error, reload } = useData<{ total: number; items: ClusterItem[] }>(url, [refreshKey]);
  const { items, cursor, bookmark } = useClusterList(data?.items ?? []);

  useEffect(() => {
    const t = setTimeout(() => {
      if ((p.get('q') ?? '') !== q) setParam('q', q || undefined);
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  useEffect(() => {
    if (p.get('focus')) {
      searchRef.current?.focus();
      setParam('focus', undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const topicName = overview?.topics.find((t) => t.id === p.get('topic'))?.name;
  const viewLabel = VIEWS.find(([v]) => v && v === p.get('view'))?.[1];
  const heading = mode === 'discussions' ? 'Diskussionen & Gegenpositionen' : topicName ? topicName : viewLabel ?? 'Signal-Feed';
  const unreadIds = useMemo(() => items.filter((i) => !i.read || i.changedSinceRead).map((i) => i.id), [items]);

  const markAllRead = async () => {
    await api.post('/api/clusters/read-all', { ids: unreadIds });
    reload();
  };

  return (
    <div className="view">
      <div className="view-head">
        <div>
          <h1>{heading}</h1>
          <p className="sub">
            {mode === 'discussions'
              ? 'Meldungen mit Einwänden, Widersprüchen oder unterschiedlichen Positionen. Nur wo Quellen tatsächlich voneinander abweichen.'
              : p.get('view') === 'primary'
                ? `${data?.total ?? '…'} Meldungen, die durch eine Primärquelle belegt sind: SEC-Einreichung, offizielle Mitteilung, Originalaussage oder Paper.`
                : p.get('view') === 'watchlist'
                  ? `${data?.total ?? '…'} Meldungen zu Unternehmen und Personen auf Ihrer Watchlist.`
                  : `${data?.total ?? '…'} Meldungen${p.get('entity') ? ` zu „${p.get('entity')}“` : ''}, sortiert nach ${p.get('sort') === 'time' ? 'Zeit' : 'nachvollziehbarer Relevanz'}.`}
          </p>
        </div>
        <div className="head-actions">
          {unreadIds.length > 0 && (
            <button type="button" className="btn-small" onClick={markAllRead}>
              Alle {unreadIds.length} als gelesen
            </button>
          )}
        </div>
      </div>

      <div className="toolbar" role="search">
        <input
          id="global-search"
          ref={searchRef}
          className="search"
          type="search"
          placeholder="Suchen in Titeln, Inhalten, Autoren …  (/)"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="Suche"
        />
        {mode === 'feed' && (
          <div className="seg" role="group" aria-label="Ansicht">
            {VIEWS.map(([v, l]) => (
              <button key={v} type="button" className={(p.get('view') ?? '') === v ? 'on' : ''} onClick={() => setParam('view', v || undefined)}>
                {l}
              </button>
            ))}
          </div>
        )}
        <select aria-label="Thema" value={p.get('topic') ?? ''} onChange={(e) => setParam('topic', e.target.value || undefined)}>
          <option value="">Alle Themen</option>
          {overview?.topics
            .filter((t) => t.enabled)
            .map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
        </select>
        <select aria-label="Aussagecharakter" value={p.get('claim') ?? ''} onChange={(e) => setParam('claim', e.target.value || undefined)}>
          <option value="">Jeder Aussagecharakter</option>
          {Object.entries(CLAIM_LABEL).map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
        <select aria-label="Beleglage" value={p.get('verification') ?? ''} onChange={(e) => setParam('verification', e.target.value || undefined)}>
          <option value="">Jede Beleglage</option>
          {Object.entries(VERIFICATION).map(([k, v]) => (
            <option key={k} value={k}>
              {v.label}
            </option>
          ))}
        </select>
        <select aria-label="Sortierung" value={p.get('sort') ?? ''} onChange={(e) => setParam('sort', e.target.value || undefined)}>
          <option value="">Relevanz</option>
          <option value="time">Neueste zuerst</option>
        </select>
        <label className="check">
          <input type="checkbox" checked={p.get('all') === '1'} onChange={(e) => setParam('all', e.target.checked ? '1' : undefined)} /> auch themenfremde
        </label>
      </div>

      {p.get('entity') && (
        <div className="filter-note">
          Gefiltert nach Eintrag <strong>{p.get('entity')}</strong> · <a href={entityHref(p.get('entity')!)}>Unternehmens-/Personenansicht</a>{' '}
          <button type="button" className="link-btn" onClick={() => setParam('entity', undefined)}>
            Filter entfernen
          </button>
        </div>
      )}
      {mode === 'discussions' && overview && !overview.llm.enabled && (
        <div className="info-box" role="note">
          <strong>KI nicht konfiguriert:</strong> Positionen werden nicht automatisch zusammengefasst. Gezeigt werden Meldungen mit ausdrücklichen Einwänden oder Widersprüchen in den Quellen – jeweils mit dem wörtlichen Satz und seiner Quelle. Ob ein echter Widerspruch oder nur unterschiedliche Bedingungen vorliegen, prüfen Sie in der Quellenansicht. KI einrichten: siehe <a href="#/sources">Quellen &amp; Status</a>.
        </div>
      )}
      {error && <div className="error-box">Konnte Meldungen nicht laden: {error}</div>}
      <div className={`list ${loading && !data ? 'is-loading' : ''}`}>
        {items.map((i) => (
          <div key={i.id} className={mode === 'discussions' ? 'disc-item' : 'row-wrap'}>
            <ClusterRow item={i} selected={i.id === (openId ?? cursor)} onSelect={(id) => openCluster(id)} onBookmark={bookmark} />
            {mode === 'discussions' && (i.objections?.length ?? 0) > 0 && (
              <ul className="objections" aria-label="Belegte Einwände">
                {i.objections!.map((o) => (
                  <li key={o.postId}>
                    <span className="obj-kind">Einwand</span> „{o.text}“{' '}
                    <span className="fine">
                      – <ExternalLink href={o.url}>{o.publisher} ↗</ExternalLink>
                    </span>
                  </li>
                ))}
                <li className="fine">
                  Gehört zum Ereignis:{' '}
                  <button type="button" className="link-btn" onClick={() => openCluster(i.id)}>
                    {i.title}
                  </button>
                </li>
              </ul>
            )}
          </div>
        ))}
        {data && !items.length && (
          <Empty title={mode === 'discussions' ? 'Keine Diskussionen mit echten Gegenpositionen' : 'Keine Meldungen für diese Filter'}>
            {mode === 'discussions'
              ? 'Es werden nur Meldungen gezeigt, bei denen Quellen Einwände formulieren oder sich widersprechen. Ohne KI werden ausdrückliche Widersprüche und mehrere Einwände in Reaktionen erkannt.'
              : 'Filter lockern oder Quellen unter „Quellen & Status“ prüfen.'}
          </Empty>
        )}
        {loading && !data && Array.from({ length: 6 }).map((_, i) => <div key={i} className="row skeleton-row" />)}
      </div>
      {data && data.total > items.length && (
        <button type="button" className="btn more" onClick={() => setLimit((l) => l + 60)}>
          Weitere laden ({data.total - items.length})
        </button>
      )}
      {mode === 'discussions' && <ThreadsSection topic={p.get('topic')} q={p.get('q')} />}
    </div>
  );
}

function ThreadsSection({ topic, q }: { topic: string | null; q: string | null }) {
  const { openCluster, openId, refreshKey } = useApp();
  const { data } = useData<{ total: number; items: ClusterItem[] }>(`/api/clusters${qs({ view: 'threads', topic, q, limit: 30 })}`, [refreshKey]);
  if (!data?.items.length) return null;
  return (
    <section className="brief-sec">
      <h2>Aktive Community-Diskussionen</h2>
      <p className="sub">Meldungen mit mehreren Kommentaren, aber ohne ausdrückliche Einwände in den ausgewerteten Beiträgen. Positionen werden ohne KI nicht automatisch extrahiert – die Originalkommentare stehen in der Quellenansicht.</p>
      <div className="list">
        {data.items.map((i) => (
          <ClusterRow key={i.id} item={i} selected={i.id === openId} onSelect={openCluster} onBookmark={(id, on) => api.post(`/api/clusters/${id}/bookmark`, { on })} compact />
        ))}
      </div>
    </section>
  );
}
