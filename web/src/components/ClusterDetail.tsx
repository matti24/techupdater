import { useEffect, useMemo, useRef, useState } from 'react';
import type { ClusterDetail as Detail, PostView, SummaryFull } from '../types';
import { api } from '../api';
import { ClaimBadge, NoveltyBadge, ReasonList, Cite, ExternalLink, ROLE_LABEL, CLAIM_LABEL, VERIFICATION } from './bits';
import { OriginBadge } from './Statements';
import { QuoteLine, evidenceTone, entityHref, CompanyChip } from './EventCard';
import { setParam } from '../util';
import { fmtDate, fmtDateTime, hostOf, navigate, relTime } from '../util';

/** Excerpt that merely repeats the headline. */
function sameText(a: string, b: string) {
  const n = (x: string) => x.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const x = n(a);
  const y = n(b);
  return !x || x === y || y.startsWith(x) || (x.startsWith(y) && x.length - y.length < 25);
}

const DISAGREEMENT: Record<string, string> = {
  genuine: 'Echter inhaltlicher Widerspruch',
  different_conditions: 'Kein direkter Widerspruch: Aussagen beziehen sich auf unterschiedliche Bedingungen',
  definitional: 'Kein direkter Widerspruch: unterschiedliche Begriffsverständnisse',
  none: 'Kein Widerspruch zwischen den Quellen erkennbar',
  not_assessed: 'Nicht bewertet',
};

const EVENT_LABEL: Record<string, string> = {
  created: 'Erstmeldung',
  release: 'Release',
  new_info: 'Neue Informationen',
  new_source: 'Weitere Quelle',
  reaction: 'Reaktion',
  correction: 'Korrektur/Update',
  content_updated: 'Quelle geändert',
  dispute: 'Widerspruch',
  removed: 'Entfernt',
};

interface Props {
  id: number;
  onClose: () => void;
  onChanged: (patch: { id: number; read?: boolean; bookmarked?: boolean }) => void;
}

function groupPosts(posts: PostView[], primaryUrl?: string) {
  const active = posts.filter((p) => p.status === 'active');
  const original = active.filter((p) => (p.source.role === 'primary' || p.source.role === 'research' || p.url === primaryUrl) && p.kind !== 'hn_comment' && p.kind !== 'hn_story');
  const reports = active.filter((p) => !original.includes(p) && !['community'].includes(p.source.role) && p.kind !== 'hn_comment' && p.kind !== 'hn_story');
  const reactions = active.filter((p) => p.kind === 'hn_story' || p.kind === 'hn_comment' || (p.source.role === 'community' && !original.includes(p)));
  return { original, reports, reactions, removed: posts.filter((p) => p.status !== 'active') };
}

