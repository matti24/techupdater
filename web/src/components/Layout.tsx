import type { ReactNode } from 'react';
import type { MarketsResponse } from '../types';
import { useApp } from '../App';
import { fmtDateTime } from '../util';
import { ExternalLink } from './bits';
import { entityHref } from './EventCard';

/** Consistent page header: optional eyebrow, title, one sentence of context, actions on the right. */
export function PageHead({ eyebrow, title, sub, actions, children }: { eyebrow?: string; title: ReactNode; sub?: ReactNode; actions?: ReactNode; children?: ReactNode }) {
  return (
    <header className="page-head">
      <div className="page-head-main">
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h1>{title}</h1>
        {sub && <p className="sub">{sub}</p>}
        {children}
      </div>
      {actions && <div className="page-head-actions">{actions}</div>}
    </header>
  );
}

/** SEC filings with direct links to the 8-K document and the press release (exhibit 99). */
export function FilingList({ filings, empty, compact }: { filings: MarketsResponse['filings']; empty?: string; compact?: boolean }) {
  const { openCluster } = useApp();
  if (!filings.length) return <div className="empty">{empty ?? 'Keine Pflichtmitteilungen im Zeitraum.'}</div>;
  return (
    <ul className={`filings ${compact ? 'compact' : ''}`}>
      {filings.map((f) => (
        <li key={f.id}>
          <div className="st-head">
            {f.entityId ? (
              <a className="st-name" href={entityHref(f.entityId)}>
                {f.company}
              </a>
            ) : (
              <strong className="st-name">{f.company}</strong>
            )}
            {f.ticker && (
              <a className="ticker mono" href={entityHref(f.ticker)}>
                {f.ticker}
              </a>
            )}
            <span className="mono fine st-time">{fmtDateTime(f.at)}</span>
          </div>
          <div className="sec-items">{f.items.length ? f.items.map((it) => `${it.code} ${it.label}`).join(' · ') : 'Pflichtmitteilung ohne Item-Angabe'}</div>
          <div className="fine filing-links">
            {f.docs?.length ? (
              f.docs.slice(0, 2).map((d) => (
                <ExternalLink key={d.url} href={d.url}>
                  {d.label} ↗
                </ExternalLink>
              ))
            ) : (
              <ExternalLink href={f.url}>EDGAR-Index ↗</ExternalLink>
            )}
            {f.clusterId ? (
              <button type="button" className="link-btn" onClick={() => openCluster(f.clusterId)}>
                Einordnung
              </button>
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  );
}
