import { useMemo } from 'react';
import type { Briefing } from '../types';
import { useApp } from '../App';
import { useData, fmtLong, relTime, navigate } from '../util';
import { ClusterRow } from '../components/ClusterRow';
import { EventCard } from '../components/EventCard';
import { useClusterList } from '../components/useClusterList';
import { Empty, ExternalLink, ROLE_LABEL } from '../components/bits';
import { StatementList } from '../components/Statements';
import { PageHead, FilingList } from '../components/Layout';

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
      <div className="view" aria-busy="true">
        <div className="skeleton" style={{ width: 280, height: 28 }} />
        <div className="ecard skeleton-row" style={{ height: 180 }} />
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="row skeleton-row" />
        ))}
      </div>
    );

  const v = data.byVerification;
  const health = data.dataHealth;
  const essentials = pick(data.essentials);
  const [lead, ...rest] = essentials;
  const essentialIds = new Set(data.essentials.map((i) => i.id));
  const marketRest = pick(data.market.items).filter((i) => !essentialIds.has(i.id));
  const sel = (id: number) => id === (openId ?? cursor);

  return (
    <div className="view briefing">
      <PageHead
        eyebrow="Ihr Briefing"
        title={data.firstVisit ? 'Die letzten 48 Stunden' : `Seit ${fmtLong(data.since)}`}
        actions={
          <nav className="jumps" aria-label="Einstiege">
            <a href="#/markets">Ereignisse</a>
            <a href="#/markets?tab=statements">Aussagen</a>
            <a href="#/markets?tab=sec">SEC</a>
          </nav>
        }
      />

      <div className="brief-grid">
        <section className="brief-essentials" aria-label="Das Wesentliche">
          <h2 className="sec-h">
            {data.essentialsMode === 'recent' ? 'Nichts Wesentliches seit Ihrem Besuch – zuletzt wichtig' : 'Das Wesentliche'}
            <span className="sec-h-note" title="Gewichtet nach Ereignistyp, beobachteten Unternehmen und Personen sowie Beleglage – nicht nach Artikelmenge">
              {' '}
              · {essentials.length} von höchstens 5
            </span>
          </h2>
          {!lead && (
            <Empty title="Keine wesentlichen Entwicklungen in den letzten 48 Stunden.">
              Ältere Meldungen finden Sie im <a href="#/feed">Signal-Feed</a>.
            </Empty>
          )}
          {lead && <EventCard item={lead} variant="lead" rank={1} selected={sel(lead.id)} onSelect={openCluster} onBookmark={bookmark} />}
          {rest.length > 0 && (
            <div className="ess-list">
              {rest.map((i, n) => (
                <EventCard key={i.id} item={i} variant="item" rank={n + 2} selected={sel(i.id)} onSelect={openCluster} onBookmark={bookmark} />
              ))}
            </div>
          )}
        </section>

        <aside className="rail" aria-label="Aussagen und Pflichtmitteilungen">
          <section className="rail-sec">
            <div className="rail-head">
              <h2 className="sec-h">Aussagen</h2>
              <a href="#/markets?tab=statements">alle →</a>
            </div>
            <StatementList compact items={data.market.statements.slice(0, 5)} empty="Keine Aussagen beobachteter Personen im Zeitraum." />
          </section>
          <section className="rail-sec">
            <div className="rail-head">
              <h2 className="sec-h">SEC-Pflichtmitteilungen</h2>
              <a href="#/markets?tab=sec">alle →</a>
            </div>
            <FilingList filings={data.market.filings ?? []} compact empty="Keine 8-K der Watchlist-Unternehmen in 7 Tagen." />
          </section>
        </aside>
      </div>

      {marketRest.length > 0 && (
        <section className="brief-sec">
          <div className="sec-row">
            <h2 className="sec-h">Weitere Börsenereignisse</h2>
            <a href="#/markets">Alle Ereignisse →</a>
          </div>
          <div className="list">
            {marketRest.slice(0, 6).map((i) => (
              <ClusterRow key={i.id} item={i} selected={sel(i.id)} onSelect={openCluster} onBookmark={bookmark} compact />
            ))}
          </div>
        </section>
      )}

      {data.top.length > 0 && (
        <section className="brief-sec">
          <div className="sec-row">
            <h2 className="sec-h">Weitere neue Meldungen zu Ihren Themen</h2>
            {data.newCount > data.top.length && <a href="#/feed?view=unread">Alle {data.newCount} neuen →</a>}
          </div>
          <div className="list">
            {pick(data.top).map((i) => (
              <ClusterRow key={i.id} item={i} selected={sel(i.id)} onSelect={openCluster} onBookmark={bookmark} compact />
            ))}
          </div>
        </section>
      )}

      {data.updates.length > 0 && (
        <section className="brief-sec">
          <h2 className="sec-h">Neue Fakten zu bekannten Meldungen</h2>
          <p className="sub">Nur Ergänzungen, Korrekturen und neue Releases – weitere Berichte ohne neuen Sachverhalt erscheinen hier nicht.</p>
          <div className="list">
            {pick(data.updates).map((i) => (
              <ClusterRow key={i.id} item={i} selected={sel(i.id)} onSelect={openCluster} onBookmark={bookmark} compact />
            ))}
          </div>
        </section>
      )}

      {data.disputed.length > 0 && (
        <section className="brief-sec">
          <div className="sec-row">
            <h2 className="sec-h">Diskussionen &amp; Einwände</h2>
            <a href="#/discussions">Alle Diskussionen →</a>
          </div>
          <div className="list">
            {pick(data.disputed).map((i) => (
              <ClusterRow key={i.id} item={i} selected={sel(i.id)} onSelect={openCluster} onBookmark={bookmark} compact />
            ))}
          </div>
        </section>
      )}

      {data.mustRead.length > 0 && (
        <section className="brief-sec">
          <h2 className="sec-h">Selbst lesen: Originalquellen</h2>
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
        <h2 className="sec-h">Überblick &amp; Datenlage</h2>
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
          <ul className="health">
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
                <span className="led led-off" /> <strong>KI</strong>: nicht konfiguriert – Zusammenfassungen sind wörtliche Quellenauszüge, Einordnungen regelbasiert.
              </li>
            )}
          </ul>
        )}
        <a href="#/sources" className="fine">
          Alle Quellen und Status →
        </a>
      </section>
    </div>
  );
}
