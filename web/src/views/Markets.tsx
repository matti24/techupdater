import { useEffect, useMemo, useRef } from 'react';
import type { MarketsResponse } from '../types';
import { useApp } from '../App';
import { useData, useRoute, setParam, fmtLong, relTime } from '../util';
import { EventCard } from '../components/EventCard';
import { useClusterList } from '../components/useClusterList';
import { StatementList } from '../components/Statements';
import { Empty } from '../components/bits';
import { PageHead, FilingList } from '../components/Layout';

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
  const highlights = (data?.highlights ?? []).map((h) => byId.get(h.id)!).filter(Boolean).slice(0, 5);
  const hIds = new Set(highlights.map((h) => h.id));
  const events = (data?.events ?? []).map((e) => byId.get(e.id)!).filter(Boolean).filter((e) => kind || !hIds.has(e.id));
  const [lead, ...rest] = highlights;
  const sel = (id: number) => id === (openId ?? cursor);

  return (
    <div className={`view markets tab-${tab}`}>
      <PageHead
        eyebrow="Hauptinfo"
        title="Börse & Aussagen"
        actions={
          <select aria-label="Zeitraum" value={days} onChange={(e) => setParam('days', e.target.value)}>
            <option value="1">24 Stunden</option>
            <option value="3">3 Tage</option>
            <option value="7">7 Tage</option>
            <option value="30">30 Tage</option>
          </select>
        }
      />

      <nav className="seg-tabs" aria-label="Bereiche">
        {(
          [
            ['events', 'Ereignisse', data?.counts.events],
            ['statements', 'Aussagen', data?.counts.statements],
            ['sec', 'SEC', data?.counts.filings],
          ] as [Section, string, number | undefined][]
        ).map(([k, l, n]) => (
          <button key={k} type="button" className={tab === k ? 'on' : ''} aria-current={tab === k ? 'true' : undefined} onClick={() => go(k)}>
            {l} <span className="count mono">{n ?? '…'}</span>
          </button>
        ))}
      </nav>

      <div className="mk-layout">
        <div className="mk-main">
          <section className="mk-highlights" aria-label="Wesentliche Entwicklungen">
            <h2 className="sec-h">
              {data?.highlightsMode === 'recent'
                ? 'Seit deinem Besuch nichts Wesentliches – zuletzt wichtig'
                : data?.firstVisit
                  ? 'Wesentlich in den letzten 48 Stunden'
                  : `Wesentlich seit ${fmtLong(data?.since ?? null)}`}
              <span className="sec-h-note" title="Gewichtet nach Ereignistyp, beobachteten Unternehmen und Beleglage – nicht nach Artikelmenge">
                {' '}
                · höchstens 5
              </span>
            </h2>
            {!data && <div className="ecard skeleton-row" style={{ height: 160 }} />}
            {data && !lead && <Empty title="Keine wesentlichen Ereignisse in den letzten 48 Stunden.">Alle Ereignisse stehen unten in der Liste.</Empty>}
            {lead && <EventCard item={lead} variant="lead" rank={1} selected={sel(lead.id)} onSelect={openCluster} onBookmark={bookmark} />}
            {rest.length > 0 && (
              <div className="ess-list">
                {rest.map((i, n) => (
                  <EventCard key={i.id} item={i} variant="item" rank={n + 2} selected={sel(i.id)} onSelect={openCluster} onBookmark={bookmark} />
                ))}
              </div>
            )}
          </section>

          {st && (
            <div className="status-line" role="status">
              <span className={`led ${st.problems.some((p) => p.connection === 'error') ? 'led-warn' : 'led-ok'}`} />
              <span>
                {st.running ? `Aktualisierung läuft (${st.phase})` : `Abruf ${relTime(st.lastSuccessAt)}`} · {st.sourcesOk}/{st.sourcesTotal} Quellen
              </span>
              {st.problems
                .filter((p) => p.connection === 'error')
                .slice(0, 2)
                .map((p) => (
                  <span key={p.id} className="status-problem" title={p.message}>
                    {p.name}: {p.message.split(' – ')[0]}
                  </span>
                ))}
              <span>
                X {st.xConnected ? 'verbunden' : <a href="#/sources">nicht verbunden</a>}
              </span>
              <span>Kurse {st.quotes.enabled ? st.quotes.provider : 'nicht angebunden'}</span>
            </div>
          )}

          <section ref={refs.events} className="mk-sec mk-events" aria-label="Ereignisse">
            <div className="sec-row">
              <h2 className="sec-h">{kind ? KINDS.find(([k]) => k === kind)?.[1] : 'Alle Ereignisse'}</h2>
              <span className="fine">{events.length} im Zeitraum</span>
            </div>
            <div className="chips" role="group" aria-label="Ereignistyp">
              {KINDS.map(([k, l]) => {
                const n = k ? data?.kindCounts[l] : data?.counts.events;
                if (k && !n && kind !== k) return null;
                return (
                  <button key={k} type="button" className={`chip ${kind === k ? 'on' : ''}`} aria-pressed={kind === k} onClick={() => setParam('kind', k || undefined)}>
                    {l} {n !== undefined && <span className="mono count">{n}</span>}
                  </button>
                );
              })}
            </div>
            {data && !events.length && <Empty title="Keine Ereignisse für diesen Filter">{!data.topicEnabled && 'Das Thema „Börse & Märkte“ ist deaktiviert.'}</Empty>}
            <div className="mk-list">
              {events.map((i) => (
                <EventCard key={i.id} item={i} variant="dense" selected={sel(i.id)} onSelect={openCluster} onBookmark={bookmark} />
              ))}
            </div>
          </section>
        </div>

        <aside className="mk-side rail" aria-label="Aussagen und SEC">
          <section ref={refs.statements} className="rail-sec mk-statements" aria-label="Aussagen">
            <div className="rail-head">
              <h2 className="sec-h">Aussagen</h2>
              <label className="check fine">
                <input type="checkbox" checked={allPersons} onChange={(e) => setParam('allpersons', e.target.checked ? '1' : undefined)} /> auch nicht beobachtete
              </label>
            </div>
            <StatementList compact items={data?.statements ?? []} limit={25} empty="Keine Aussagen beobachteter Personen im Zeitraum." />
          </section>
          <section ref={refs.sec} className="rail-sec mk-sec-filings" aria-label="SEC-Pflichtmitteilungen">
            <div className="rail-head">
              <h2 className="sec-h">SEC-Pflichtmitteilungen (8-K)</h2>
            </div>
            <FilingList filings={data?.filings ?? []} empty="Keine 8-K der Watchlist-Unternehmen im Zeitraum." />
          </section>
        </aside>
      </div>
    </div>
  );
}
