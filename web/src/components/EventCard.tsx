import { memo } from 'react';
import type { ClusterItem, Quote } from '../types';
import { fmtDateTime, relTime } from '../util';
import { NoveltyBadge } from './bits';

const nf = new Intl.NumberFormat('de-CH', { maximumFractionDigits: 2, minimumFractionDigits: 2 });
const pf = new Intl.NumberFormat('de-CH', { maximumFractionDigits: 2, minimumFractionDigits: 1, signDisplay: 'always' });

export function evidenceTone(level?: string): string {
  if (level === 'filing' || level === 'official' || level === 'original_statement') return 'ev-strong';
  if (level === 'multi_media') return 'ev-media';
  if (level === 'reported_statement' || level === 'single_media') return 'ev-weak';
  return 'ev-none';
}

export function QuoteLine({ q }: { q: Quote }) {
  const up = (q.change_pct ?? 0) >= 0;
  return (
    <span className="quote-line" title={`${q.provider}: ${q.delay_note}. Abgerufen ${fmtDateTime(q.fetched_at)}. Zeitliche Nähe zu einer Meldung belegt keinen Zusammenhang.`}>
      <span className="ticker mono">{q.ticker}</span>
      {q.price !== null && <span className="mono">{nf.format(q.price)}</span>}
      {q.change_pct !== null && <span className={`mono ${up ? 'pos' : 'neg'}`}>{pf.format(q.change_pct)} %</span>}
      <span className="fine">
        Stand {fmtDateTime(q.as_of)} · {q.provider}
      </span>
    </span>
  );
}

interface Props {
  item: ClusterItem;
  selected: boolean;
  onSelect: (id: number) => void;
  onBookmark: (id: number, on: boolean) => void;
  dense?: boolean;
}

/** Event card: what happened, who is affected, why it matters, how it is backed – in a few lines. */
export const EventCard = memo(function EventCard({ item, selected, onSelect, onBookmark, dense }: Props) {
  const m = item.market;
  const unread = !item.read || item.changedSinceRead;
  const companies = m?.companies ?? [];
  const speakers = m?.speakers ?? [];
  const devs = (m?.developments ?? []).filter((d) => d.text !== item.title);
  return (
    <article className={`ecard ${selected ? 'is-selected' : ''} ${unread ? 'is-unread' : 'is-read'}`} data-cluster-id={item.id} aria-current={selected ? 'true' : undefined}>
      <button type="button" className="ecard-main" onClick={() => onSelect(item.id)} aria-label={`${item.title} öffnen`}>
        <div className="ecard-top">
          {(m?.labels ?? []).slice(0, 2).map((l) => (
            <span key={l} className="mkt-kind">
              {l}
            </span>
          ))}
          {item.isNew && <span className="flag flag-new">Neu</span>}
          {item.updatedSince && <span className="flag flag-upd">Neue Fakten</span>}
          <span className="ecard-time mono" title={`Zuletzt ergänzt ${fmtDateTime(item.lastUpdatedAt)}`}>
            {relTime(item.lastUpdatedAt)}
          </span>
        </div>
        <h3 className="ecard-title">
          {unread && <span className="dot" aria-label="ungelesen" />}
          {item.title}
        </h3>
        <dl className="ecard-facts">
          {(companies.length > 0 || speakers.length > 0) && (
            <div>
              <dt>Betrifft</dt>
              <dd>
                {companies.slice(0, 4).map((c) => (
                  <span key={c.id} className={`who ${c.watched ? 'watched' : ''}`}>
                    {c.name}
                    {c.ticker && <span className="ticker mono">{c.ticker}</span>}
                  </span>
                ))}
                {speakers.slice(0, 2).map((s) => (
                  <span key={s.id} className="who person" title={s.origin === 'own' ? 'Aussage aus eigenem, verifiziertem Kanal' : 'Aussage laut Medienbericht – Original nicht geprüft'}>
                    {s.name}
                    {s.role ? <span className="fine"> ({s.role})</span> : null}
                    <span className="fine"> · {s.origin === 'own' ? 'Originalaussage ✓' : 'laut Medienbericht'}</span>
                  </span>
                ))}
              </dd>
            </div>
          )}
          {m?.why && !dense && (
            <div>
              <dt>Warum relevant</dt>
              <dd>{m.why}</dd>
            </div>
          )}
          {item.evidence && (
            <div>
              <dt>Beleglage</dt>
              <dd>
                <span className={`ev-label ${evidenceTone(item.evidence.level)}`} title={item.evidence.detail}>
                  {item.evidence.label}
                </span>
                {!dense && item.postCount > 1 && <span className="fine"> · {item.postCount} Artikel</span>}
              </dd>
            </div>
          )}
          {(m?.quotes?.length ?? 0) > 0 ? (
            <div>
              <dt>Kurs</dt>
              <dd>
                {m!.quotes.slice(0, 2).map((q) => (
                  <QuoteLine key={q.ticker} q={q} />
                ))}
              </dd>
            </div>
          ) : (m?.reportedMoves?.length ?? 0) > 0 && !dense ? (
            <div>
              <dt>Kurs</dt>
              <dd className="fine">
                laut {m!.reportedMoves[m!.reportedMoves.length - 1].publisher} ({fmtDateTime(m!.reportedMoves[m!.reportedMoves.length - 1].at)}): „{m!.reportedMoves[m!.reportedMoves.length - 1].text}“ · keine Kursdaten angebunden
              </dd>
            </div>
          ) : null}
        </dl>
        {!dense && devs.length > 0 && (
          <ol className="ecard-devs" aria-label="Entwicklung">
            {devs.slice(-3).map((d) => (
              <li key={d.postId}>
                <span className="mono fine">{fmtDateTime(d.at)}</span> <NoveltyBadge n={d.kind === 'new' ? 'new' : d.kind} /> <span>{d.text}</span> <span className="fine">– {d.publisher}</span>
              </li>
            ))}
          </ol>
        )}
      </button>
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
