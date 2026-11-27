import { useState } from 'react';
import { api } from '../api';
import { useApp } from '../App';
import { useData, relTime, fmtDateTime } from '../util';
import { ExternalLink, ROLE_LABEL } from '../components/bits';

interface Src {
  id: string;
  name: string;
  kind: string;
  url: string;
  detail: string;
  publisher: string;
  role: string;
  enabled: boolean;
  interval: number;
  connection: string;
  readinessMessage: string | null;
  statusMessage: string | null;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  failures: number;
  nextRunAt: string | null;
  lastNewItems: number;
  items: number;
  newest: string | null;
  terms: string;
}

interface Status {
  job: { running: boolean; phase: string; progress: { done: number; total: number }; lastResult: any };
  lastCycle: { last_started_at: string; last_finished_at: string; last_result: string } | null;
  llm: {
    enabled: boolean;
    provider: string;
    model: string | null;
    embeddingModel: string | null;
    dailyBudgetUsd: number;
    maxClustersPerRun: number;
    pricing: { inputPerMTok: number; outputPerMTok: number };
    spentTodayUsd: number;
    month: { cost: number; inTok: number; outTok: number; calls: number; failed: number };
    byPurpose: { purpose: string; calls: number; cost: number; inTok: number; outTok: number }[];
    cacheEntries: number;
    summaries: { method: string; n: number }[];
    recentErrors: { at: string; purpose: string; error: string }[];
  };
  x: { configured: boolean; monthlyBudgetUsd: number; spentMonthUsd: number; prices: { postRead: number; userRead: number } };
  recentLog: { id: number; name: string; source_id: string; started_at: string; status: string; http_status: number | null; new_items: number; updated_items: number; error: string | null; duration_ms: number }[];
  storage: { posts: number; removed: number; clusters: number; revisions: number; events: number };
}

const CONN: Record<string, { label: string; cls: string }> = {
  connected: { label: 'Verbunden', cls: 'led-ok' },
  error: { label: 'Fehler', cls: 'led-err' },
  needs_credentials: { label: 'Zugang fehlt', cls: 'led-off' },
  budget_exhausted: { label: 'Budget erreicht', cls: 'led-warn' },
  disabled: { label: 'Deaktiviert', cls: 'led-off' },
  pending: { label: 'Ausstehend', cls: 'led-off' },
};

const KIND: Record<string, string> = { rss: 'RSS/Atom', github: 'GitHub Releases', arxiv: 'arXiv API', hackernews: 'Hacker News', x: 'X API' };

