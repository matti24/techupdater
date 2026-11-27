import type { StatementGroup } from '../types';
import { useApp } from '../App';
import { fmtDateTime } from '../util';
import { ExternalLink } from './bits';
import { entityHref } from './EventCard';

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

/** One entry per remark: several reports about the same remark (same speaker, same quote or claim) are bundled. */
export function StatementList({ items, empty, limit, compact }: { items: StatementGroup[]; empty?: string; limit?: number; compact?: boolean }) {
  const { openCluster } = useApp();
  if (!items.length) return <div className="empty">{empty ?? 'Keine Aussagen im Zeitraum.'}</div>;
  if (compact)
    return (
      <ul className="statements compact-list">
        {items.slice(0, limit ?? items.length).map((s) => {
          const own = s.origin === 'own';
          const outlets = new Set(s.reports.map((r) => r.publisher)).size;
          return (
            <li key={s.key}>
              <button type="button" className="st-claim-btn" onClick={() => openCluster(s.clusterId)} title={`Zum Ereignis: ${s.clusterTitle}`}>
                {own && s.quote ? `„${s.quote}“` : s.claim}
              </button>
              <div className="st-head">
                {s.entityId ? (
                  <a className="st-name" href={entityHref(s.entityId)}>
                    {s.name}
                  </a>
                ) : (
                  <strong className="st-name">{s.name}</strong>
                )}
                {s.role && <span className="fine">{s.role}</span>}
              </div>
              <div className="fine st-meta">
                <span>
                  {s.dateKind === 'statement' ? 'Aussage' : 'Bericht'} {fmtDateTime(s.firstAt)}
                </span>
                <span className={own ? 'st-ev-own' : 'st-ev-reported'}>{own ? 'Original' : `Medienwiedergabe · ${outlets} ${outlets === 1 ? 'Medium' : 'Medien'}`}</span>
                {s.best?.url && (
                  <ExternalLink href={s.best.url} className="best-ev">
                    Beleg ↗
                  </ExternalLink>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    );
  return (
    <ul className="statements">
      {items.slice(0, limit ?? items.length).map((s) => {
        const pubs = [...new Set(s.reports.map((r) => r.publisher))];
        const own = s.origin === 'own';
        return (
          <li key={s.key} className={s.commentary ? 'is-commentary' : ''}>
            {own && s.quote ? (
              <blockquote className="st-quote">„{s.quote}“</blockquote>
            ) : (
              <div className="st-claim">
                <span className="st-claim-kind">Kurzfassung laut Medienbericht:</span> {s.claim}
              </div>
            )}
            <div className="st-head">
              {s.entityId ? (
                <a className="st-name" href={entityHref(s.entityId)}>
                  {s.name}
                </a>
              ) : (
                <strong className="st-name" title="Nicht auf der Watchlist – Identität nicht geprüft, Name aus der Schlagzeile">
                  {s.name}
                </strong>
              )}
              <span className="fine">{s.role || 'Rolle nicht hinterlegt'}</span>
              {s.occasion && <span className="fine">· {s.occasion}</span>}
            </div>
            <div className="fine st-meta">
              <span className="mono">
                {s.dateKind === 'statement' ? 'Aussage vom' : 'Bericht vom'} {fmtDateTime(s.firstAt)}
              </span>
              {own && (
                <>
                  {' · '}
                  <OriginBadge origin={s.origin} viaX={s.viaX} />
                </>
              )}
              {!own && s.viaX && <span> · X-Post laut Medienbericht</span>}
            </div>
            <div className="fine st-reports">
              <span className={own ? '' : 'st-ev-reported'} title={pubs.join(', ')}>
                {s.evidence}
              </span>
              {s.reports.length > 1 && ` (${pubs.slice(0, 3).join(', ')}${pubs.length > 3 ? ` +${pubs.length - 3}` : ''})`}
              {s.best?.url && (
                <>
                  {' · '}
                  <ExternalLink href={s.best.url} className="best-ev">
                    {s.best.label} ↗
                  </ExternalLink>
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
