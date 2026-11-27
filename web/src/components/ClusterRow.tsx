import { memo } from 'react';
import type { ClusterItem } from '../types';
import { ClaimBadge, VerificationBadge, ReasonList } from './bits';
import { evidenceTone, entityHref, CompanyChip } from './EventCard';
import { fmtDate, relTime } from '../util';

interface Props {
  item: ClusterItem;
  selected: boolean;
  onSelect: (id: number) => void;
  onBookmark: (id: number, on: boolean) => void;
  compact?: boolean;
}

export const ClusterRow = memo(function ClusterRow({ item, selected, onSelect, onBookmark, compact }: Props) {
  const unread = !item.read || item.changedSinceRead;
  const when = item.eventDate ?? item.lastUpdatedAt;
  const pubs = item.publishers.slice(0, 2).join(', ') + (item.publishers.length > 2 ? ` +${item.publishers.length - 2}` : '');
  return (
    <article
      className={`row ${selected ? 'is-selected' : ''} ${unread ? 'is-unread' : 'is-read'} tier-row-${item.relevance.tier}`}
      data-cluster-id={item.id}
      aria-current={selected ? 'true' : undefined}
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest('a,button')) onSelect(item.id);
      }}
    >
      <div className="row-main">
        <div className="row-top">
          <ClaimBadge claim={item.claimType} />
          {item.evidence ? (
            <span className={`ev-label ${evidenceTone(item.evidence.level)}`} title={item.evidence.detail}>
              {item.evidence.label}
            </span>
          ) : (
            <VerificationBadge v={item.verification} />
          )}
          {item.isNew && <span className="flag flag-new">Neu</span>}
          {item.updatedSince && <span className="flag flag-upd">Neue Infos</span>}
          {item.changedSinceRead && !item.isNew && <span className="flag flag-upd">Seit Lesen ergänzt</span>}
          {item.hasDiscussion && <span className="flag flag-disc">Diskussion</span>}
          <span className="row-time mono" title={`Ereignis/Veröffentlichung: ${fmtDate(when)} · zuletzt ergänzt ${relTime(item.lastUpdatedAt)}`}>
            {item.eventDate && Date.parse(item.lastUpdatedAt) - Date.parse(item.eventDate) > 36 * 3600_000 ? (
              <>
                <span className="row-event">Ereignis {fmtDate(item.eventDate).slice(0, 6)}</span> · aktiv {relTime(item.lastUpdatedAt)}
              </>
            ) : (
              relTime(when)
            )}
          </span>
        </div>
        <h3 className="row-title">
          <button type="button" className="row-open" onClick={() => onSelect(item.id)} aria-label={`${item.title} – Details öffnen`}>
            {unread && <span className="dot" aria-label="ungelesen" />}
            {item.title}
          </button>
        </h3>
        {!compact && item.summary && (
          <p className="row-summary">
            {item.summaryKind === 'source_excerpt' && <span className="src-mark" title="Auszug aus der Quelle, nicht KI-generiert">Auszug</span>}
            {item.summary}
          </p>
        )}
        <div className="row-meta">
          {item.market && (item.market.labels.length > 0 || item.market.tickers.length > 0 || item.market.companies.length > 0) && (
            <span className="mkt">
              {item.market.labels.map((l) => (
                <span key={l} className="mkt-kind">
                  {l}
                </span>
              ))}
              {item.market.companies.slice(0, 3).map((co) => (
                <CompanyChip key={co.id} c={co} />
              ))}
              {item.market.tickers
                .filter((t) => !item.market!.companies.some((co) => co.ticker === t))
                .slice(0, 3)
                .map((t) => (
                  <a key={t} className="ticker mono" href={entityHref(t)} onClick={(e) => e.stopPropagation()}>
                    {t}
                  </a>
                ))}
            </span>
          )}
          {!item.market?.companies.length &&
            item.entities
              .filter((e) => e.watched)
              .slice(0, 3)
              .map((e) => (
                <a key={e.id} className={`who ${e.type === 'person' ? 'person' : ''}`} href={entityHref(e.id)} onClick={(ev) => ev.stopPropagation()}>
                  {e.name}
                </a>
              ))}
          {item.market?.speakers.slice(0, 2).map((s) => (
            <span key={s.id} className={`speaker speaker-${s.origin}`} title={s.origin === 'own' ? 'Eigene Aussage über verifizierten Kanal' : 'Aussage laut Medienbericht – Original nicht geprüft'}>
              „{s.name}“ {s.origin === 'own' ? '✓' : s.viaX ? '· X, laut Medien' : '· laut Medien'}
            </span>
          ))}
          <span className="mono">{pubs}</span>
          {item.postCount > 1 && <span>{item.postCount} Quellen</span>}
          {item.hn && <span title="Hacker-News-Diskussion">HN {item.hn.comments} Komm.</span>}
          {item.topics.slice(0, 3).map((t) => (
            <span key={t.id} className="topic-tag">
              {t.name}
            </span>
          ))}
          {!compact && <ReasonList reasons={item.relevance.reasons} dense />}
        </div>
      </div>
      <button
        type="button"
        className={`star ${item.bookmarked ? 'on' : ''}`}
        aria-pressed={item.bookmarked}
        aria-label={item.bookmarked ? 'Lesezeichen entfernen' : 'Lesezeichen setzen'}
        title="Lesezeichen (b)"
        onClick={() => onBookmark(item.id, !item.bookmarked)}
      >
        {item.bookmarked ? '★' : '☆'}
      </button>
    </article>
  );
});