export function SourcesView() {
  const { overview, refreshKey, reloadOverview } = useApp();
  const src = useData<{ sources: Src[]; gaps: { name: string; checked: string; detail: string }[] }>('/api/sources', [refreshKey, overview?.job.running]);
  const st = useData<Status>('/api/status', [refreshKey, overview?.job.running]);
  const [add, setAdd] = useState({ kind: 'rss', url: '', repo: '', query: '', role: 'media', publisher: '' });
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const runOne = async (id: string) => {
    setBusy(id);
    try {
      await api.post(`/api/sources/${id}/run`);
    } finally {
      setBusy(null);
      src.reload();
      st.reload();
      reloadOverview();
    }
  };
  const toggle = async (s: Src) => {
    await api.patch(`/api/sources/${s.id}`, { enabled: !s.enabled });
    src.reload();
  };
  const remove = async (s: Src) => {
    if (!confirm(`Quelle „${s.name}“ und alle ${s.items} gespeicherten Beiträge löschen?`)) return;
    await api.del(`/api/sources/${s.id}`);
    src.reload();
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg('Prüfe Quelle …');
    try {
      await api.post('/api/sources', { kind: add.kind, url: add.url || undefined, repo: add.repo || undefined, query: add.query || undefined, role: add.role, publisher: add.publisher || undefined });
      setMsg('Quelle hinzugefügt und erster Abruf gestartet.');
      setAdd({ ...add, url: '', repo: '', query: '', publisher: '' });
      src.reload();
    } catch (err) {
      setMsg(`Nicht hinzugefügt: ${(err as Error).message}`);
    }
  };

  const list = src.data?.sources ?? [];
  const counts = list.reduce<Record<string, number>>((a, s) => ((a[s.connection] = (a[s.connection] ?? 0) + 1), a), {});
  const s = st.data;
  const lastCycle = s?.lastCycle?.last_result ? JSON.parse(s.lastCycle.last_result) : null;
  const loadError = src.error ?? st.error;
  if (loadError && !src.data)
    return (
      <div className="view">
        <div className="error-box">Status konnte nicht geladen werden: {loadError}</div>
      </div>
    );
  if (!src.data || !st.data)
    return (
      <div className="view" aria-busy="true">
        <div className="skeleton" style={{ width: 240, height: 26 }} />
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="row skeleton-row" />
        ))}
      </div>
    );

  return (
    <div className="view sources">
      <div className="view-head">
        <div>
          <h1>Quellen &amp; Status</h1>
          <p className="sub">Welche Quellen verbunden sind, wann sie zuletzt erfolgreich aktualisiert wurden, wo Daten fehlen – und was die Verarbeitung kostet.</p>
        </div>
      </div>

      <div className="stat-caption fine">Aktueller Zustand jeder Quelle (nach ihrem jeweils letzten Abruf):</div>
      <div className="stat-row">
        <div className="stat">
          <div className="stat-n mono">{counts.connected ?? 0}</div>
          <div className="stat-l">jetzt verbunden</div>
        </div>
        <div className="stat">
          <div className="stat-n mono">{counts.error ?? 0}</div>
          <div className="stat-l">jetzt mit Abruffehler</div>
        </div>
        <div className="stat">
          <div className="stat-n mono">{(counts.needs_credentials ?? 0) + (counts.budget_exhausted ?? 0)}</div>
          <div className="stat-l">ohne Zugang/Budget</div>
        </div>
        <div className="stat">
          <div className="stat-n mono">{counts.disabled ?? 0}</div>
          <div className="stat-l">deaktiviert</div>
        </div>
        <div className="stat wide">
          <div className="stat-l">Ergebnis des letzten Gesamtlaufs</div>
          <div>
            {s?.job.running ? (
              <strong>
                {s.job.phase} · {s.job.progress.done}/{s.job.progress.total}
              </strong>
            ) : s?.lastCycle ? (
              <>
                {relTime(s.lastCycle.last_finished_at)} · {lastCycle?.summary?.ok ?? '?'} erfolgreich abgerufen, {lastCycle?.summary?.failed ?? '?'} nicht erfolgreich
                {lastCycle?.summary?.errors !== undefined && lastCycle.summary.failed > 0 && (
                  <>
                    {' '}
                    (davon {lastCycle.summary.errors} mit Abruffehler, {lastCycle.summary.notConnected} ohne Zugang)
                  </>
                )}
                , {lastCycle?.summary?.newItems ?? 0} neue Beiträge
              </>
            ) : (
              'noch kein Lauf'
            )}
          </div>
          <div className="fine">
            {s?.storage.posts ?? 0} Beiträge · {s?.storage.clusters ?? 0} Meldungen · {s?.storage.revisions ?? 0} Revisionen · {s?.storage.removed ?? 0} gelöscht
          </div>
        </div>
      </div>

      <div className="two-col">
        <section className="card">
          <h3>KI-Verarbeitung</h3>
          {s?.llm.enabled ? (
            <>
              <p>
                <strong>{s.llm.provider}</strong> · {s.llm.model}
                {s.llm.embeddingModel ? ` · Embeddings: ${s.llm.embeddingModel}` : ''}
              </p>
              <p className="mono">
                Heute ${s.llm.spentTodayUsd.toFixed(4)} von ${s.llm.dailyBudgetUsd.toFixed(2)} · Monat ${Number(s.llm.month.cost).toFixed(4)} · {s.llm.month.calls} Aufrufe ({s.llm.month.failed ?? 0} fehlgeschlagen)
              </p>
              <p className="fine">
                Preise laut Konfiguration: ${s.llm.pricing.inputPerMTok}/M Input-Token, ${s.llm.pricing.outputPerMTok}/M Output-Token · max. {s.llm.maxClustersPerRun} Analysen pro Lauf · {s.llm.cacheEntries} gecachte Ergebnisse (unveränderte Inhalte werden nicht erneut analysiert)
              </p>
              {s.llm.byPurpose.length > 0 && (
                <table className="table small">
                  <tbody>
                    {s.llm.byPurpose.map((p) => (
                      <tr key={p.purpose}>
                        <td>{p.purpose}</td>
                        <td className="num mono">{p.calls}×</td>
                        <td className="num mono">
                          {p.inTok}/{p.outTok} Tok.
                        </td>
                        <td className="num mono">${Number(p.cost).toFixed(4)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {s.llm.recentErrors.map((e, i) => (
                <div key={i} className="warn-inline">
                  {fmtDateTime(e.at)} {e.purpose}: {e.error}
                </div>
              ))}
            </>
          ) : (
            <>
              <p>
                <span className="led led-off" /> <strong>Nicht konfiguriert.</strong> Zusammenfassungen sind wörtliche Quellenauszüge; Einordnung und Relevanz sind regelbasiert und vollständig nachvollziehbar. Positions- und Widerspruchsanalysen sowie KI-Antworten in der Recherche entfallen.
              </p>
              <p className="fine">Aktivieren über <code>.env</code>: <code>LLM_PROVIDER=openai</code> (oder <code>anthropic</code>, <code>openai-compatible</code> für lokales Ollama) plus <code>LLM_API_KEY</code>, <code>LLM_MODEL</code> und Preise für die Kostenrechnung. Siehe README.</p>
            </>
          )}
          <p className="fine">Zusammenfassungen: {(s?.llm.summaries ?? []).map((x) => `${x.n} ${x.method === 'llm' ? 'KI' : x.method === 'extractive' ? 'extraktiv' : x.method}`).join(' · ')}</p>
        </section>
        <section className="card">
          <h3>X (Twitter)</h3>
          {s?.x.configured ? (
            <p className="mono">
              Ausgaben diesen Monat ${s.x.spentMonthUsd.toFixed(3)} von ${s.x.monthlyBudgetUsd.toFixed(2)} (Limit)
            </p>
          ) : (
            <p>
              <span className="led led-off" /> <strong>Nicht verbunden.</strong> Die X API ist kostenpflichtig (Pay-per-use, ca. ${s?.x.prices.postRead ?? 0.005} je gelesenem Post, ${s?.x.prices.userRead ?? 0.01} je Profilabruf). Ohne Bearer Token werden keine X-Inhalte gelesen – es wird nicht gescrapt.
            </p>
          )}
          <p className="fine">
            Einrichtung: Developer-Account unter console.x.com, Guthaben aufladen, Bearer Token als <code>X_BEARER_TOKEN</code> in <code>.env</code> eintragen, <code>X_MONTHLY_BUDGET_USD</code> setzen. Handles der Watchlist werden vor jeder Zuordnung per API mit dem Anzeigenamen abgeglichen; gelöschte Posts werden wöchentlich entfernt.
          </p>
        </section>
      </div>

      <section className="brief-sec">
        <h2>Datenlücken</h2>
        <ul className="gaps">
          {(src.data?.gaps ?? []).map((g) => (
            <li key={g.name}>
              <strong>{g.name}</strong> <span className="fine">(geprüft {g.checked})</span>: {g.detail}
            </li>
          ))}
        </ul>
      </section>

      <section className="brief-sec">
        <h2>Quellen ({list.length})</h2>
        <div className="table-wrap">
          <table className="table sources-table">
            <thead>
              <tr>
                <th>Status</th>
                <th>Quelle</th>
                <th>Typ / Rolle</th>
                <th>Zuletzt erfolgreich</th>
                <th className="num">Beiträge</th>
                <th>Hinweis</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.map((x) => {
                const c = CONN[x.connection] ?? { label: x.connection, cls: 'led-off' };
                return (
                  <tr key={x.id} className={x.enabled ? '' : 'muted-row'}>
                    <td>
                      <span className={`led ${c.cls}`} /> {c.label}
                    </td>
                    <td>
                      <ExternalLink href={x.url}>{x.name}</ExternalLink>
                      {x.detail && <div className="fine mono">{x.detail}</div>}
                    </td>
                    <td>
                      {KIND[x.kind] ?? x.kind}
                      <div className="fine">{ROLE_LABEL[x.role] ?? x.role}</div>
                    </td>
                    <td>
                      {x.lastSuccessAt ? relTime(x.lastSuccessAt) : <span className="muted">nie</span>}
                      <div className="fine">{x.lastAttemptAt ? `Versuch ${relTime(x.lastAttemptAt)}` : ''}</div>
                    </td>
                    <td className="num mono">
                      {x.items}
                      <div className="fine">{x.lastNewItems ? `+${x.lastNewItems}` : ''}</div>
                    </td>
                    <td className="hint-cell">
                      {x.readinessMessage || x.lastError ? <span className="err-text">{x.readinessMessage ?? x.lastError}</span> : x.statusMessage ? <span className="fine">{x.statusMessage}</span> : null}
                      {x.failures > 1 && <div className="fine">{x.failures} Fehlversuche in Folge · nächster Versuch {relTime(x.nextRunAt)?.replace('vor', 'in ca.')}</div>}
                      <details>
                        <summary className="fine">Nutzungsbedingungen</summary>
                        <div className="fine">{x.terms}</div>
                      </details>
                    </td>
                    <td className="actions">
                      <button type="button" className="btn-small" disabled={!x.enabled || busy === x.id} onClick={() => runOne(x.id)}>
                        {busy === x.id ? '…' : 'Abrufen'}
                      </button>
                      <button type="button" className="btn-small" onClick={() => toggle(x)}>
                        {x.enabled ? 'Deaktivieren' : 'Aktivieren'}
                      </button>
                      <button type="button" className="btn-small danger" onClick={() => remove(x)}>
                        Löschen
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="brief-sec">
        <h2>Quelle hinzufügen</h2>
        <form className="form-grid" onSubmit={submit}>
          <label>
            Art
            <select value={add.kind} onChange={(e) => setAdd({ ...add, kind: e.target.value })}>
              <option value="rss">RSS/Atom-Feed</option>
              <option value="github">GitHub-Releases</option>
              <option value="arxiv">arXiv-Suchanfrage</option>
            </select>
          </label>
          {add.kind === 'rss' && (
            <label className="span2">
              Feed-URL
              <input required type="url" value={add.url} onChange={(e) => setAdd({ ...add, url: e.target.value })} placeholder="https://example.com/feed.xml" />
            </label>
          )}
          {add.kind === 'github' && (
            <label className="span2">
              Repository (owner/name)
              <input required value={add.repo} onChange={(e) => setAdd({ ...add, repo: e.target.value })} placeholder="ollama/ollama" />
            </label>
          )}
          {add.kind === 'arxiv' && (
            <label className="span2">
              arXiv-Suchanfrage
              <input required value={add.query} onChange={(e) => setAdd({ ...add, query: e.target.value })} placeholder='cat:cs.LG AND abs:"mixture of experts"' />
            </label>
          )}
          {add.kind === 'rss' && (
            <>
              <label>
                Rolle
                <select value={add.role} onChange={(e) => setAdd({ ...add, role: e.target.value })}>
                  {Object.entries(ROLE_LABEL).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Herausgeber
                <input value={add.publisher} onChange={(e) => setAdd({ ...add, publisher: e.target.value })} placeholder="für die Unabhängigkeitsprüfung" />
              </label>
            </>
          )}
          <div className="form-actions">
            <button className="btn primary" type="submit">
              Prüfen &amp; hinzufügen
            </button>
            {msg && <span className="fine">{msg}</span>}
          </div>
        </form>
        <p className="fine">Neue Feeds werden vor dem Speichern abgerufen und validiert. Interne Netzwerkziele (localhost, private IP-Bereiche) sind blockiert.</p>
      </section>

      <section className="brief-sec">
        <h2>Abrufprotokoll</h2>
        <div className="table-wrap">
          <table className="table small">
            <tbody>
              {(s?.recentLog ?? []).map((l) => (
                <tr key={l.id}>
                  <td className="mono">{fmtDateTime(l.started_at)}</td>
                  <td>{l.name ?? l.source_id}</td>
                  <td>
                    <span className={`led ${l.status === 'ok' || l.status === 'not_modified' ? 'led-ok' : l.status === 'running' ? 'led-warn' : 'led-err'}`} /> {l.status === 'not_modified' ? 'unverändert (304)' : l.status}
                  </td>
                  <td className="num mono">{l.new_items ? `+${l.new_items}` : ''}</td>
                  <td className="num mono">{l.duration_ms ? `${l.duration_ms} ms` : ''}</td>
                  <td className="err-text">{l.error?.slice(0, 140)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
