import type { StatementGroup } from '../types';
import { useApp } from '../App';
import { fmtDateTime } from '../util';
import { ExternalLink } from './bits';

export function OriginBadge({ origin, viaX }: { origin: 'own' | 'reported'; viaX: boolean }) {
  if (origin === 'own')
    return (
      <span className="origin origin-own" title="Direkt aus dem verifizierten eigenen Kanal der Person abgerufen">
        ✓ Original{viaX ? ' (X)' : ''}
      </span>
    );
  return (
    <span className="origin origin-reported" title="Ein Medium gibt die Aussage wieder. Das Original wurde nicht abgerufen und ist daher nicht geprüft.">
      {viaX ? 'X-Post ' : ''}laut Medienbericht · Original nicht geprüft
    </span>
  );
}

/** One entry per speaker and event; several reports about the same remark are bundled. */
export function StatementList({ items, empty, limit }: { items: StatementGroup[]; empty?: string; limit?: number }) {
  const { openCluster } = useApp();
  if (!items.length) return <div className="empty">{empty ?? 'Keine Aussagen im Zeitraum.'}</div>;
  return (
    <ul className="statements">
      {items.slice(0, limit ?? items.length).map((s) => {
        const pubs = [...new Set(s.reports.map((r) => r.publisher))];
        return (
          <li key={s.key}>
            <div className="st-head">
              <strong className="st-name">{s.name}</strong>
              {s.role ? <span className="fine">{s.role}</span> : <span className="fine">Rolle nicht hinterlegt</span>}
              <span className="mono fine st-time">{fmtDateTime(s.firstAt)}</span>
            </div>
            <OriginBadge origin={s.origin} viaX={s.viaX} />
            {s.origin === 'own' && s.quote ? (
              <blockquote className="st-quote">
                „{s.quote}“ {s.url && <ExternalLink href={s.url}>Original ↗</ExternalLink>}
              </blockquote>
            ) : (
              <div className="st-context">
                <span className="fine">Kontext laut Schlagzeile:</span> {s.context}
              </div>
            )}
            {s.about.length > 0 && <div className="fine">Spricht über: {s.about.join(', ')}</div>}
            <div className="fine st-reports">
              {s.reports.length > 1 ? `${s.reports.length} Berichte` : 'Quelle'}: {pubs.slice(0, 4).join(', ')}
              {pubs.length > 4 ? ` +${pubs.length - 4}` : ''}
              {s.reports[0] && (
                <>
                  {' · '}
                  <ExternalLink href={s.reports[0].url}>Erster Bericht ↗</ExternalLink>
                </>
              )}
            </div>
            <button type="button" className="link-btn st-event" onClick={() => openCluster(s.clusterId)}>
              Zum Ereignis: {s.clusterTitle}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
