import { useMemo } from 'react';
import type { Briefing } from '../types';
import { useApp } from '../App';
import { useData, fmtLong, relTime, navigate } from '../util';
import { ClusterRow } from '../components/ClusterRow';
import { EventCard } from '../components/EventCard';
import { useClusterList } from '../components/useClusterList';
import { Empty, ExternalLink, ROLE_LABEL } from '../components/bits';
import { StatementList } from '../components/Statements';

export function BriefingView() {
  const { openCluster, openId, refreshKey, overview } = useApp();
  const { data, error } = useData<Briefing>('/api/briefing', [refreshKey]);
  const all = useMemo(() => {
    if (!data) return [];
    const seen = new Set<number>();
    return [...data.essentials, ...data.market.items, ...data.top, ...data.updates, ...data.disputed].filter((i) => (seen.has(i.id) ? false : (seen.add(i.id), true)));
  }, [data]);
  const { items, cursor, bookmark } = useClusterList(all);
  const byId = new Map(items.map((i) => [i.id, i]));
  const pick = (arr: { id: number }[] | undefined) => (arr ?? []).map((i) => byId.get(i.id)!).filter(Boolean);

  if (error) return <div className="view"><div className="error-box">Briefing konnte nicht geladen werden: {error}</div></div>;
  if (!data)
    return (
      <div className="view">
        <div className="skeleton" style={{ width: 280, height: 28 }} />
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="row skeleton-row" />
        ))}
      </div>
    );

  const v = data.byVerification;
  const health = data.dataHealth;
  const essentialIds = new Set(data.essentials.map((i) => i.id));
  const marketRest = pick(data.market.items).filter((i) => !essentialIds.has(i.id));

  return (
    <div className="view briefing">
      <div className="view-head brief-head">
        <div>
          <div className="eyebrow">Ihr Tech-Briefing</div>
          <h1>{data.firstVisit ? 'Die letzten 48 Stunden' : `Seit ${fmtLong(data.since)}`}</h1>
        </div>
        <nav className="brief-jumps" aria-label="Einstiege">
          <a href="#/markets">Ereignisse</a>
          <a href="#/markets?tab=statements">Aussagen</a>
          <a href="#/markets?tab=sec">SEC</a>
        </nav>
      </div>

      <section className="brief-sec brief-essentials" aria-label="Wesentliche Entwicklungen">
        <h2>
          {data.essentialsMode === 'recent' ? 'Nichts Wesentliches seit Ihrem letzten Besuch – zuletzt wichtig' : 'Das Wesentliche'}
          <span className="fine sec-h-note"> · höchstens 5 · gewichtet nach Ereignistyp, Watchlist und Beleglage, nicht nach Artikelmenge</span>
        </h2>
        {!data.essentials.length && (
          <Empty title="Keine wesentlichen Entwicklungen in den letzten 48 Stunden.">
            Ältere Meldungen finden Sie im <a href="#/feed">Signal-Feed</a>.
          </Empty>
        )}
        <div className="essentials">
          {pick(data.essentials).map((i, n) => (
            <div key={i.id} className="essential">
              <span className="essential-n mono" aria-hidden>
                {n + 1}
              </span>
              <EventCard item={i} selected={i.id === (openId ?? cursor)} onSelect={openCluster} onBookmark={bookmark} />
            </div>
          ))}
        </div>
      </section>

      {(marketRest.length > 0 || data.market.statements.length > 0) && (
        <section className="brief-sec brief-main">
          <div className="brief-main-head">
            <h2>Weitere Börsenereignisse &amp; Aussagen</h2>
            <a href="#/markets" className="fine">
              Alles zu Börse &amp; Aussagen →
            </a>
          </div>
          <div className="brief-main-grid">
            <div className="list">
              {marketRest.slice(0, 6).map((i) => (
                <ClusterRow key={i.id} item={i} selected={i.id === (openId ?? cursor)} onSelect={openCluster} onBookmark={bookmark} compact />
              ))}
              {!marketRest.length && <div className="empty">Keine weiteren Börsenereignisse.</div>}
            </div>
            <div>
              <h3 className="h3">Aussagen beobachteter Personen</h3>
              <StatementList items={data.market.statements.slice(0, 6)} empty="Keine Aussagen beobachteter Personen im Zeitraum." />
            </div>
          </div>
        </section>
      )}

      {data.top.length > 0 && (
        <section className="brief-sec">
          <h2>Weitere neue Meldungen zu Ihren Themen</h2>
          <div className="list">
            {pick(data.top).map((i) => (
              <ClusterRow key={i.id} item={i} selected={i.id === (openId ?? cursor)} onSelect={openCluster} onBookmark={bookmark} compact />
            ))}
          </div>
          {data.newCount > data.top.length && (
            <a className="more-link" href="#/feed?view=unread">
              Alle {data.newCount} neuen Meldungen im Feed →
            </a>
          )}
        </section>
      )}

      {data.updates.length > 0 && (
        <section className="brief-sec">
          <h2>Neue Fakten zu bekannten Meldungen</h2>
          <p className="sub">Nur Ergänzungen, Korrekturen und neue Releases – weitere Berichte ohne neuen Sachverhalt erscheinen hier nicht.</p>
          <div className="list">
            {pick(data.updates).map((i) => (
              <ClusterRow key={i.id} item={i} selected={i.id === (openId ?? cursor)} onSelect={openCluster} onBookmark={bookmark} compact />
            ))}
          </div>
        </section>
      )}

      {data.disputed.length > 0 && (
        <section className="brief-sec">
          <h2>Diskussionen &amp; Einwände</h2>
          <p className="sub">Meldungen der letzten 7 Tage, bei denen Quellen widersprechen oder Einschränkungen nennen.</p>
          <div className="list">
            {pick(data.disputed).map((i) => (
              <ClusterRow key={i.id} item={i} selected={i.id === (openId ?? cursor)} onSelect={openCluster} onBookmark={bookmark} compact />
            ))}
          </div>
        </section>
      )}

      {data.mustRead.length > 0 && (
        <section className="brief-sec">
          <h2>Selbst lesen: Originalquellen</h2>
          <ol className="must-read">
            {data.mustRead.map((m) => (
              <li key={m.clusterId}>
                <ExternalLink href={m.url}>{m.title}</ExternalLink>
                <span className="fine">
                  {' '}
                  · {m.source} ({ROLE_LABEL[m.role] ?? m.role}) · {m.why}
                </span>
              </li>
            ))}
          </ol>
        </section>
      )}

      <section className="brief-sec brief-overview" aria-label="Überblick und Datenlage">
        <h2>Überblick &amp; Datenlage</h2>
        <p className="sub">
          <strong>{data.newCount}</strong> neue Meldungen zu Ihren Themen, <strong>{data.updatedCount}</strong> mit neuen Fakten zu bekannten Meldungen.
          {data.newCount > 0 && (
            <>
              {' '}
              Beleglage der neuen Meldungen: {v.confirmed ?? 0} durch Primärquelle belegt, {v.corroborated ?? 0} unabhängig bestätigt, {v.disputed ?? 0} umstritten, {v.unclear ?? 0} unklar.
            </>
          )}
        </p>
        {data.byTopic.length > 0 && (
          <div className="topic-counts">
            {data.byTopic.map((t) => {
              const id = overview?.topics.find((x) => x.name === t.name)?.id;
              return (
                <button key={t.name} type="button" className="tc" onClick={() => id && navigate('feed', { topic: id })}>
                  {t.name} <span className="mono">{t.n}</span>
                </button>
              );
            })}
          </div>
        )}
        {(health.failing.length > 0 || !health.llm || health.stale.length > 0) && (
          <div className="health">
            <ul>
              {health.failing.map((f) => (
                <li key={f.id}>
                  <span className={`led ${f.connection === 'needs_credentials' ? 'led-off' : 'led-err'}`} /> <strong>{f.name}</strong>:{' '}
                  {f.connection === 'needs_credentials' ? 'nicht verbunden – Zugangsdaten fehlen' : f.connection === 'budget_exhausted' ? 'Budget ausgeschöpft' : `Abruf fehlgeschlagen (${(f.last_error ?? '').slice(0, 90)})`}
                  {f.last_success_at ? ` · zuletzt erfolgreich ${relTime(f.last_success_at)}` : ' · noch nie erfolgreich'}
                </li>
              ))}
              {health.stale.map((s) => (
                <li key={s.id}>
                  <span className="led led-warn" /> <strong>{s.name}</strong>: seit {relTime(s.last_success_at)} nicht aktualisiert
                </li>
              ))}
              {!health.llm && (
                <li>
                  <span className="led led-off" /> <strong>KI</strong>: nicht konfiguriert – Zusammenfassungen sind wörtliche Quellenauszüge, Einordnungen regelbasiert. Positionsanalysen entfallen.
                </li>
              )}
            </ul>
            <a href="#/sources" className="fine">
              Alle Quellen und Status ansehen →
            </a>
          </div>
        )}
      </section>
    </div>
  );
}
