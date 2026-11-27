import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import type { Answer } from '../types';
import { useApp } from '../App';
import { useData, useRoute, fmtDate, fmtDateTime, setParam } from '../util';
import { Cite, ClaimBadge, ExternalLink, ROLE_LABEL } from '../components/bits';

const EXAMPLES = [
  'Was hat sich diese Woche bei Coding-Agenten verändert?',
  'Welche Kritik gibt es an GPT-6.2?',
  'Welche angekündigten Tools kann ich bereits verwenden?',
  'Was sagt Simon Willison über Open-Source-Modelle?',
  'Was gibt es Neues bei Chips diese Woche?',
  'Welche Robotik-Entwicklungen gab es in den letzten 30 Tagen?',
];

export function ResearchView() {
  const route = useRoute();
  const { openCluster, overview } = useApp();
  const llm = overview?.llm.enabled;
  const clusterId = route.params.get('cluster') ? Number(route.params.get('cluster')) : undefined;
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const history = useData<{ id: number; at: string; question: string }[]>('/api/research/history', [answer?.askedAt]);
  const ctxTitle = useData<{ title: string }>(clusterId ? `/api/clusters/${clusterId}` : null, [clusterId]);

  const ask = async (q: string) => {
    if (q.trim().length < 3) return;
    setBusy(true);
    setErr(null);
    try {
      setAnswer(await api.post<Answer>('/api/research', { question: q, clusterId }));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const loadOld = async (id: number) => {
    setAnswer(await api.get<Answer>(`/api/research/${id}`));
  };

  useEffect(() => {
    if (clusterId) setQuestion('Welche Kritik und Einschränkungen gibt es dazu?');
  }, [clusterId]);

  const idx = useMemo(() => new Map((answer?.evidence ?? []).map((e, i) => [e.id, i + 1])), [answer]);
  const jump = (id: number) => {
    const el = document.getElementById(`ev-${id}`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el?.classList.add('flash');
    setTimeout(() => el?.classList.remove('flash'), 1500);
  };

  return (
    <div className="view research">
      <div className="view-head">
        <div>
          <h1>Recherche</h1>
          <p className="sub">Fragen an den eingelesenen Datenbestand. Antworten stützen sich ausschließlich auf gespeicherte Quellen, nennen Zeitraum und Belege – und sagen, wenn die Daten nicht reichen.</p>
        </div>
      </div>
      <form
        className="ask"
        onSubmit={(e) => {
          e.preventDefault();
          ask(question);
        }}
      >
        {clusterId && (
          <div className="ctx-chip">
            Bezogen auf Meldung: <strong>{ctxTitle.data?.title ?? `#${clusterId}`}</strong>{' '}
            <button type="button" className="link-btn" onClick={() => setParam('cluster', undefined)}>
              entfernen
            </button>
          </div>
        )}
        <div className="ask-row">
          <input className="search big" value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="z. B. Was hat sich diese Woche bei Coding-Agenten verändert?" aria-label="Frage" />
          <button className="btn primary" type="submit" disabled={busy}>
            {busy ? 'Suche …' : 'Fragen'}
          </button>
        </div>
        <div className={`ask-cap ${llm ? '' : 'ask-cap-off'}`} role="note">
          {llm ? (
            <>
              <strong>Mit KI ({overview?.llm.model}):</strong> zusammenhängende Antwort aus den gespeicherten Quellen. Jede Aussage trägt Belegnummern; Belege, die nicht zur Frage gehören, werden verworfen. Schlussfolgerungen sind getrennt gekennzeichnet.
            </>
          ) : (
            <>
              <strong>Ohne KI möglich:</strong> Antworten aus wörtlichen Auszügen der passendsten gespeicherten Quellen, nach Zeitraum, Thema und Person gefiltert, mit Belegen. Nicht möglich: freie Zusammenfassung, Positionsvergleich, Bewertung von Widersprüchen.{' '}
              <a href={`#/feed?all=1${question.trim() ? `&q=${encodeURIComponent(question.trim())}` : ''}`}>Direkt in den gespeicherten Quellen suchen →</a>
            </>
          )}
        </div>
        <div className="examples">
          {EXAMPLES.map((x) => (
            <button
              key={x}
              type="button"
              className="chip"
              onClick={() => {
                setQuestion(x);
                ask(x);
              }}
            >
              {x}
            </button>
          ))}
        </div>
      </form>
      {err && <div className="error-box">{err}</div>}

      <div className="research-grid">
        <div>
          {answer && (
            <article className="answer" aria-live="polite">
              <div className="answer-meta">
                <span className={`layer-label ${answer.method === 'llm' ? '' : 'rule'}`}>{answer.method === 'llm' ? 'KI-Antwort mit geprüften Belegen' : 'Extraktive Antwort · Originalauszüge, keine KI'}</span>
                <span className="mono fine">
                  Zeitraum: {answer.period.label}
                  {answer.coveredRange.from && ` · Belege vom ${fmtDate(answer.coveredRange.from)} bis ${fmtDate(answer.coveredRange.to)}`}
                  {answer.retrieval && ` · Suche: ${answer.retrieval}`}
                </span>
              </div>
              <h2 className="answer-q">{answer.question}</h2>
              <div className={`notice ${answer.sufficient ? '' : 'notice-warn'}`}>{answer.notice}</div>
              {(answer.filters.topics.length > 0 || answer.filters.entities.length > 0) && (
                <div className="fine">
                  Erkannt: {[...answer.filters.topics.map((t) => `Thema ${t}`), ...answer.filters.entities.map((e) => e)].join(' · ')}
                </div>
              )}
              {answer.error && <div className="warn-box">{answer.error}</div>}
              {answer.paragraphs.length > 0 && (
                <div className="answer-body">
                  {answer.paragraphs.map((p, i) => (
                    <p key={i}>
                      {p.text} <Cite ids={p.source_ids} index={idx} onJump={jump} />
                    </p>
                  ))}
                </div>
              )}
              {answer.inference && (
                <div className="layer layer-inference">
                  <div className="layer-label">Schlussfolgerung · KI, nicht aus den Quellen</div>
                  <p>{answer.inference}</p>
                </div>
              )}
              {answer.sections.map((s) => (
                <section key={s.heading} className="ans-sec">
                  <h3>{s.heading}</h3>
                  {s.note && <p className="fine">{s.note}</p>}
                  <ul>
                    {s.items.map((it, i) => (
                      <li key={i}>
                        <div className="ans-item-head">
                          <ClaimBadge claim={it.claim} compact />
                          {it.clusterId ? (
                            <button type="button" className="link-btn strong" onClick={() => openCluster(it.clusterId)}>
                              {it.title}
                            </button>
                          ) : (
                            <strong>{it.title}</strong>
                          )}
                          <span className="mono fine">{fmtDate(it.date)}</span>
                        </div>
                        <div className="ans-item-text">
                          {it.text} <Cite ids={it.source_ids} index={idx} onJump={jump} />
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
              {answer.gaps.length > 0 && (
                <section className="ans-sec gaps">
                  <h3>Was fehlt / Einschränkungen</h3>
                  <ul>
                    {answer.gaps.map((g, i) => (
                      <li key={i}>{g}</li>
                    ))}
                  </ul>
                </section>
              )}
              {answer.evidence.length > 0 && (
                <section className="ans-sec">
                  <h3>Belege ({answer.evidence.length})</h3>
                  <ol className="evidence">
                    {answer.evidence.map((e) => (
                      <li key={e.id} id={`ev-${e.id}`}>
                        <span className="src-n mono">{idx.get(e.id)}</span>
                        <div>
                          <ExternalLink href={e.url}>{e.title}</ExternalLink>
                          <div className="fine">
                            {e.sourceName} ({ROLE_LABEL[e.role] ?? e.role}) · {e.authorVerified ? 'offizieller/verifizierter Kanal' : e.author ? `${e.author} (nicht verifiziert)` : 'ohne Autorenangabe'} · {fmtDateTime(e.date)}
                          </div>
                          <blockquote className="quote">{e.excerpt}</blockquote>
                        </div>
                      </li>
                    ))}
                  </ol>
                </section>
              )}
            </article>
          )}
          {!answer && !busy && <div className="empty">Stellen Sie eine Frage oder wählen Sie ein Beispiel.</div>}
        </div>
        <aside className="history" aria-label="Frühere Fragen">
          <div className="side-h">Frühere Fragen</div>
          {(history.data ?? []).map((h) => (
            <button key={h.id} type="button" className="hist" onClick={() => loadOld(h.id)}>
              <span>{h.question}</span>
              <span className="mono fine">{fmtDateTime(h.at)}</span>
            </button>
          ))}
        </aside>
      </div>
    </div>
  );
}
