import { useMemo, useRef, useState } from 'react';
import type { MarketsResponse } from '../types';
import { useApp } from '../App';
import { useData, useRoute, setParam, fmtDateTime, fmtLong, relTime } from '../util';
import { EventCard } from '../components/EventCard';
import { useClusterList } from '../components/useClusterList';
import { StatementList } from '../components/Statements';
import { Empty, ExternalLink } from '../components/bits';

const KINDS: [string, string][] = [
  ['', 'Alle'],
  ['merger', 'Fusion/Übernahme'],
  ['earnings', 'Quartalszahlen'],
  ['guidance', 'Prognose'],
  ['ipo', 'Börsengang'],
  ['regulation', 'Regulierung/Recht'],
  ['leadership', 'Führungswechsel'],
  ['investment', 'Investition'],
  ['funding', 'Finanzierung/Bewertung'],
  ['product', 'Produktentscheidung'],
  ['stock_move', 'Kursbewegung'],
  ['macro', 'Makro/Zinsen'],
];

type Section = 'events' | 'statements' | 'sec';

export function MarketsView() {
  const route = useRoute();
  const { openCluster, openId, refreshKey } = useApp();
  const days = route.params.get('days') ?? '7';
  const kind = route.params.get('kind') ?? '';
  const allPersons = route.params.get('allpersons') === '1';
  const tab = (route.params.get('tab') as Section) || 'events';
  const { data, error } = useData<MarketsResponse>(`/api/markets?days=${days}${kind ? `&kind=${kind}` : ''}${allPersons ? '&all=1' : ''}`, [refreshKey]);
  const combined = useMemo(() => {
    if (!data) return [];
    const seen = new Set<number>();
    return [...data.highlights, ...data.events].filter((i) => (seen.has(i.id) ? false : (seen.add(i.id), true)));
  }, [data]);
  const { items, cursor, bookmark } = useClusterList(combined);
  const byId = new Map(items.map((i) => [i.id, i]));
  const refs = { events: useRef<HTMLElement>(null), statements: useRef<HTMLElement>(null), sec: useRef<HTMLElement>(null) };
  const [showAllHighlights, setShowAllHighlights] = useState(false);

  const go = (s: Section) => {
    setParam('tab', s === 'events' ? undefined : s);
    setTimeout(() => refs[s].current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 30);
  };

  if (error) return <div className="view"><div className="error-box">Börsendaten konnten nicht geladen werden: {error}</div></div>;
  const st = data?.status;
  const highlights = (data?.highlights ?? []).map((h) => byId.get(h.id)!).filter(Boolean);
  const events = (data?.events ?? []).map((e) => byId.get(e.id)!).filter(Boolean);

  return (
    <div className={`view markets tab-${tab}`}>
      <div className="mk-head">
        <div>
          <div className="eyebrow">Hauptinfo</div>
          <h1>Börse &amp; Aussagen</h1>
        </div>
        {st && (
          <div className="mk-status" role="status">
            <span className={`led ${st.problems.some((p) => p.connection === 'error') ? 'led-warn' : 'led-ok'}`} />
            <span>
              {st.running ? `Aktualisierung läuft (${st.phase})` : `Letzter erfolgreicher Abruf ${relTime(st.lastSuccessAt)}`} · {st.sourcesOk}/{st.sourcesTotal} Quellen ok
            </span>
            {st.problems
              .filter((p) => p.connection === 'error')
              .slice(0, 2)
              .map((p) => (
                <span key={p.id} className="mk-problem" title={p.message}>
                  {p.name}: {p.message.split(' – ')[0]}
                </span>
              ))}
            <span className="mk-flag">
              X: {st.xConnected ? 'verbunden' : 'nicht verbunden'}
              {!st.xConnected && (
                <>
                  {' '}
                  (<a href="#/sources">einrichten</a>)
                </>
              )}
            </span>
            <span className="mk-flag">Kurse: {st.quotes.enabled ? st.quotes.provider : 'keine Kursdaten'}</span>
          </div>
        )}
      </div>

      <section className="mk-highlights" aria-label="Seit dem letzten Besuch">
        <h2 className="sec-h">
          {data?.firstVisit ? 'Wichtig in den letzten 48 Stunden' : `Seit deinem letzten Besuch (${fmtLong(data?.since ?? null)})`}
        </h2>
        {!data && <div className="ecard skeleton-row" />}
        {data && !highlights.length && <Empty title="Keine neuen oder wesentlich aktualisierten Ereignisse seit deinem letzten Besuch.">Ältere Ereignisse stehen unten in der Liste.</Empty>}
        <div className="mk-hgrid">
          {(showAllHighlights ? highlights : highlights.slice(0, 4)).map((i) => (
            <EventCard key={i.id} item={i} selected={i.id === (openId ?? cursor)} onSelect={openCluster} onBookmark={bookmark} />
          ))}
        </div>
        {highlights.length > 4 && !showAllHighlights && (
          <button type="button" className="link-btn" onClick={() => setShowAllHighlights(true)}>
            {highlights.length - 4} weitere neue Ereignisse
          </button>
        )}
      </section>

      <nav className="mk-tabs" aria-label="Bereiche">
        {(
          [
            ['events', 'Ereignisse', data?.counts.events],
            ['statements', 'Aussagen', data?.counts.statements],
            ['sec', 'SEC', data?.counts.filings],
          ] as [Section, string, number | undefined][]
        ).map(([k, l, n]) => (
          <button key={k} type="button" className={tab === k ? 'on' : ''} aria-current={tab === k ? 'true' : undefined} onClick={() => go(k)}>
            {l} <span className="count">{n ?? '…'}</span>
          </button>
        ))}
        <select aria-label="Zeitraum" value={days} onChange={(e) => setParam('days', e.target.value)}>
          <option value="1">24 Stunden</option>
          <option value="3">3 Tage</option>
          <option value="7">7 Tage</option>
          <option value="30">30 Tage</option>
        </select>
      </nav>

      <div className="mk-grid">
        <section ref={refs.events} className="mk-sec mk-events" aria-label="Ereignisse">
          <div className="mk-sec-head">
            <h2 className="sec-h">Ereignisse</h2>
            <span className="fine">{events.length} im Zeitraum</span>
          </div>
          <div className="chips" role="group" aria-label="Ereignistyp">
            {KINDS.map(([k, l]) => {
              const n = k ? data?.kindCounts[l] : data?.counts.events;
              if (k && !n && kind !== k) return null;
              return (
                <button key={k} type="button" className={`chip ${kind === k ? 'on' : ''}`} aria-pressed={kind === k} onClick={() => setParam('kind', k || undefined)}>
                  {l} {n !== undefined && <span className="mono fine">{n}</span>}
                </button>
              );
            })}
          </div>
          {data && !events.length && <Empty title="Keine Ereignisse für diesen Filter">{!data.topicEnabled && 'Das Thema „Börse & Märkte“ ist deaktiviert.'}</Empty>}
          <div className="mk-list">
            {events.map((i) => (
              <EventCard key={i.id} item={i} selected={i.id === (openId ?? cursor)} onSelect={openCluster} onBookmark={bookmark} dense />
            ))}
          </div>
        </section>

        <aside className="mk-side">
          <section ref={refs.statements} className="mk-sec mk-statements" aria-label="Aussagen">
            <div className="mk-sec-head">
              <h2 className="sec-h">Aussagen</h2>
              <label className="check fine">
                <input type="checkbox" checked={allPersons} onChange={(e) => setParam('allpersons', e.target.checked ? '1' : undefined)} /> auch nicht beobachtete Personen
              </label>
            </div>
            <StatementList items={data?.statements ?? []} limit={20} empty="Keine Aussagen beobachteter Personen im Zeitraum." />
          </section>
          <section ref={refs.sec} className="mk-sec mk-sec-filings" aria-label="SEC-Pflichtmitteilungen">
            <div className="mk-sec-head">
              <h2 className="sec-h">SEC-Pflichtmitteilungen (8-K)</h2>
            </div>
            {data && !data.filings.length && <div className="empty">Keine 8-K der Watchlist-Unternehmen im Zeitraum.</div>}
            <ul className="filings">
              {(data?.filings ?? []).map((f) => (
                <li key={f.id}>
                  <div className="st-head">
                    <strong>{f.company}</strong>
                    {f.ticker && <span className="ticker mono">{f.ticker}</span>}
                    <span className="mono fine st-time">{fmtDateTime(f.at)}</span>
                  </div>
                  <ul className="sec-items">
                    {f.items.length ? f.items.map((it) => <li key={it.code}>Item {it.code}: {it.label}</li>) : <li>Pflichtmitteilung ohne Item-Angabe</li>}
                  </ul>
                  <div className="fine">
                    <ExternalLink href={f.url}>Einreichung bei der SEC ↗</ExternalLink>
                    {f.clusterId ? (
                      <>
                        {' · '}
                        <button type="button" className="link-btn" onClick={() => openCluster(f.clusterId)}>
                          Details
                        </button>
                      </>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        </aside>
      </div>
    </div>
  );
}
