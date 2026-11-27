import { memo } from 'react';
import type { ClusterItem } from '../types';
import { CLAIM_HINT } from './bits';
import { entityHref, CompanyChip, EvidenceTag } from './EventCard';
import { fmtDate, relTime } from '../util';

interface Props {
  item: ClusterItem;
  selected: boolean;
  onSelect: (id: number) => void;
  onBookmark: (id: number, on: boolean) => void;
  compact?: boolean;
}

/** Compact, scannable list row (Hacker News pattern): headline first, then one line of meta data. */
export const ClusterRow = memo(function ClusterRow({ item, selected, onSelect, onBookmark, compact }: Props) {
  const unread = !item.read || item.changedSinceRead;
  const m = item.market;
  const kicker = m?.labels?.length ? m.labels.slice(0, 2).join(' · ') : item.claimLabel;
  const companies = m?.companies ?? [];
  const pubs = item.publishers.slice(0, 2).join(', ') + (item.publishers.length > 2 ? ` +${item.publishers.length - 2}` : '');
  const eventOld = item.eventDate && Date.parse(item.lastUpdatedAt) - Date.parse(item.eventDate) > 36 * 3600_000;
  return (
    <article
      className={`row ${selected ? 'is-selected' : ''} ${unread ? 'is-unread' : 'is-read'}`}
      data-cluster-id={item.id}
      aria-current={selected ? 'true' : undefined}
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest('a,button')) onSelect(item.id);
      }}
    >
      <div className="row-main">
        <h3 className="row-title">
          <button type="button" className="row-open" onClick={() => onSelect(item.id)} aria-label={`${item.title} – Details öffnen`}>
            {unread && <span className="dot" aria-label="ungelesen" />}
            {item.title}
          </button>
        </h3>
        {!compact && item.summary && (
          <p className="row-summary">
            {item.summaryKind === 'source_excerpt' && (
              <span className="src-mark" title="Wörtlicher Auszug aus der Quelle, nicht KI-generiert">
                Auszug
              </span>
            )}
            {item.summary}
          </p>
        )}
        <div className="row-meta">
          <span className="kicker" title={CLAIM_HINT[item.claimType]}>
            {kicker}
          </span>
          {item.isNew && <span className="flag flag-new">Neu</span>}
          {item.updatedSince && <span className="flag flag-upd">Neue Fakten</span>}
          {item.changedSinceRead && !item.isNew && !item.updatedSince && <span className="flag flag-upd">Seit Lesen ergänzt</span>}
          {item.hasDiscussion && <span className="flag flag-disc">Diskussion</span>}
          {companies.slice(0, 3).map((c) => (
            <CompanyChip key={c.id} c={c} />
          ))}
          {!companies.length &&
            item.entities
              .filter((e) => e.watched)
              .slice(0, 2)
              .map((e) => (
                <a key={e.id} className="who" href={entityHref(e.id)} onClick={(ev) => ev.stopPropagation()}>
                  {e.name}
                </a>
              ))}
          <EvidenceTag item={item} />
          <span className="row-src">
            {pubs}
            {item.postCount > 1 ? ` · ${item.postCount} Quellen` : ''}
          </span>
          {item.hn && <span title="Hacker-News-Diskussion">{item.hn.comments} Komm.</span>}
          <span className="row-time" title={`Ereignis/Veröffentlichung ${fmtDate(item.eventDate ?? item.firstSeenAt)} · letzter neuer Sachverhalt ${relTime(item.lastMaterialAt)}`}>
            {eventOld ? `Ereignis ${fmtDate(item.eventDate).slice(0, 6)} · aktiv ${relTime(item.lastUpdatedAt)}` : relTime(item.lastMaterialAt ?? item.lastUpdatedAt)}
          </span>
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
