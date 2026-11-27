import { useMemo } from 'react';
import type { ClusterItem } from '../types';
import { useApp } from '../App';
import { useData, useRoute, setParam, fmtDay, fmtDateTime, fmtDate } from '../util';
import { Empty, ExternalLink } from '../components/bits';
import { entityHref, EvidenceTag } from '../components/EventCard';

interface TL {
  items: ClusterItem[];
  entity: { id: string; name: string; type: string; ticker: string | null } | null;
  events: { id: number; cluster_id: number; at: string; type: string; note: string; post_title: string | null; post_url: string | null }[];
  positionChanges: any[];
  positionChangesAvailable: boolean;
}

const EV: Record<string, string> = {
  release: 'Neuer Release',
  new_info: 'Ergänzende Information',
  correction: 'Korrektur / neue Version',
  content_updated: 'Quelle geändert',
  dispute: 'Widerspruch',
  removed: 'Entfernt',
  created: 'Erstmeldung',
};

const MATERIAL_EVENTS = new Set(['release', 'new_info', 'correction', 'content_updated', 'dispute', 'removed']);

export function TimelineView() {
  const route = useRoute();
  const { overview, openCluster, refreshKey } = useApp();
  const topic = route.params.get('topic') ?? '';
  const days = route.params.get('days') ?? '30';
  const entity = route.params.get('entity') ?? '';
  const { data } = useData<TL>(`/api/timeline?days=${days}${topic ? `&topic=${topic}` : ''}${entity ? `&entity=${encodeURIComponent(entity)}` : ''}`, [refreshKey]);
  const { data: ents } = useData<{ id: string; name: string; type: string; ticker: string | null; watched: boolean; mentionClusters: number }[]>('/api/entities');
  const choices = useMemo(() => (ents ?? []).filter((e) => e.watched || e.mentionClusters > 0 || e.id === entity), [ents, entity]);

  const days_ = useMemo(() => {
    if (!data) return [];
    const evByCluster = new Map<number, TL['events']>();
    for (const e of data.events) evByCluster.set(e.cluster_id, [...(evByCluster.get(e.cluster_id) ?? []), e]);
    const groups = new Map<string, { item: ClusterItem; events: TL['events'] }[]>();
    for (const it of data.items) {
      const d = (it.eventDate ?? it.firstSeenAt).slice(0, 10);
      // Only material steps: further reports without new facts are not part of the development.
      groups.set(d, [...(groups.get(d) ?? []), { item: it, events: (evByCluster.get(it.id) ?? []).filter((e) => MATERIAL_EVENTS.has(e.type)) }]);
    }
    return [...groups.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [data]);

  return (
    <div className="view timeline">
      <div className="view-head">
        <div>
          <h1>Zeitleiste</h1>
          <p className="sub">Entwicklung pro Thema nach Ereignisdatum – mit Folge-Releases, ergänzenden Informationen und Korrekturen.</p>
        </div>
      </div>
      <div className="toolbar">
        <div className="seg" role="tablist" aria-label="Thema">
          <button type="button" role="tab" aria-selected={!topic} className={!topic ? 'on' : ''} onClick={() => setParam('topic', undefined)}>
            Alle Themen
          </button>
          {overview?.topics
            .filter((t) => t.enabled)
            .map((t) => (
              <button key={t.id} type="button" role="tab" aria-selected={topic === t.id} className={topic === t.id ? 'on' : ''} onClick={() => setParam('topic', t.id)}>
                {t.name}
              </button>
            ))}
        </div>
        <select aria-label="Unternehmen oder Person" value={entity} onChange={(e) => setParam('entity', e.target.value || undefined)}>
          <option value="">Alle Unternehmen &amp; Personen</option>
          <optgroup label="Unternehmen">
            {choices
              .filter((e) => e.type !== 'person')
              .map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                  {e.ticker ? ` (${e.ticker})` : ''}
                </option>
              ))}
          </optgroup>
          <optgroup label="Personen">
            {choices
              .filter((e) => e.type === 'person')
              .map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
          </optgroup>
        </select>
        {data?.entity && (
          <a className="fine" href={entityHref(data.entity.id)}>
            {data.entity.type === 'person' ? 'Personenansicht' : 'Unternehmensansicht'} {data.entity.name} →
          </a>
        )}
        <select aria-label="Zeitraum" value={days} onChange={(e) => setParam('days', e.target.value)}>
          <option value="7">7 Tage</option>
          <option value="14">14 Tage</option>
          <option value="30">30 Tage</option>
          <option value="90">90 Tage</option>
        </select>
      </div>

      {!data?.positionChangesAvailable ? (
        <p className="fine tl-note">
          Veränderte Positionen: nicht ausgewiesen – dafür sind vergleichbare frühere und aktuelle Aussagen derselben verifizierten Person und eine KI-Prüfung des Kontexts nötig; derzeit ist keine KI konfiguriert.
        </p>
      ) : (
      <section className="pos-changes">
        <h2>Veränderte Positionen</h2>
        {!data.positionChanges.length ? (
          <p className="fine">Keine belegten Positionswechsel im Datenbestand. Es werden nur vergleichbare Aussagen derselben verifizierten Person gegenübergestellt.</p>
        ) : (
          data.positionChanges.map((c) => (
            <div key={c.id} className="pos-change">
              <div>
                <strong>{c.entity_name}</strong>: {c.summary}
              </div>
              <div className="fine">Kontext: {c.context_note}</div>
              <div className="pos-pair">
                <blockquote className="quote">
                  <div className="mono fine">{fmtDate(c.a_date)} · früher</div>
                  {c.a_text} <ExternalLink href={c.a_url}>Quelle ↗</ExternalLink>
                </blockquote>
                <blockquote className="quote">
                  <div className="mono fine">{fmtDate(c.b_date)} · aktuell</div>
                  {c.b_text} <ExternalLink href={c.b_url}>Quelle ↗</ExternalLink>
                </blockquote>
              </div>
            </div>
          ))
        )}
      </section>
      )}

      {data && !days_.length && <Empty title="Keine Meldungen im gewählten Zeitraum" />}
      <ol className="tl">
        {days_.map(([day, entries]) => (
          <li key={day} className="tl-day">
            <div className="tl-date">{fmtDay(day)}</div>
            <ul>
              {entries.map(({ item, events }) => (
                <li key={item.id} className="tl-item">
                  <button type="button" className="tl-main" onClick={() => openCluster(item.id)}>
                    <span className="tl-badges">
                      <span className="kicker">{item.market?.labels?.length ? item.market.labels.slice(0, 2).join(' · ') : item.claimLabel}</span>
                      {events.some((e) => e.type === 'correction') && <span className="flag flag-corr">Korrektur</span>}
                      {events.some((e) => e.type === 'new_info' || e.type === 'release') && <span className="flag flag-upd">Neue Fakten</span>}
                      <EvidenceTag item={item} />
                    </span>
                    <span className="tl-title">{item.title}</span>
                    <span className="fine">
                      {item.publishers.slice(0, 3).join(', ')}
                      {item.postCount > 1 ? ` · ${item.postCount} Quellen` : ''}
                    </span>
                  </button>
                  {((item.market?.companies.length ?? 0) > 0 || item.entities.some((e) => e.watched)) && (
                    <div className="tl-ents">
                      {(item.market?.companies.length ? item.market.companies.map((c) => ({ id: c.id, name: c.name, ticker: c.ticker })) : item.entities.filter((e) => e.watched).map((e) => ({ id: e.id, name: e.name, ticker: null as string | null })))
                        .slice(0, 4)
                        .map((c) => (
                          <a key={c.id} className="who" href={entityHref(c.id)}>
                            {c.name}
                            {c.ticker && <span className="ticker mono">{c.ticker}</span>}
                          </a>
                        ))}
                    </div>
                  )}
                  {events.length > 0 && (
                    <ul className="tl-events">
                      {events.slice(0, 6).map((e) => (
                        <li key={e.id} className={`ev-${e.type}`}>
                          <span className="mono fine">{fmtDateTime(e.at)}</span> <span className="ev-type">{EV[e.type] ?? e.type}</span> <span className="fine">{e.note}</span>
                        </li>
                      ))}
                      {events.length > 6 && <li className="fine">+ {events.length - 6} weitere</li>}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
    </div>
  );
}
