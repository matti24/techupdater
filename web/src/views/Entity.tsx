import { useMemo } from 'react';
import type { EntityResponse } from '../types';
import { useApp } from '../App';
import { useData, useRoute, setParam, fmtDateTime, relTime } from '../util';
import { ClusterRow } from '../components/ClusterRow';
import { QuoteLine, entityHref } from '../components/EventCard';
import { useClusterList } from '../components/useClusterList';
import { StatementList } from '../components/Statements';
import { Empty, ExternalLink } from '../components/bits';

/** One entry point per company/ticker or person: latest material events, statements and primary sources together. */
export function EntityView({ id }: { id: string | undefined }) {
  const route = useRoute();
  const { openCluster, openId, refreshKey } = useApp();
  const days = route.params.get('days') ?? '30';
  const { data, error } = useData<EntityResponse>(id ? `/api/entity/${encodeURIComponent(id)}?days=${days}` : null, [refreshKey]);
  const all = useMemo(() => (data ? [...data.events, ...data.mentions] : []), [data]);
  const { items, cursor, bookmark } = useClusterList(all);
  const byId = new Map(items.map((i) => [i.id, i]));
  const pick = (arr: { id: number }[] | undefined) => (arr ?? []).map((i) => byId.get(i.id)!).filter(Boolean);

  if (!id) return <div className="view"><Empty title="Kein Unternehmen bzw. keine Person angegeben." /></div>;
  if (error)
    return (
      <div className="view">
        <div className="error-box">
          „{id}“ konnte nicht geladen werden: {error}. <a href="#/watchlist">Zur Watchlist</a>
        </div>
      </div>
    );
  if (!data)
    return (
      <div className="view">
        <div className="skeleton" style={{ width: 260, height: 28 }} />
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="row skeleton-row" />
        ))}
      </div>
    );

  const e = data.entity;
  const isOrg = e.type !== 'person';
  const { filings, official } = data.primary;

  return (
    <div className="view entity-view">
      <div className="view-head ent-head">
        <div>
          <div className="eyebrow">{isOrg ? 'Unternehmen' : 'Person'}</div>
          <h1>
            {e.name}
            {e.ticker && <span className="ticker mono ent-ticker">{e.ticker}</span>}
          </h1>
          <p className="sub">
            {e.role || (isOrg ? 'Unternehmen' : 'Rolle nicht hinterlegt')}
            {e.watched ? ' · auf der Watchlist' : ' · nicht auf der Watchlist'}
            {e.cik ? ` · SEC-CIK ${e.cik}` : ''}
            {e.homepage && (
              <>
                {' · '}
                <ExternalLink href={e.homepage}>Website ↗</ExternalLink>
              </>
            )}
          </p>
          {data.affiliations.length > 0 && (
            <div className="ent-aff fine">
              {isOrg ? 'Personen: ' : 'Unternehmen: '}
              {data.affiliations.map((a, i) => (
                <span key={a.id}>
                  {i > 0 && ', '}
                  <a href={entityHref(a.id)}>{a.name}</a>
                  {a.role ? ` (${a.role})` : ''}
                </span>
              ))}
            </div>
          )}
        </div>
        <div className="ent-side">
          {data.quotes.length ? (
            data.quotes.map((q) => <QuoteLine key={q.ticker} q={q} />)
          ) : e.ticker ? (
            <span className="fine">{data.quotesEnabled ? 'Keine aktuellen Kursdaten.' : 'Keine Kursdaten angebunden – kein Kurs angezeigt.'}</span>
          ) : null}
          <div className="ent-links fine">
            <a href={`#/timeline?entity=${encodeURIComponent(e.id)}`}>Zeitleiste</a> · <a href={`#/feed?entity=${encodeURIComponent(e.id)}`}>Alle Meldungen</a> ·{' '}
            <select aria-label="Zeitraum" value={days} onChange={(ev) => setParam('days', ev.target.value)}>
              <option value="7">7 Tage</option>
              <option value="30">30 Tage</option>
              <option value="90">90 Tage</option>
            </select>
          </div>
        </div>
      </div>

      <nav className="seg-tabs" aria-label="Bereiche">
        {(
          [
            ['ent-events', 'Ereignisse', data.events.length],
            ['ent-statements', 'Aussagen', data.statements.length],
            ['ent-primary', isOrg ? 'Primärquellen & SEC' : 'Eigene Kanäle', filings.length + official.length],
          ] as [string, string, number][]
        ).map(([id, l, n]) => (
          <button key={id} type="button" onClick={() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
            {l} <span className="count mono">{n}</span>
          </button>
        ))}
      </nav>

      <div className="ent-grid">
        <section id="ent-events" className="ent-sec" aria-label="Jüngste wesentliche Ereignisse">
          <h2 className="sec-h">Jüngste wesentliche Ereignisse</h2>
          <p className="sub">{isOrg ? `${e.name} in der Schlagzeile` : `${e.name} als Sprecher oder Hauptperson`} · sortiert nach letztem neuen Sachverhalt.</p>
          {!data.events.length && <Empty title={`Keine wesentlichen Ereignisse in ${data.days} Tagen.`} />}
          <div className="list">
            {pick(data.events).map((i) => (
              <ClusterRow key={i.id} item={i} selected={i.id === (openId ?? cursor)} onSelect={openCluster} onBookmark={bookmark} compact />
            ))}
          </div>
          {data.mentions.length > 0 && (
            <details className="src-group ent-mentions">
              <summary>
                Weitere Erwähnungen <span className="count">{data.mentions.length}</span>
              </summary>
              <div className="list">
                {pick(data.mentions).map((i) => (
                  <ClusterRow key={i.id} item={i} selected={i.id === (openId ?? cursor)} onSelect={openCluster} onBookmark={bookmark} compact />
                ))}
              </div>
            </details>
          )}
        </section>

        <aside className="ent-aside">
          <section id="ent-statements" className="rail-sec" aria-label="Aussagen">
            <h2 className="sec-h">{isOrg ? 'Aussagen von Personen des Unternehmens' : 'Aussagen'}</h2>
            <StatementList compact items={data.statements} limit={10} empty={isOrg ? 'Keine Aussagen zugeordneter Personen im Zeitraum.' : 'Keine Aussagen im Zeitraum.'} />
          </section>
          <section id="ent-primary" className="rail-sec" aria-label="Primärquellen">
            <h2 className="sec-h">Primärquellen</h2>
            {!filings.length && !official.length && (
              <div className="empty">
                Keine Primärquellen im Datenbestand.{' '}
                {isOrg && !e.cik ? 'Für SEC-Meldungen fehlt eine CIK (nur US-börsennotierte Unternehmen).' : ''}
              </div>
            )}
            {filings.length > 0 && (
              <ul className="filings">
                {filings.map((f) => (
                  <li key={f.id}>
                    <div className="st-head">
                      <strong>SEC 8-K</strong>
                      <span className="mono fine st-time">{fmtDateTime(f.at)}</span>
                    </div>
                    <ul className="sec-items">
                      {f.items.length ? f.items.map((it) => <li key={it.code}>Item {it.code}: {it.label}</li>) : <li>Pflichtmitteilung ohne Item-Angabe</li>}
                    </ul>
                    <div className="fine">
                      {f.docs.length ? (
                        f.docs.slice(0, 3).map((d, i) => (
                          <span key={d.url}>
                            {i > 0 && ' · '}
                            <ExternalLink href={d.url}>{d.label} ↗</ExternalLink>
                          </span>
                        ))
                      ) : (
                        <ExternalLink href={f.url}>EDGAR-Index ↗</ExternalLink>
                      )}
                      {f.clusterId ? (
                        <>
                          {' · '}
                          <button type="button" className="link-btn" onClick={() => openCluster(f.clusterId)}>
                            Ereignis
                          </button>
                        </>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {official.length > 0 && (
              <>
                <h3 className="h3">Eigene Kanäle</h3>
                <ul className="ent-official">
                  {official.map((p) => (
                    <li key={p.id}>
                      <ExternalLink href={p.url}>{p.title}</ExternalLink>
                      <span className="fine">
                        {' '}
                        · {p.source} · {relTime(p.published_at)}
                      </span>
                      {p.cluster_id ? (
                        <>
                          {' '}
                          <button type="button" className="link-btn fine" onClick={() => openCluster(p.cluster_id)}>
                            Einordnung
                          </button>
                        </>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </>
            )}
            <p className="fine">Earnings-Call-Transkripte sind nicht angebunden; Aussagen aus Calls erscheinen nur als Medienwiedergabe.</p>
          </section>
        </aside>
      </div>
    </div>
  );
}