export function ClusterDetailPane({ id, onClose, onChanged }: Props) {
  const [d, setD] = useState<Detail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<number | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    setD(null);
    setErr(null);
    api
      .get<Detail>(`/api/clusters/${id}`)
      .then((x) => {
        if (!alive) return;
        setD(x);
        // An old id of a merged event: keep the link working and show the current id in the address.
        if (x.id !== id) setParam('c', String(x.id));
        scrollRef.current?.scrollTo({ top: 0 });
        if (!x.read || x.changedSinceRead) {
          api.post(`/api/clusters/${x.id}/read`, { read: true }).then(() => onChanged({ id: x.id, read: true }));
        }
      })
      .catch((e) => alive && setErr(e.message));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const numbering = useMemo(() => {
    const m = new Map<number, number>();
    if (!d) return m;
    const g = groupPosts(d.posts, d.primaryUrl);
    [...g.original, ...g.reports, ...g.reactions].forEach((p, i) => m.set(p.id, i + 1));
    return m;
  }, [d]);

  const jump = (postId: number) => {
    const el = document.getElementById(`src-${postId}`);
    if (el) {
      (el.closest('details') as HTMLDetailsElement | null)?.setAttribute('open', '');
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setHighlight(postId);
      setTimeout(() => setHighlight(null), 1600);
    }
  };

  if (err) return <div className="detail"><div className="detail-pad error-box">Fehler: {err}</div></div>;
  if (!d)
    return (
      <div className="detail" aria-busy="true">
        <div className="detail-pad">
          <div className="skeleton" style={{ width: '40%' }} />
          <div className="skeleton" style={{ width: '90%', height: 22 }} />
          <div className="skeleton" style={{ width: '75%' }} />
        </div>
      </div>
    );

  const s = d.summaryFull;
  const g = groupPosts(d.posts, d.primaryUrl);
  const latest = d.market?.latestUpdate && d.market.latestUpdate.text !== d.title ? d.market.latestUpdate : null;
  const topSt = d.market?.topStatement ?? null;
  const toggleBookmark = async () => {
    await api.post(`/api/clusters/${d.id}/bookmark`, { on: !d.bookmarked });
    setD({ ...d, bookmarked: !d.bookmarked });
    onChanged({ id: d.id, bookmarked: !d.bookmarked });
  };
  const markUnread = async () => {
    await api.post(`/api/clusters/${d.id}/read`, { read: false });
    setD({ ...d, read: false });
    onChanged({ id: d.id, read: false });
  };

  return (
    <div className="detail" role="region" aria-label="Meldungsdetails">
      <div className="detail-bar">
        <button type="button" className="btn-ghost back" onClick={onClose} aria-label="Schließen (Esc)">
          ← <span className="hide-desktop">Zurück</span>
          <span className="hide-mobile">Schließen</span>
        </button>
        <div className="detail-actions">
          <button type="button" className={`btn-ghost ${d.bookmarked ? 'on' : ''}`} onClick={toggleBookmark} title="Lesezeichen (b)" aria-pressed={d.bookmarked}>
            {d.bookmarked ? '★ Gemerkt' : '☆ Merken'}
          </button>
          <button type="button" className="btn-ghost" onClick={markUnread} title="Als ungelesen markieren (m)">
            Ungelesen
          </button>
          <button type="button" className="btn-ghost" onClick={() => navigate('research', { cluster: String(d.id) })} title="Frage zu dieser Meldung stellen">
            Nachfragen
          </button>
          {d.primaryUrl && (
            <ExternalLink href={d.primaryUrl} className="btn-ghost">
              Original ↗
            </ExternalLink>
          )}
        </div>
      </div>

      <div className="detail-scroll" ref={scrollRef}>
        <div className="detail-pad">
          <div className="d-kicker">
            {(d.market?.labels ?? []).slice(0, 3).map((l) => (
              <span key={l} className="kicker">
                {l}
              </span>
            ))}
            {!(d.market?.labels ?? []).length && <span className="kicker">{CLAIM_LABEL[d.claimType]}</span>}
            {d.isNew && <span className="flag flag-new">Neu</span>}
            {d.updatedSince && <span className="flag flag-upd">Neue Fakten</span>}
          </div>
          <h2 className="detail-title">{d.title}</h2>
          <div className="d-meta">
            {(d.market?.companies ?? []).length > 0
              ? d.market!.companies.map((c) => <CompanyChip key={c.id} c={c} />)
              : d.entities
                  .filter((e) => e.watched)
                  .slice(0, 4)
                  .map((e) => (
                    <a key={e.id} className="who" href={entityHref(e.id)}>
                      {e.name}
                    </a>
                  ))}
            <span title={`Letzter neuer Sachverhalt ${fmtDateTime(d.lastMaterialAt)} · letzte Quelle ${fmtDateTime(d.lastUpdatedAt)}`}>Stand {relTime(d.lastMaterialAt)}</span>
            <span>
              {g.original.length + g.reports.length} {g.original.length + g.reports.length === 1 ? 'Quelle' : 'Quellen'}
            </span>
          </div>

          <section className="keybox" aria-label="Das Wichtigste">
            {latest && (
              <div className="kb-row">
                <div className="kb-h">{latest.kind === 'correction' ? 'Korrektur' : 'Neuester Stand'}</div>
                <div className="kb-b">
                  {latest.text}{' '}
                  <span className="fine">
                    – {latest.publisher}, {fmtDateTime(latest.at)}
                  </span>{' '}
                  {numbering.has(latest.postId) && <Cite ids={[latest.postId]} index={numbering} onJump={jump} />}
                </div>
              </div>
            )}
            {d.market?.context && (
              <div className="kb-row">
                <div className="kb-h">Darum wichtig</div>
                <div className="kb-b">
                  „{d.market.context.text}“ <span className="fine">– {d.market.context.publisher}</span>{' '}
                  {numbering.has(d.market.context.postId) && <Cite ids={[d.market.context.postId]} index={numbering} onJump={jump} />}
                </div>
              </div>
            )}
            {topSt && (
              <div className="kb-row">
                <div className="kb-h">Aussage</div>
                <div className="kb-b">
                  <div className="stmt-claim">{topSt.origin === 'own' ? `„${topSt.claim}“` : topSt.claim}</div>
                  <div className="fine">
                    {topSt.name}
                    {topSt.role ? `, ${topSt.role}` : ''}
                    {topSt.occasion ? ` · ${topSt.occasion}` : ''} · {topSt.dateKind === 'statement' ? 'Aussage vom' : 'Bericht vom'} {fmtDateTime(topSt.at)} ·{' '}
                    {topSt.origin === 'own' ? 'Originalzitat' : `Kurzfassung laut ${topSt.publisher}, Original nicht geprüft`}
                    {topSt.url && (
                      <>
                        {' · '}
                        <ExternalLink href={topSt.url}>Fundstelle ↗</ExternalLink>
                      </>
                    )}
                  </div>
                </div>
              </div>
            )}
            <div className="kb-row kb-evidence">
              <div className="kb-h">Bester Beleg</div>
              <div className="kb-b">
                {d.bestEvidence ? (
                  <ExternalLink href={d.bestEvidence.url} className="ev-button">
                    {d.bestEvidence.label} ↗
                  </ExternalLink>
                ) : (
                  <span className="fine">Kein direkt verlinkbarer Beleg.</span>
                )}
                {(d.evidenceFull?.primary?.length ?? 0) > 1 && (
                  <span className="ev-more">
                    {d.evidenceFull!.primary!.slice(1, 4).map((p) => (
                      <ExternalLink key={p.url} href={p.url}>
                        {p.label} ↗
                      </ExternalLink>
                    ))}
                  </span>
                )}
                {d.evidenceFull?.label && (
                  <div className={`ev-line ${evidenceTone(d.evidenceFull.level)}`}>
                    <strong>{d.evidenceFull.label}</strong>
                    {d.evidenceFull.detail && <span className="fine"> · {d.evidenceFull.detail}</span>}
                  </div>
                )}
              </div>
            </div>
          </section>

          {d.marketFull && (d.marketFull.kinds?.length || d.marketFull.filings?.length || d.quotes.length) ? (
            <section className="d-sec-open market-block" aria-label="Börsenbezug">
              <h3 className="d-h">Börse</h3>
              <dl className="mkt-dl">
                {(d.market?.tickers?.length ?? 0) > 0 && (
                  <div>
                    <dt>Möglicher Bezug</dt>
                    <dd>
                      {d.market!.tickers.map((t) => (
                        <a key={t} className="ticker mono" href={entityHref(t)}>
                          {t}
                        </a>
                      ))}
                      <span className="fine"> · betroffene börsennotierte Unternehmen, keine Kursaussage</span>
                    </dd>
                  </div>
                )}
                <div>
                  <dt>Beobachteter Kurs</dt>
                  <dd>
                    {d.quotes.length ? d.quotes.map((q) => <QuoteLine key={q.ticker} q={q} />) : <span className="fine">{d.quotesEnabled ? 'Keine aktuellen Kursdaten für diese Ticker.' : 'Keine Kursdaten angebunden.'}</span>}
                  </dd>
                </div>
                {(d.marketFull.reportedMoves ?? []).length > 0 && (
                  <div>
                    <dt>Kurs laut Medien</dt>
                    <dd>
                      {d.marketFull.reportedMoves!.map((m) => (
                        <div key={m.postId}>
                          „{m.text}“ <span className="fine">– {m.publisher}, {fmtDateTime(m.at)}</span> <Cite ids={[m.postId]} index={numbering} onJump={jump} />
                        </div>
                      ))}
                    </dd>
                  </div>
                )}
                {(d.marketFull.filings ?? []).length > 0 && (
                  <div>
                    <dt>SEC</dt>
                    <dd>
                      {d.marketFull.filings!.map((f) => (
                        <div key={f.postId}>
                          {f.company}: {f.items.join('; ') || '8-K'} ·{' '}
                          {(f.docs ?? []).length ? (
                            f.docs!.slice(0, 3).map((doc, i) => (
                              <span key={doc.url}>
                                {i > 0 && ' · '}
                                <ExternalLink href={doc.url}>{doc.label} ↗</ExternalLink>
                              </span>
                            ))
                          ) : (
                            <ExternalLink href={f.url}>EDGAR-Index ↗</ExternalLink>
                          )}
                        </div>
                      ))}
                    </dd>
                  </div>
                )}
              </dl>
              {((d.marketFull.reportedMoves ?? []).length > 0 || d.quotes.length > 0) && <p className="fine">Zeitliche Nähe zwischen Meldung und Kursbewegung belegt keinen ursächlichen Zusammenhang.</p>}
            </section>
          ) : null}

          {(d.marketFull?.statements ?? []).length > 0 && (
            <details className="d-sec" open={(d.marketFull.statements ?? []).length <= 3}>
              <summary>
                Aussagen <span className="count">{d.marketFull.statements!.length}</span>
              </summary>
              <ul className="statements compact">
                {d.marketFull.statements!.map((st) => (
                  <li key={`${st.entityId ?? st.name}-${st.postId}-${st.origin}`} className={st.commentary ? 'is-commentary' : ''}>
                    {st.origin === 'own' && st.quote ? (
                      <blockquote className="st-quote">„{st.quote}“</blockquote>
                    ) : (
                      <div className="st-claim">
                        <span className="st-claim-kind">Kurzfassung laut {st.publisher}:</span> {st.claim || st.title}
                      </div>
                    )}
                    <div className="st-head">
                      {st.entityId ? (
                        <a className="st-name" href={entityHref(st.entityId)}>
                          {st.name}
                        </a>
                      ) : (
                        <strong className="st-name">{st.name}</strong>
                      )}
                      {st.role ? <span className="fine">{st.role}</span> : null}
                      {st.occasion ? <span className="fine">· {st.occasion}</span> : null}
                      {st.commentary ? <span className="fine">· Einschätzung</span> : null}
                    </div>
                    <div className="fine">
                      <span className="mono">
                        {(st.dateKind ?? (st.origin === 'own' ? 'statement' : 'publication')) === 'statement' ? 'Aussage vom' : 'Bericht vom'} {fmtDateTime(st.at)}
                      </span>{' '}
                      · <OriginBadge origin={st.origin} viaX={st.viaX} />
                      {st.url && (
                        <>
                          {' · '}
                          <ExternalLink href={st.url}>{st.origin === 'own' ? 'Original' : st.publisher} ↗</ExternalLink>
                        </>
                      )}{' '}
                      <Cite ids={[st.postId]} index={numbering} onJump={jump} />
                    </div>
                  </li>
                ))}
              </ul>
            </details>
          )}

          {s && (
            <details className="d-sec" open={s.method === 'llm'}>
              <summary>{s.method === 'llm' ? 'KI-Zusammenfassung, Einordnung & Positionen' : 'Quellenauszug & Einordnung'}</summary>
              <SummaryBlock s={s} title={d.title} numbering={numbering} jump={jump} hasReactions={g.reactions.length > 0 || g.reports.length > 0} />
            </details>
          )}

          <details className="d-sec" open>
            <summary>
              Alle Quellen <span className="count">{g.original.length + g.reports.length + g.reactions.length}</span>
            </summary>
            <SourceGroup title="Ursprüngliche Veröffentlichung" posts={g.original} numbering={numbering} highlight={highlight} open />
            {d.docs.length > 0 && (
              <details className="src-group" open>
                <summary>
                  Technische Dokumentation &amp; Repositories <span className="count">{d.docs.length}</span>
                </summary>
                <ul className="doc-links">
                  {d.docs.map((u) => (
                    <li key={u}>
                      <ExternalLink href={u}>
                        <span className="mono">{hostOf(u)}</span> {u.replace(/^https?:\/\/(www\.)?[^/]+/, '')}
                      </ExternalLink>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <SourceGroup title="Weitere Berichte & Analysen" posts={g.reports} numbering={numbering} highlight={highlight} open={g.reports.length <= 4} />
            <SourceGroup title="Reaktionen & Diskussion" posts={g.reactions} numbering={numbering} highlight={highlight} open={g.reactions.length > 0 && g.reactions.length <= 3} />
            {g.removed.length > 0 && <p className="fine">{g.removed.length} Beitrag/Beiträge wurden von der Quelle oder auf Wunsch gelöscht; Inhalte sind entfernt.</p>}
          </details>

          <details className="d-sec">
            <summary>Warum diese Gewichtung?</summary>
            <ReasonList reasons={d.relevance.reasons} />
            <p className="fine">
              Einordnung „{CLAIM_LABEL[d.claimType]}“ und „{VERIFICATION[d.verification].label}“: {VERIFICATION[d.verification].hint}
            </p>
          </details>

          <details className="d-sec">
            <summary>
              Verlauf &amp; Daten <span className="count">{d.events.length}</span>
            </summary>
            <dl className="dates mono">
              <div>
                <dt>Ereignis</dt>
                <dd>{d.eventDate ? fmtDate(d.eventDate) : 'nicht angegeben'}</dd>
              </div>
              <div>
                <dt>Erstmals erfasst</dt>
                <dd>{fmtDateTime(d.firstSeenAt)}</dd>
              </div>
              <div>
                <dt>Letzter neuer Sachverhalt</dt>
                <dd>{fmtDateTime(d.lastMaterialAt)}</dd>
              </div>
              <div>
                <dt>Letzte Quelle</dt>
                <dd>{fmtDateTime(d.lastUpdatedAt)}</dd>
              </div>
            </dl>
            <ol className="events">
              {d.events.map((e) => (
                <li key={e.id} className={`ev ev-${e.type}`}>
                  <span className="mono ev-time">{fmtDateTime(e.at)}</span>
                  <span className="ev-type">{EVENT_LABEL[e.type] ?? e.type}</span>
                  <span className="ev-note">
                    {e.note}
                    {e.post_id && numbering.has(e.post_id) && <Cite ids={[e.post_id]} index={numbering} onJump={jump} />}
                  </span>
                </li>
              ))}
            </ol>
            {d.revisions.length > 0 && (
              <details className="src-group">
                <summary>
                  Frühere Fassungen <span className="count">{d.revisions.length}</span>
                </summary>
                {d.revisions.map((r) => (
                  <div key={r.id} className="revision">
                    <div className="mono fine">
                      {fmtDateTime(r.changed_at)} · {r.note}
                    </div>
                    <div className="rev-title">{r.old_title}</div>
                    <blockquote className="quote">{r.old_excerpt}</blockquote>
                  </div>
                ))}
              </details>
            )}
          </details>
        </div>
      </div>
    </div>
  );
}

function SummaryBlock({ s, title, numbering, jump, hasReactions }: { s: SummaryFull; title: string; numbering: Map<number, number>; jump: (id: number) => void; hasReactions: boolean }) {
  const echo = s.summaryKind === 'source_excerpt' && sameText(s.summary, title);
  const ai = s.method === 'llm';
  const showPositions = s.positions.length > 0 || ['genuine', 'different_conditions', 'definitional'].includes(s.disagreement.kind) || (s.disagreement.kind === 'not_assessed' && hasReactions);
  return (
    <>
      {s.error && <div className="warn-box">{s.error}</div>}
      <section className="block layer layer-summary">
        <div className="layer-label">
          {ai ? `KI-Zusammenfassung · ${s.model ?? ''}` : `Quellenauszug${s.summarySource ? ` · ${s.summarySource}` : ''} · keine KI aktiv`}
          {!ai && s.summaryPostId && numbering.has(s.summaryPostId) && <Cite ids={[s.summaryPostId]} index={numbering} onJump={jump} />}
        </div>
        {echo ? <p className="fine">Die Quellen enthalten keinen Text über die Schlagzeile hinaus.</p> : <p className="lead">{s.summary}</p>}
      </section>
      {s.significance && (
        <section className={`block layer ${s.significanceKind === 'ai' ? 'layer-ai' : 'layer-rule'}`}>
          <div className="layer-label">{s.significanceKind === 'ai' ? 'Technische Bedeutung · KI-Einordnung' : 'Einordnung · regelbasiert aus Quelltyp und Metadaten'}</div>
          <p>{s.significance}</p>
        </section>
      )}
      {s.facts.length > 0 && (
        <section className="block">
          <h4 className="block-h">Belegte Aussagen {s.facts[0]?.kind === 'quote' && <span className="fine">· wörtliche Auszüge</span>}</h4>
          <ul className="facts">
            {s.facts.map((f, i) => (
              <li key={i}>
                {f.kind === 'quote' ? <q>{f.text}</q> : f.text} <Cite ids={f.source_ids} index={numbering} onJump={jump} />
              </li>
            ))}
          </ul>
        </section>
      )}
      {s.caveats.length > 0 && (
        <section className="block">
          <h4 className="block-h">Einschränkungen &amp; Gegenargumente</h4>
          <ul className="facts caveats">
            {s.caveats.map((f, i) => (
              <li key={i}>
                {f.kind === 'quote' ? <q>{f.text}</q> : f.text} <Cite ids={f.source_ids} index={numbering} onJump={jump} />
              </li>
            ))}
          </ul>
        </section>
      )}
      {showPositions && (
        <section className="block">
          <h4 className="block-h">Positionen</h4>
          {s.positions.length > 0 && (
            <div className="positions">
              {s.positions.map((p, i) => (
                <div key={i} className="position">
                  <div className="pos-holder">
                    {p.holder} {!p.holderVerified && <span className="fine">(Identität nicht verifiziert)</span>}
                  </div>
                  <div>{p.position}</div>
                  {p.evidence && <div className="fine">Belege: {p.evidence}</div>}
                  <Cite ids={p.source_ids} index={numbering} onJump={jump} />
                </div>
              ))}
            </div>
          )}
          <p className={`disagree disagree-${s.disagreement.kind}`}>
            <strong>{DISAGREEMENT[s.disagreement.kind]}.</strong> {s.disagreement.explanation}
          </p>
        </section>
      )}
      {s.inference && (
        <section className="block layer layer-inference">
          <div className="layer-label">Schlussfolgerung · KI, nicht aus den Quellen</div>
          <p>{s.inference}</p>
        </section>
      )}
    </>
  );
}

function SourceGroup({ title, posts, numbering, highlight, open }: { title: string; posts: PostView[]; numbering: Map<number, number>; highlight: number | null; open?: boolean }) {
  if (!posts.length) return null;
  return (
    <details className="src-group" open={open}>
      <summary>
        {title} <span className="count">{posts.length}</span>
      </summary>
      <div className="src-list">
        {posts.map((p) => (
          <SourceCard key={p.id} p={p} n={numbering.get(p.id)} highlight={highlight === p.id} />
        ))}
      </div>
    </details>
  );
}

function SourceCard({ p, n, highlight }: { p: PostView; n?: number; highlight: boolean }) {
  const [removed, setRemoved] = useState(false);
  const authorLabel =
    p.authorConfidence === 'verified' ? `${p.authorEntity?.name ?? p.author} ✓` : p.authorConfidence === 'publisher' ? p.source.publisher : p.author ? `${p.author}` : p.source.publisher;
  const authorHint =
    p.authorConfidence === 'verified'
      ? 'Identität über verifizierten Kanal belegt'
      : p.authorConfidence === 'publisher'
        ? 'Offizieller Kanal des Herausgebers'
        : p.kind.startsWith('hn')
          ? 'HN-Nutzername – keine Zuordnung zu einer realen Person'
          : 'Autorenangabe laut Feed, nicht verifiziert';
  const remove = async () => {
    if (!confirm('Gespeicherten Inhalt dieses Beitrags löschen? (z. B. auf Löschwunsch)')) return;
    await api.del(`/api/posts/${p.id}`);
    setRemoved(true);
  };
  if (removed) return <div className="src-card removed">Inhalt gelöscht.</div>;
  return (
    <div id={`src-${p.id}`} className={`src-card ${highlight ? 'flash' : ''}`}>
      <div className="src-head">
        <span className="src-n mono">{n}</span>
        <div className="src-who">
          <div>
            <strong>{p.source.aggregator ? p.source.publisher : p.source.name}</strong> <span className="role">{ROLE_LABEL[p.source.role] ?? p.source.role}</span>
            {p.source.aggregator && <span className="fine"> · via {p.source.aggregator}</span>}
          </div>
          <div className="fine">
            <span title={authorHint}>{authorLabel}</span> · <span className="mono">{fmtDateTime(p.publishedAt ?? p.fetchedAt)}</span>
            {p.revision > 1 && <span> · {p.revision}. Fassung</span>}
            {p.meta.points ? <span> · {p.meta.points} Punkte</span> : null}
          </div>
        </div>
        <NoveltyBadge n={p.novelty} />
      </div>
      {p.kind !== 'hn_comment' && (
        <div className="src-title">
          <ExternalLink href={p.url}>{p.title}</ExternalLink>
        </div>
      )}
      {p.excerpt && <blockquote className="quote">{p.excerpt}</blockquote>}
      <div className="src-foot fine">
        <span title={p.claimReason}>
          Aussagecharakter: <ClaimBadge claim={p.claimType} compact /> <span className="muted">– {p.claimReason}</span>
        </span>
        {p.noveltyNote && <span>{p.noveltyNote}</span>}
        {p.meta.statementBy?.length ? (
          <span>
            Gibt eine Aussage von {p.meta.statementBy.join(', ')} wieder{p.meta.viaX ? ' (ursprünglich auf X)' : ''} – das Original wurde nicht abgerufen.
          </span>
        ) : null}
        {p.meta.alsoIn?.length ? <span>Auch erschienen in: {p.meta.alsoIn.join(', ')}</span> : null}
        {p.meta.targetUrl && (
          <span>
            Verlinkt: <ExternalLink href={p.meta.targetUrl}>{hostOf(p.meta.targetUrl)}</ExternalLink>
          </span>
        )}
        {p.meta.pdf && <ExternalLink href={p.meta.pdf}>PDF ↗</ExternalLink>}
        {p.meta.injectionSuspect && <span className="warn-inline">Enthält anweisungsähnlichen Text – wird als Daten behandelt und ignoriert.</span>}
        <span className="src-actions">
          <ExternalLink href={p.url}>Original öffnen ↗</ExternalLink>
          <button type="button" className="link-btn" onClick={remove}>
            Inhalt löschen
          </button>
        </span>
      </div>
    </div>
  );
}


