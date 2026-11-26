import { useState } from 'react';
import { api } from '../api';
import { useApp } from '../App';
import { useData } from '../util';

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
      {dirty && (
        <button type="button" className="btn-small primary" onClick={save} disabled={saving}>
          {saving ? 'Ordne neu zu …' : 'Speichern & neu zuordnen'}
        </button>
      )}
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
      </section>
    </div>
  );
}
