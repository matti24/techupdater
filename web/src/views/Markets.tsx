import { useMemo } from 'react';
import type { ClusterItem, Statement } from '../types';
import { useApp } from '../App';
import { useData, useRoute, setParam, fmtDateTime } from '../util';
import { ClusterRow } from '../components/ClusterRow';
import { useClusterList } from '../components/useClusterList';
import { StatementList } from '../components/Statements';
import { Empty, ExternalLink } from '../components/bits';

interface Markets {
  days: number;
  events: ClusterItem[];
  statements: Statement[];
  filings: { id: number; clusterId: number | null; title: string; url: string; at: string; company: string; ticker: string | null; items: string[]; kinds: string[] }[];
  xConnected: boolean;
  topicEnabled: boolean;
}

const KINDS: [string, string][] = [
  ['', 'Alle Ereignisse'],
  ['merger', 'Fusion/Übernahme'],
  ['earnings', 'Quartalszahlen'],
  ['guidance', 'Prognose'],
  ['ipo', 'Börsengang'],
  ['regulation', 'Regulierung/Recht'],
  ['leadership', 'Führungswechsel'],
  ['stock_move', 'Kursbewegung'],
  ['funding', 'Finanzierung'],
  ['macro', 'Makro/Zinsen'],
];

export function MarketsView() {
  const route = useRoute();
  const { openCluster, openId, refreshKey } = useApp();
  const days = route.params.get('days') ?? '7';
  const kind = route.params.get('kind') ?? '';
  const all = route.params.get('allpersons') === '1';
  const { data, error } = useData<Markets>(`/api/markets?days=${days}${kind ? `&kind=${kind}` : ''}${all ? '&all=1' : ''}`, [refreshKey]);
  const events = useMemo(() => data?.events ?? [], [data]);
  const { items, cursor, bookmark } = useClusterList(events);
  const byPerson = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of data?.statements ?? []) m.set(s.name, (m.get(s.name) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [data]);

  return (
    <div className="view markets">
      <div className="view-head">
        <div>
          <div className="eyebrow">Hauptinfo</div>
          <h1>Börse &amp; Aussagen</h1>
          <p className="sub">Marktbewegende Ereignisse (Fusionen, Zahlen, Prognosen, Börsengänge, Regulierung), Aussagen von Tech- und Börsen-Entscheidern und Pflichtmitteilungen bei der SEC – jeweils mit Herkunft und Beleglage.</p>
        </div>
      </div>
      {data && !data.xConnected && (
        <div className="health">
          <div className="health-h">Hinweis zu X</div>
          X ist nicht verbunden. Aussagen, die zuerst auf X gemacht werden (z. B. von Elon Musk), erscheinen hier nur, wenn Medien darüber berichten – gekennzeichnet als „laut Medienbericht · Original nicht geprüft“. Mit einem X-API-Token werden die Posts verifizierter Accounts direkt gelesen.{' '}
          <a href="#/sources">Einrichtung</a>
        </div>
      )}
      {error && <div className="error-box">{error}</div>}
      <div className="toolbar">
        <div className="seg" role="group" aria-label="Ereignistyp">
          {KINDS.map(([k, l]) => (
            <button key={k} type="button" className={kind === k ? 'on' : ''} onClick={() => setParam('kind', k || undefined)}>
              {l}
            </button>
          ))}
        </div>
        <select aria-label="Zeitraum" value={days} onChange={(e) => setParam('days', e.target.value)}>
          <option value="1">24 Stunden</option>
          <option value="3">3 Tage</option>
          <option value="7">7 Tage</option>
          <option value="30">30 Tage</option>
        </select>
      </div>

      <div className="markets-grid">
        <section>
          <h2 className="sec-h">Marktbewegende Ereignisse</h2>
          {data && !items.length && <Empty title="Keine Marktereignisse im Zeitraum">{!data.topicEnabled && 'Das Thema „Börse & Märkte“ ist deaktiviert.'}</Empty>}
          <div className="list">
            {items.map((i) => (
              <ClusterRow key={i.id} item={i} selected={i.id === (openId ?? cursor)} onSelect={openCluster} onBookmark={bookmark} />
            ))}
          </div>
        </section>
        <aside>
          <h2 className="sec-h">Aussagen von Personen</h2>
          <div className="fine person-counts">
            {byPerson.slice(0, 8).map(([n, c]) => (
              <span key={n}>
                {n} <span className="mono">{c}</span>
              </span>
            ))}
            <label className="check">
              <input type="checkbox" checked={all} onChange={(e) => setParam('allpersons', e.target.checked ? '1' : undefined)} /> auch nicht beobachtete
            </label>
          </div>
          <StatementList items={data?.statements ?? []} empty="Keine Aussagen beobachteter Personen im Zeitraum." />
          <h2 className="sec-h">SEC-Pflichtmitteilungen (8-K)</h2>
          {data && !data.filings.length && <div className="empty">Keine 8-K der Watchlist-Unternehmen im Zeitraum.</div>}
          <ul className="filings">
            {(data?.filings ?? []).map((f) => (
              <li key={f.id}>
                <div className="st-head">
                  <strong>{f.company}</strong>
                  {f.ticker && <span className="ticker mono">{f.ticker}</span>}
                  <span className="mono fine st-time">{fmtDateTime(f.at)}</span>
                </div>
                <div className="fine">{f.title.split(': ').slice(1).join(': ') || 'Pflichtmitteilung'}</div>
                <div className="fine">
                  <ExternalLink href={f.url}>Einreichung bei der SEC ↗</ExternalLink>
                  {f.clusterId ? (
                    <>
                      {' · '}
                      <button type="button" className="link-btn" onClick={() => openCluster(f.clusterId)}>
                        Meldung öffnen
                      </button>
                    </>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </aside>
      </div>
    </div>
  );
}
