import { useState } from 'react';
import { api } from '../api';
import { useApp } from '../App';
import { useData, relTime } from '../util';
import { ExternalLink } from '../components/bits';
import { entityHref } from '../components/EventCard';

interface Entity {
  id: string;
  type: 'person' | 'org' | 'project';
  name: string;
  aliases: string[];
  role: string;
  topics: string[];
  homepage: string | null;
  github: string | null;
  x_handle: string | null;
  x_status: string;
  verification: { method: string; url?: string; result?: string; at?: string }[];
  watched: boolean;
  mentionClusters: number;
  lastMention: string | null;
  authoredPosts: number;
  channels: { id: string; name: string; connection: string; enabled: number }[];
  ticker: string | null;
  lastEvent: { clusterId: number; title: string; at: string; labels: string[] } | null;
  lastStatement: { clusterId: number; claim: string; origin: 'own' | 'reported'; at: string | null; publisher: string; url?: string } | null;
}

interface Suggestions {
  entities: { id: string; name: string; type: string; role: string; topics: string[]; reasons: string[]; verification: { method: string; url?: string }[]; x_handle: string | null; x_status: string }[];
  sources: { id: string; name: string; kind: string; role: string; publisher: string; url?: string; reason: string; action: 'enable' | 'restore' }[];
}

const X_STATUS: Record<string, string> = {
  none: 'kein Handle',
  unverified: 'Handle unverifiziert – Prüfung über X API nach Verbindung',
  verified: 'per X API verifiziert',
  mismatch: 'Anzeigename passt nicht – keine Zuordnung',
  not_found: 'Handle nicht gefunden',
};

