import { useEffect, useMemo, useRef } from 'react';
import type { MarketsResponse } from '../types';
import { useApp } from '../App';
import { useData, useRoute, setParam, fmtDateTime, fmtLong, relTime } from '../util';
import { EventCard, entityHref } from '../components/EventCard';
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
  ['rating', 'Rating/Bonität'],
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


  // Direct links like #/markets?tab=sec land at that section once the data is there.
  const landed = useRef(false);
  useEffect(() => {
    if (!data || landed.current) return;
    landed.current = true;
    if (tab !== 'events') setTimeout(() => refs[tab]?.current?.scrollIntoView({ block: 'start' }), 60);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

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
        <nav className="mk-jumps" aria-label="Springe zu">
          {(
            [
              ['events', 'Ereignisse', data?.counts.events],
              ['statements', 'Aussagen', data?.counts.statements],
              ['sec', 'SEC', data?.counts.filings],
            ] as [Section, string, number | undefined][]
          ).map(([k, l, n]) => (
            <button key={k} type="button" onClick={() => go(k)}>
              {l} <span className="count mono">{n ?? '…'}</span>
            </button>
          ))}
        </nav>
      </div>

      <section className="mk-highlights" aria-label="Wesentliche Entwicklungen">
        <h2 className="sec-h">
          {data?.highlightsMode === 'recent'
            ? 'Seit deinem letzten Besuch nichts Wesentliches – zuletzt wichtig (48 Std.)'
            : data?.firstVisit
              ? 'Wesentlich in den letzten 48 Stunden'
              : `Wesentlich seit deinem letzten Besuch (${fmtLong(data?.since ?? null)})`}
          <span className="fine sec-h-note"> · höchstens 5, nach Ereignistyp, Watchlist und Beleglage – nicht nach Artikelmenge</span>
        </h2>
        {!data && <div className="ecard skeleton-row" />}
        {data && !highlights.length && <Empty title="Keine wesentlichen Ereignisse in den letzten 48 Stunden.">Alle Ereignisse stehen unten in der Liste.</Empty>}
        <div className="mk-hgrid">
          {highlights.slice(0, 5).map((i) => (
            <EventCard key={i.id} item={i} selected={i.id === (openId ?? cursor)} onSelect={openCluster} onBookmark={bookmark} />
          ))}
        </div>
      </section>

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
                    {f.entityId ? (
                      <a className="st-name" href={entityHref(f.entityId)}>
                        {f.company}
                      </a>
                    ) : (
                      <strong>{f.company}</strong>
                    )}
                    {f.ticker && <span className="ticker mono">{f.ticker}</span>}
                    <span className="mono fine st-time">{fmtDateTime(f.at)}</span>
                  </div>
                  <ul className="sec-items">
                    {f.items.length ? f.items.map((it) => <li key={it.code}>Item {it.code}: {it.label}</li>) : <li>Pflichtmitteilung ohne Item-Angabe</li>}
                  </ul>
                  <div className="fine">
                    {f.docs?.length ? (
                      f.docs.slice(0, 3).map((d, i) => (
                        <span key={d.url}>
                          {i > 0 && ' · '}
                          <ExternalLink href={d.url}>{d.label} ↗</ExternalLink>
                        </span>
                      ))
                    ) : (
                      <ExternalLink href={f.url}>Einreichung bei der SEC (Index) ↗</ExternalLink>
                    )}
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
