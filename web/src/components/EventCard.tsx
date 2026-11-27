import { memo } from 'react';
import type { ClusterItem, Quote } from '../types';
import { fmtDateTime, relTime } from '../util';
import { ExternalLink } from './bits';

const nf = new Intl.NumberFormat('de-CH', { maximumFractionDigits: 2, minimumFractionDigits: 2 });
const pf = new Intl.NumberFormat('de-CH', { maximumFractionDigits: 2, minimumFractionDigits: 1, signDisplay: 'always' });

export function evidenceTone(level?: string): string {
  if (level === 'filing' || level === 'official' || level === 'original_statement' || level === 'research') return 'ev-strong';
  if (level === 'multi_media') return 'ev-media';
  if (level === 'reported_statement' || level === 'single_media') return 'ev-weak';
  return 'ev-none';
}

export const entityHref = (id: string) => `#/entity/${encodeURIComponent(id)}`;

export function QuoteLine({ q }: { q: Quote }) {
  const up = (q.change_pct ?? 0) >= 0;
  return (
    <span className="quote-line" title={`${q.provider}: ${q.delay_note}. Abgerufen ${fmtDateTime(q.fetched_at)}. Zeitliche Nähe zu einer Meldung belegt keinen Zusammenhang.`}>
      <a className="ticker mono" href={entityHref(q.ticker)} onClick={(e) => e.stopPropagation()}>
        {q.ticker}
      </a>
      {q.price !== null && <span className="mono">{nf.format(q.price)}</span>}
      {q.change_pct !== null && <span className={`mono ${up ? 'pos' : 'neg'}`}>{pf.format(q.change_pct)} %</span>}
      <span className="fine">
        Stand {fmtDateTime(q.as_of)} · {q.provider}
      </span>
    </span>
  );
}

/** Company chip with ticker: one consistent entry point to the company view. */
export function CompanyChip({ c }: { c: { id: string; name: string; ticker: string | null; watched?: boolean } }) {
  return (
    <a className={`who ${c.watched ? 'watched' : ''}`} href={entityHref(c.id)} onClick={(e) => e.stopPropagation()} title={`Unternehmensansicht ${c.name}`}>
      {c.name}
      {c.ticker && <span className="ticker mono">{c.ticker}</span>}
    </a>
  );
}

/** Evidence in one short, factual phrase with a colour dot (green = primary source, ink = several outlets, amber = single/reported). */
export function EvidenceTag({ item }: { item: ClusterItem }) {
  if (!item.evidence) return null;
  return (
    <span className={`ev-tag ${evidenceTone(item.evidence.level)}`} title={item.evidence.detail}>
      {item.evidence.label}
    </span>
  );
}

interface Props {
  item: ClusterItem;
  selected: boolean;
  onSelect: (id: number) => void;
  onBookmark: (id: number, on: boolean) => void;
  /** lead = the day's top story; item = further essentials; dense = list row */
  variant?: 'lead' | 'item' | 'dense';
  rank?: number;
  /** @deprecated use variant="dense" */
  dense?: boolean;
}

/** Event card: headline first; companies, time and evidence compact; then at most one concrete sentence on meaning and one update. */
export const EventCard = memo(function EventCard({ item, selected, onSelect, onBookmark, variant, rank, dense }: Props) {
  const v = variant ?? (dense ? 'dense' : 'item');
  const m = item.market;
  const unread = !item.read || item.changedSinceRead;
  const companies = m?.companies ?? [];
  const st = m?.topStatement ?? null;
  const upd = m?.latestUpdate && m.latestUpdate.text !== item.title ? m.latestUpdate : null;
  const move = m?.reportedMoves?.length ? m.reportedMoves[m.reportedMoves.length - 1] : null;
  const others = item.publishers.slice(0, v === 'lead' ? 6 : 3);
  const open = () => onSelect(item.id);
  const kicker = (m?.labels ?? []).slice(0, v === 'dense' ? 1 : 2).join(' · ') || item.claimLabel;
  return (
    <article
      className={`ecard ecard-${v} ${selected ? 'is-selected' : ''} ${unread ? 'is-unread' : 'is-read'}`}
      data-cluster-id={item.id}
      aria-current={selected ? 'true' : undefined}
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest('a,button')) open();
      }}
    >
      {rank !== undefined && (
        <span className="ecard-rank mono" aria-hidden>
          {rank}
        </span>
      )}
      <div className="ecard-main">
        <div className="ecard-top">
          <span className="kicker">{kicker}</span>
          {item.isNew && <span className="flag flag-new">Neu</span>}
          {item.updatedSince && <span className="flag flag-upd">Neue Fakten</span>}
          <span className="ecard-time" title={`Letzter neuer Sachverhalt ${fmtDateTime(item.lastMaterialAt)} · letzte Quelle ${fmtDateTime(item.lastUpdatedAt)}`}>
            {relTime(item.lastMaterialAt)}
          </span>
        </div>
        <h3 className="ecard-title">
          <button type="button" className="ecard-open" onClick={open} aria-label={`${item.title} – Details öffnen`}>
            {unread && <span className="dot" aria-label="ungelesen" />}
            {item.title}
          </button>
        </h3>
        <div className="ecard-meta">
          {companies.slice(0, v === 'dense' ? 2 : 4).map((c) => (
            <CompanyChip key={c.id} c={c} />
          ))}
          <EvidenceTag item={item} />
        </div>
        {v !== 'dense' && (upd || m?.context || st) && (
          <div className="ecard-body">
            {upd && (
              <p className="ecard-line">
                <strong className="lead-in">{upd.kind === 'correction' ? 'Korrektur:' : 'Neu:'}</strong> {upd.text} <span className="src">– {upd.publisher}</span>
              </p>
            )}
            {m?.context && (v === 'lead' || !upd) && (
              <p className="ecard-line">
                <strong className="lead-in">Darum wichtig:</strong> „{m.context.text}“ <span className="src">– {m.context.publisher}</span>
              </p>
            )}
            {st && (v === 'lead' || (!upd && !m?.context)) && (
              <p className="ecard-line ecard-stmt">
                <strong className="lead-in">{st.name}:</strong> {st.origin === 'own' ? `„${st.claim}“` : st.claim}{' '}
                <span className="src">
                  {st.origin === 'own' ? 'Originalzitat' : `Kurzfassung laut ${st.publisher}`}
                  {st.occasion ? ` · ${st.occasion}` : ''}
                </span>
              </p>
            )}
          </div>
        )}
        {v === 'lead' && ((m?.quotes?.length ?? 0) > 0 || move) && (
          <p className="ecard-market">
            {(m?.quotes?.length ?? 0) > 0 ? (
              <>
                <span className="lead-in">Kurs:</span> {m!.quotes.slice(0, 2).map((q) => <QuoteLine key={q.ticker} q={q} />)}
              </>
            ) : (
              <>
                <span className="lead-in">Kurs laut {move!.publisher}:</span> „{move!.text}“ <span className="src">({fmtDateTime(move!.at)}, Medienbericht – keine Kursdaten angebunden)</span>
              </>
            )}
          </p>
        )}
        {v !== 'dense' && (
          <div className="ecard-foot">
            {item.bestEvidence && (
              <ExternalLink href={item.bestEvidence.url} className="best-ev">
                {item.bestEvidence.label} ↗
              </ExternalLink>
            )}
            {item.postCount > 1 && (
              <button type="button" className="more-src" onClick={open} title="Alle Quellen in der Detailansicht">
                Mehr: {others.join(', ')}
                {item.publishers.length > others.length ? ` +${item.publishers.length - others.length}` : ''}
              </button>
            )}
          </div>
        )}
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