export function WatchlistView() {
  const { overview, openCluster } = useApp();
  const ents = useData<Entity[]>('/api/entities');
  const sugg = useData<Suggestions>('/api/suggestions');
  const [form, setForm] = useState({ type: 'person', name: '', role: '', aliases: '', homepage: '', x_handle: '', topics: [] as string[] });
  const [msg, setMsg] = useState<string | null>(null);

  const toggle = async (id: string, watched: boolean) => {
    await api.patch(`/api/entities/${id}`, { watched });
    ents.reload();
    sugg.reload();
  };
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    try {
      await api.post('/api/entities', {
        type: form.type,
        name: form.name.trim(),
        role: form.role,
        aliases: form.aliases.split(',').map((s) => s.trim()).filter(Boolean),
        homepage: form.homepage || null,
        x_handle: form.x_handle || null,
        topics: form.topics,
        watched: true,
      });
      setForm({ type: 'person', name: '', role: '', aliases: '', homepage: '', x_handle: '', topics: [] });
      setMsg('Hinzugefügt. Erwähnungen werden ab sofort zugeordnet; ein X-Handle wird vor jeder Zuordnung über die X API geprüft.');
      ents.reload();
    } catch (err) {
      setMsg(`Fehler: ${(err as Error).message}`);
    }
  };
  const actSource = async (s: Suggestions['sources'][number]) => {
    if (s.action === 'enable') await api.patch(`/api/sources/${s.id}`, { enabled: true });
    else await api.post('/api/sources/restore', { id: s.id });
    sugg.reload();
  };

  const watched = (ents.data ?? []).filter((e) => e.watched);
  const topicName = (id: string) => overview?.topics.find((t) => t.id === id)?.name ?? id;

  return (
    <div className="view watchlist">
      <div className="view-head">
        <div>
          <h1>Watchlist</h1>
          <p className="sub">
            Personen, Unternehmen und Projekte, die Sie verfolgen. Beiträge werden einer Person nur zugeordnet, wenn ihre Identität über einen belegten Kanal (eigene Website, verifizierter X-Account) feststeht – sonst gelten sie als Erwähnung. Gewichtung nie nach Followerzahl.
          </p>
        </div>
      </div>

      <table className="table">
        <thead>
          <tr>
            <th>Name &amp; Rolle</th>
            <th>Letztes wichtiges Ereignis</th>
            <th>Letzte belegte Aussage</th>
            <th className="num">Meldungen</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {watched.map((e) => (
            <tr key={e.id}>
              <td>
                <a className="strong" href={entityHref(e.id)} title={e.type === 'person' ? 'Personenansicht' : 'Unternehmensansicht'}>
                  {e.name}
                </a>
                {e.ticker && (
                  <a className="ticker mono" href={entityHref(e.ticker)}>
                    {e.ticker}
                  </a>
                )}
                <div className="wl-role">{e.role || (e.type === 'person' ? 'Person' : 'Unternehmen')}</div>
                <div className="fine">{e.topics.map(topicName).join(', ')}</div>
                <details className="wl-channels">
                  <summary className="fine">Kanäle &amp; Identitätsbelege</summary>
                  <div className="channels">
                {e.homepage && <ExternalLink href={e.homepage}>Website</ExternalLink>}
                {e.github && <ExternalLink href={`https://github.com/${e.github}`}>GitHub</ExternalLink>}
                {e.channels.map((c) => (
                  <span key={c.id} className="fine">
                    Feed: {c.name}
                  </span>
                ))}
                {e.x_handle && (
                  <span className={`x-status xs-${e.x_status}`} title={X_STATUS[e.x_status]}>
                    @{e.x_handle} · {X_STATUS[e.x_status] ?? e.x_status}
                  </span>
                )}
                {e.verification.length > 0 && (
                  <details className="verif-details">
                    <summary className="fine">Identitätsbelege ({e.verification.length})</summary>
                    <ul>
                      {e.verification.map((v, i) => (
                        <li key={i} className="fine">
                          {v.method}: {v.url ? <ExternalLink href={v.url}>{v.url}</ExternalLink> : null} {v.result ? `– ${v.result}` : ''}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
                  </div>
                </details>
              </td>
              <td className="wl-last">
                {e.lastEvent ? (
                  <>
                    <button type="button" className="link-btn" onClick={() => openCluster(e.lastEvent!.clusterId)}>
                      {e.lastEvent.title}
                    </button>
                    <div className="fine">
                      {e.lastEvent.labels.slice(0, 1).join('')}
                      {e.lastEvent.labels.length ? ' · ' : ''}
                      {relTime(e.lastEvent.at)}
                    </div>
                  </>
                ) : (
                  <span className="fine">– in 60 Tagen keins</span>
                )}
              </td>
              <td className="wl-last">
                {e.lastStatement ? (
                  <>
                    <button type="button" className="link-btn" onClick={() => openCluster(e.lastStatement!.clusterId)}>
                      {e.lastStatement.origin === 'own' ? `„${e.lastStatement.claim}“` : e.lastStatement.claim}
                    </button>
                    <div className="fine">
                      {e.lastStatement.origin === 'own' ? 'Original' : `laut ${e.lastStatement.publisher} · Original nicht geprüft`} · {relTime(e.lastStatement.at)}
                      {e.lastStatement.url && (
                        <>
                          {' · '}
                          <ExternalLink href={e.lastStatement.url}>Beleg ↗</ExternalLink>
                        </>
                      )}
                    </div>
                  </>
                ) : (
                  <span className="fine">{e.type === 'person' ? '– keine im Datenbestand' : '–'}</span>
                )}
              </td>
              <td className="num mono">
                {e.mentionClusters}
                <div className="fine">{e.lastMention ? relTime(e.lastMention) : ''}</div>
                {e.authoredPosts > 0 && <div className="fine">{e.authoredPosts} eigene</div>}
              </td>
              <td>
                <button type="button" className="btn-small" onClick={() => toggle(e.id, false)} aria-label={`${e.name} von der Watchlist entfernen`}>
                  Entfernen
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <section className="brief-sec">
        <h2>Vorschläge</h2>
        <p className="sub">Begründet über Rolle, Themenbezug und tatsächliche Erwähnungen in Ihren Meldungen der letzten 14 Tage.</p>
        <div className="sugg-grid">
          {(sugg.data?.entities ?? []).slice(0, 12).map((s) => (
            <div key={s.id} className="sugg">
              <div className="sugg-head">
                <strong>{s.name}</strong>
                <button type="button" className="btn-small" onClick={() => toggle(s.id, true)}>
                  Folgen
                </button>
              </div>
              <div className="fine">
                {s.role}
                {s.topics.length ? ` · ${s.topics.join(', ')}` : ''}
              </div>
              <ul className="sugg-reasons">
                {s.reasons.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
              {s.verification.length > 0 && (
                <div className="fine">
                  Identität belegt über:{' '}
                  {s.verification.map((v, i) => (
                    <span key={i}>
                      {v.url ? <ExternalLink href={v.url}>{v.method}</ExternalLink> : v.method}
                      {i < s.verification.length - 1 ? ', ' : ''}
                    </span>
                  ))}
                </div>
              )}
              {s.x_handle && <div className="fine">X: @{s.x_handle} ({X_STATUS[s.x_status] ?? s.x_status})</div>}
            </div>
          ))}
        </div>
        {(sugg.data?.sources.length ?? 0) > 0 && (
          <>
            <h3 className="h3">Quellen-Vorschläge</h3>
            <ul className="plain">
              {sugg.data!.sources.map((s) => (
                <li key={s.id}>
                  <strong>{s.name}</strong> <span className="fine">({s.publisher}) – {s.reason}</span>{' '}
                  <button type="button" className="btn-small" onClick={() => actSource(s)}>
                    {s.action === 'enable' ? 'Aktivieren' : 'Wiederherstellen'}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section className="brief-sec">
        <h2>Eintrag hinzufügen</h2>
        <form className="form-grid" onSubmit={add}>
          <label>
            Typ
            <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
              <option value="person">Person</option>
              <option value="org">Unternehmen</option>
              <option value="project">Projekt</option>
            </select>
          </label>
          <label>
            Name*
            <input required minLength={2} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="z. B. Lisa Su" />
          </label>
          <label>
            Rolle
            <input value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })} placeholder="z. B. CEO AMD" />
          </label>
          <label>
            Alternative Namen (Komma-getrennt)
            <input value={form.aliases} onChange={(e) => setForm({ ...form, aliases: e.target.value })} />
          </label>
          <label>
            Offizielle Website (Identitätsbeleg)
            <input type="url" value={form.homepage} onChange={(e) => setForm({ ...form, homepage: e.target.value })} placeholder="https://…" />
          </label>
          <label>
            X-Handle (wird per API geprüft)
            <input value={form.x_handle} onChange={(e) => setForm({ ...form, x_handle: e.target.value })} placeholder="@handle" pattern="@?\w{1,15}" />
          </label>
          <fieldset className="topics-pick">
            <legend>Themen</legend>
            {overview?.topics.map((t) => (
              <label key={t.id} className="check">
                <input
                  type="checkbox"
                  checked={form.topics.includes(t.id)}
                  onChange={(e) => setForm({ ...form, topics: e.target.checked ? [...form.topics, t.id] : form.topics.filter((x) => x !== t.id) })}
                />{' '}
                {t.name}
              </label>
            ))}
          </fieldset>
          <div className="form-actions">
            <button className="btn primary" type="submit">
              Hinzufügen
            </button>
            {msg && <span className="fine">{msg}</span>}
          </div>
        </form>
      </section>
    </div>
  );
}
