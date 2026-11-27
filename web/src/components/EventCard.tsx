import { memo } from 'react';
import type { ClusterItem, Quote } from '../types';
import { fmtDateTime, relTime } from '../util';
import { ExternalLink } from './bits';

const nf = new Intl.NumberFormat('de-CH', { maximumFractionDigits: 2, minimumFractionDigits: 2 });
const pf = new Intl.NumberFormat('de-CH', { maximumFractionDigits: 2, minimumFractionDigits: 1, signDisplay: 'always' });

export function evidenceTone(level?: string): string {
  if (level === 'filing' || level === 'official' || level === 'original_statement') return 'ev-strong';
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

interface Props {
  item: ClusterItem;
  selected: boolean;
  onSelect: (id: number) => void;
  onBookmark: (id: number, on: boolean) => void;
  dense?: boolean;
}

/** Event card: what is new, who is affected, why it matters concretely, the best available evidence. */
export const EventCard = memo(function EventCard({ item, selected, onSelect, onBookmark, dense }: Props) {
  const m = item.market;
  const unread = !item.read || item.changedSinceRead;
  const companies = m?.companies ?? [];
  const st = m?.topStatement ?? null;
  const upd = m?.latestUpdate && m.latestUpdate.text !== item.title ? m.latestUpdate : null;
  const tickers = [...new Set([...companies.map((c) => c.ticker).filter(Boolean), ...(m?.tickers ?? [])])] as string[];
  const move = m?.reportedMoves?.length ? m.reportedMoves[m.reportedMoves.length - 1] : null;
  const open = () => onSelect(item.id);
  return (
    <article
      className={`ecard ${selected ? 'is-selected' : ''} ${unread ? 'is-unread' : 'is-read'}`}
      data-cluster-id={item.id}
      aria-current={selected ? 'true' : undefined}
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest('a,button')) open();
      }}
    >
      <div className="ecard-main">
        <div className="ecard-top">
          {(m?.labels ?? []).slice(0, 2).map((l) => (
            <span key={l} className="mkt-kind">
              {l}
            </span>
          ))}
          {item.isNew && <span className="flag flag-new">Neu</span>}
          {item.updatedSince && <span className="flag flag-upd">Neue Fakten</span>}
          <span className="ecard-time mono" title={`Letzter neuer Sachverhalt ${fmtDateTime(item.lastMaterialAt)} · letzte Quelle ${fmtDateTime(item.lastUpdatedAt)}`}>
            {relTime(item.lastMaterialAt)}
          </span>
        </div>
        <h3 className="ecard-title">
          <button type="button" className="ecard-open" onClick={open} aria-label={`${item.title} – Details öffnen`}>
            {unread && <span className="dot" aria-label="ungelesen" />}
            {item.title}
          </button>
        </h3>
        <dl className="ecard-facts">
          {!dense && upd && (
            <div>
              <dt>{upd.kind === 'correction' ? 'Korrektur' : 'Neu'}</dt>
              <dd>
                {upd.text} <span className="fine">– {upd.publisher}, {fmtDateTime(upd.at)}</span>
              </dd>
            </div>
          )}
          {(companies.length > 0 || (m?.speakers?.length ?? 0) > 0) && (
            <div>
              <dt>Betrifft</dt>
              <dd className="who-list">
                {companies.slice(0, 4).map((c) => (
                  <CompanyChip key={c.id} c={c} />
                ))}
                {(m?.speakers ?? [])
                  .filter((s) => !companies.some((c) => c.id === s.id))
                  .slice(0, 2)
                  .map((s) =>
                    s.entityId ? (
                      <a key={s.id} className="who person" href={entityHref(s.entityId)} onClick={(e) => e.stopPropagation()}>
                        {s.name}
                      </a>
                    ) : (
                      <span key={s.id} className="who person">
                        {s.name}
                      </span>
                    ),
                  )}
              </dd>
            </div>
          )}
          {!dense && st && (
            <div>
              <dt>Aussage</dt>
              <dd className="ecard-stmt">
                <span className="stmt-claim">{st.origin === 'own' ? `„${st.claim}“` : st.claim}</span>
                <span className="fine">
                  {' '}
                  — {st.name}
                  {st.role ? `, ${st.role}` : ''}
                  {st.occasion ? ` · ${st.occasion}` : ''} · {st.origin === 'own' ? 'Originalzitat' : `Kurzfassung laut ${st.publisher} · Original nicht geprüft`}
                </span>
              </dd>
            </div>
          )}
          {!dense && m?.context && (
            <div>
              <dt>Zusammenhang</dt>
              <dd>
                „{m.context.text}“ <span className="fine">– {m.context.publisher}</span>
              </dd>
            </div>
          )}
          {item.evidence && (
            <div>
              <dt>Beleg</dt>
              <dd>
                <span className={`ev-label ${evidenceTone(item.evidence.level)}`} title={item.evidence.detail}>
                  {item.evidence.label}
                </span>
                {item.bestEvidence && (
                  <>
                    {' · '}
                    <ExternalLink href={item.bestEvidence.url} className="best-ev">
                      {item.bestEvidence.label} ↗
                    </ExternalLink>
                  </>
                )}
                {item.postCount > 1 && <span className="fine"> · {item.postCount} Quellen</span>}
              </dd>
            </div>
          )}
          {!dense && (m?.quotes?.length ?? 0) > 0 ? (
            <div>
              <dt>Kurs</dt>
              <dd>
                {m!.quotes.slice(0, 2).map((q) => (
                  <QuoteLine key={q.ticker} q={q} />
                ))}
                <span className="fine"> · beobachtete Kursdaten, kein Ursachennachweis</span>
              </dd>
            </div>
          ) : !dense && tickers.length > 0 ? (
            <div>
              <dt>Börse</dt>
              <dd className="fine">
                möglicher Bezug: {tickers.slice(0, 4).join(', ')}
                {move ? ` · Kursbewegung laut ${move.publisher} (${fmtDateTime(move.at)}): „${move.text}“ – Medienbericht, keine Kursdaten angebunden` : ''}
              </dd>
            </div>
          ) : null}
        </dl>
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
