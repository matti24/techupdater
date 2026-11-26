import type { Statement } from '../types';
import { useApp } from '../App';
import { fmtDateTime } from '../util';

export function OriginBadge({ origin, viaX }: { origin: 'own' | 'reported'; viaX: boolean }) {
  if (origin === 'own')
    return (
      <span className="origin origin-own" title="Direkt aus dem verifizierten eigenen Kanal der Person abgerufen">
        ✓ eigener Kanal{viaX ? ' (X)' : ''}
      </span>
    );
  return (
    <span className="origin origin-reported" title="Ein Medium gibt die Aussage wieder. Das Original wurde nicht abgerufen und ist daher nicht geprüft.">
      {viaX ? 'X-Post laut Medienbericht' : 'laut Medienbericht'} · Original nicht geprüft
    </span>
  );
}

export function StatementList({ items, empty }: { items: Statement[]; empty?: string }) {
  const { openCluster } = useApp();
  if (!items.length) return <div className="empty">{empty ?? 'Keine Aussagen im Zeitraum.'}</div>;
  return (
    <ul className="statements">
      {items.map((s) => (
        <li key={`${s.entityId}-${s.postId}-${s.origin}`}>
          <div className="st-head">
            <strong className="st-name">{s.name}</strong>
            <OriginBadge origin={s.origin} viaX={s.viaX} />
            <span className="mono fine st-time">{fmtDateTime(s.at)}</span>
          </div>
          <button type="button" className="link-btn st-title" onClick={() => s.clusterId && openCluster(s.clusterId)}>
            {s.title}
          </button>
          <div className="fine">Quelle: {s.publisher}</div>
        </li>
      ))}
    </ul>
  );
}
