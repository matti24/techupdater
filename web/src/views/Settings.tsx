import { useEffect, useState } from 'react';
import { api } from '../api';
import { useApp } from '../App';
import { useData, relTime } from '../util';

interface Preview {
  scanned: number;
  total: number;
  items: { id: number; title: string; url: string; clusterId: number | null; at: string | null; matched: string[]; inTitle: string[] }[];
}

const splitKw = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);

/** Which recent posts these keywords would match – to spot misassignments before saving. */
function TopicPreview({ keywords }: { keywords: string }) {
  const { openCluster } = useApp();
  const [p, setP] = useState<Preview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    const kws = splitKw(keywords);
    if (!kws.length) {
      setP(null);
      return;
    }
    let live = true;
    const t = setTimeout(async () => {
      try {
        const r = await api.post<Preview>('/api/topics/preview', { keywords: kws.slice(0, 60) });
        if (live) {
          setP(r);
          setErr(null);
        }
      } catch (e) {
        if (live) setErr((e as Error).message);
      }
    }, 350);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [keywords]);
  if (err) return <div className="error-box">Vorschau fehlgeschlagen: {err}</div>;
  if (!p) return null;
  return (
    <div className="topic-preview" aria-live="polite">
      <div className="fine">
        Vorschau: <strong>{p.total}</strong> von {p.scanned} Beiträgen der letzten 14 Tage passen. Treffer nur im Text (nicht in der Schlagzeile) sind häufiger Fehlzuordnungen.
      </div>
      <ul>
        {p.items.slice(0, 8).map((i) => (
          <li key={i.id}>
            {i.clusterId ? (
              <button type="button" className="link-btn" onClick={() => openCluster(i.clusterId)}>
                {i.title}
              </button>
            ) : (
              <span>{i.title}</span>
            )}{' '}
            <span className="fine">
              · {relTime(i.at)} · {i.inTitle.length ? `Schlagzeile: ${i.inTitle.join(', ')}` : <em>nur im Text: {i.matched.join(', ')}</em>}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

interface Topic {
  id: string;
  name: string;
  description: string;
  keywords: string[];
  enabled: boolean;
  clusters: number;
}

function TopicEditor({ t, onSaved }: { t: Topic; onSaved: () => void }) {
  const [kw, setKw] = useState(t.keywords.join(', '));
  const [desc, setDesc] = useState(t.description);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState(false);
  const dirty = kw !== t.keywords.join(', ') || desc !== t.description;
  const save = async () => {
    setSaving(true);
    await api.patch(`/api/topics/${t.id}`, { keywords: kw.split(',').map((s) => s.trim()).filter(Boolean), description: desc });
    setSaving(false);
    onSaved();
  };
  return (
    <div className={`topic-card ${t.enabled ? '' : 'off'}`}>
      <div className="topic-head">
        <strong>{t.name}</strong>
        <span className="fine mono">{t.clusters} Meldungen</span>
        <label className="check">
          <input
            type="checkbox"
            checked={t.enabled}
            onChange={async (e) => {
              await api.patch(`/api/topics/${t.id}`, { enabled: e.target.checked });
              onSaved();
            }}
          />{' '}
          aktiv
        </label>
        <button
          type="button"
          className="btn-small danger"
          onClick={async () => {
            if (confirm(`Thema „${t.name}“ löschen?`)) {
              await api.del(`/api/topics/${t.id}`);
              onSaved();
            }
          }}
        >
          Löschen
        </button>
      </div>
      <label className="fine">
        Beschreibung
        <input value={desc} onChange={(e) => setDesc(e.target.value)} />
      </label>
      <label className="fine">
        Suchbegriffe (Komma-getrennt; kurze Großbuchstaben-Kürzel wie „GPU“ werden exakt gesucht)
        <textarea rows={3} value={kw} onChange={(e) => setKw(e.target.value)} />
      </label>
      <div className="topic-actions">
        {dirty && (
          <button type="button" className="btn-small primary" onClick={save} disabled={saving}>
            {saving ? 'Ordne neu zu …' : 'Speichern & neu zuordnen'}
          </button>
        )}
        {!dirty && (
          <button type="button" className="btn-small" aria-expanded={preview} onClick={() => setPreview((v) => !v)}>
            {preview ? 'Vorschau ausblenden' : 'Vorschau passender Meldungen'}
          </button>
        )}
      </div>
      {(dirty || preview) && <TopicPreview keywords={kw} />}
    </div>
  );
}

export function SettingsView() {
  const { reloadOverview } = useApp();
  const topics = useData<Topic[]>('/api/topics');
  const [nt, setNt] = useState({ name: '', keywords: '' });
  const [msg, setMsg] = useState<string | null>(null);
  const reload = () => {
    topics.reload();
    reloadOverview();
  };
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.post('/api/topics', { name: nt.name, keywords: nt.keywords.split(',').map((s) => s.trim()).filter(Boolean) });
      setNt({ name: '', keywords: '' });
      setMsg('Thema angelegt; vorhandene Beiträge wurden neu zugeordnet.');
      reload();
    } catch (err) {
      setMsg((err as Error).message);
    }
  };
  return (
    <div className="view settings">
      <div className="view-head">
        <div>
          <h1>Themen</h1>
          <p className="sub">Themen bestimmen Relevanz und Filter. Die Zuordnung ist transparent: In jeder Meldung sehen Sie, welche Begriffe gepasst haben.</p>
        </div>
      </div>
      <div className="topic-grid">
        {(topics.data ?? []).map((t) => (
          <TopicEditor key={`${t.id}-${t.keywords.length}-${t.enabled}`} t={t} onSaved={reload} />
        ))}
      </div>
      <section className="brief-sec">
        <h2>Neues Thema</h2>
        <form className="form-grid" onSubmit={add}>
          <label>
            Name
            <input required minLength={2} value={nt.name} onChange={(e) => setNt({ ...nt, name: e.target.value })} placeholder="z. B. Quantencomputing" />
          </label>
          <label className="span2">
            Suchbegriffe
            <input required value={nt.keywords} onChange={(e) => setNt({ ...nt, keywords: e.target.value })} placeholder="quantum, qubit, QPU, error correction" />
          </label>
          <div className="form-actions">
            <button className="btn primary" type="submit">
              Anlegen
            </button>
            {msg && <span className="fine">{msg}</span>}
          </div>
        </form>
        {nt.keywords.trim() && <TopicPreview keywords={nt.keywords} />}
      </section>
    </div>
  );
}
