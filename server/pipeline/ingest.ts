import type { AppConfig } from '../config.ts';
import type { DB, Row } from '../db.ts';
import { all, one, run, nowIso, j, tx } from '../db.ts';
import type { SafeFetch } from '../net/fetcher.ts';
import { getConnector } from '../connectors/registry.ts';
import type { RawItem, ConnectorResult } from '../connectors/types.ts';
import { htmlToText, canonicalUrl, sha1, truncate, looksLikeInjection, titleKey } from './text.ts';

const MAX_STORED_CHARS = 6000;

export function loadSource(db: DB, id: string): (Row & { config: Record<string, any> }) | undefined {
  const s = one(db, 'SELECT * FROM sources WHERE id = ?', id);
  return s ? { ...s, config: j(s.config, {}) } : undefined;
}

function ftsUpsert(db: DB, id: number, title: string, content: string, author: string) {
  run(db, 'DELETE FROM posts_fts WHERE rowid = ?', id);
  run(db, 'INSERT INTO posts_fts(rowid, title, content, author) VALUES(?,?,?,?)', id, title, content, author);
}

export interface UpsertStats {
  newItems: number;
  updatedItems: number;
  removedItems: number;
  duplicates: number;
}

export function upsertItems(db: DB, source: Row, items: RawItem[], removedExternalIds: string[] = []): UpsertStats {
  const stats: UpsertStats = { newItems: 0, updatedItems: 0, removedItems: 0, duplicates: 0 };
  const now = nowIso();
  tx(db, () => {
    for (const it of items) {
      const text = truncate((it.text ?? htmlToText(it.html ?? '')).trim(), MAX_STORED_CHARS);
      const title = truncate(htmlToText(it.title).replace(/\s+/g, ' ').trim(), 300);
      if (!title) continue;
      const canonical = canonicalUrl(it.url);
      const links = [...new Set((it.links ?? []).map(canonicalUrl).filter((l) => l !== canonical))];
      const meta = { ...(it.meta ?? {}), ...(it.volatileMeta ?? {}) } as Record<string, any>;
      if (looksLikeInjection(`${title}\n${text}`)) meta.injectionSuspect = true;
      const hash = sha1(`${title}\n${text}\n${meta.version ?? ''}`);
      const existing = one(db, 'SELECT * FROM posts WHERE source_id = ? AND external_id = ?', source.id, it.externalId);
      if (!existing) {
        // Cross-source duplicate: the same URL already ingested via another feed (e.g. two Google blogs).
        const dup = one(db, `SELECT id, meta FROM posts WHERE canonical_url = ? AND status <> 'removed' AND kind <> 'hn_story'`, canonical);
        const key = titleKey(title);
        // Same headline from the same publisher via another feed or another search query (Google News assigns
        // different article ids per query) – one article, not a second source.
        const dupTitle =
          !dup && !meta.filing && it.kind !== 'hn_story' && it.kind !== 'hn_comment' && key.length >= 20
            ? all(db, `SELECT p.id, p.meta, p.source_id FROM posts p WHERE p.title_key = ? AND p.status <> 'removed' AND p.kind NOT IN ('hn_story','hn_comment')`, key).find((p) => {
                const pm = j<Record<string, any>>(p.meta, {});
                const pub = pm.publisher ?? one(db, 'SELECT publisher FROM sources WHERE id=?', p.source_id)?.publisher;
                return pub && pub === (meta.publisher ?? source.publisher);
              })
            : undefined;
        const same = dup && it.kind !== 'hn_story' && it.kind !== 'hn_comment' ? dup : dupTitle;
        if (same) {
          const m = j<Record<string, any>>(same.meta, {});
          m.alsoIn = [...new Set([...(m.alsoIn ?? []), source.name])];
          run(db, 'UPDATE posts SET meta = ? WHERE id = ?', JSON.stringify(m), same.id);
          stats.duplicates++;
          continue;
        }
        const r = run(
          db,
          `INSERT INTO posts(source_id,external_id,url,canonical_url,title,title_key,author,content_text,content_hash,published_at,event_date,fetched_at,updated_at,kind,meta,links)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          source.id, it.externalId, it.url, canonical, title, key, truncate(it.author ?? '', 200), text, hash, it.publishedAt ?? null, it.eventDate ?? null, now, now, it.kind, JSON.stringify(meta), JSON.stringify(links),
        );
        ftsUpsert(db, Number(r.lastInsertRowid), title, text, it.author ?? '');
        stats.newItems++;
        continue;
      }
      if (existing.content_hash !== hash) {
        const oldMeta = j<Record<string, any>>(existing.meta, {});
        const note =
          it.kind === 'paper' && Number(meta.version ?? 1) > Number(oldMeta.version ?? 1)
            ? `Neue Version v${meta.version} (vorher v${oldMeta.version ?? 1})`
            : existing.title !== title
              ? 'Titel geändert'
              : 'Inhalt geändert';
        run(db, 'INSERT INTO post_revisions(post_id,changed_at,old_title,old_excerpt,old_hash,note) VALUES(?,?,?,?,?,?)', existing.id, now, existing.title, truncate(existing.content_text, 800), existing.content_hash, note);
        run(
          db,
          `UPDATE posts SET title=?, title_key=?, content_text=?, content_hash=?, url=?, links=?, meta=?, updated_at=?, revision=revision+1, status='active' WHERE id=?`,
          title, titleKey(title), text, hash, it.url, JSON.stringify(links), JSON.stringify({ ...oldMeta, ...meta, lastRevisionNote: note }), now, existing.id,
        );
        ftsUpsert(db, existing.id, title, text, it.author ?? '');
        stats.updatedItems++;
      } else if (it.volatileMeta) {
        const oldMeta = j<Record<string, any>>(existing.meta, {});
        run(db, 'UPDATE posts SET meta=? WHERE id=?', JSON.stringify({ ...oldMeta, ...it.volatileMeta }), existing.id);
      }
    }
    for (const ext of removedExternalIds) {
      const p = one(db, `SELECT id, cluster_id FROM posts WHERE source_id=? AND external_id=? AND status<>'removed'`, source.id, ext);
      if (!p) continue;
      removePost(db, p.id, 'Von der Quelle gelöscht – Inhalt entfernt');
      stats.removedItems++;
    }
  });
  return stats;
}

/** Purges stored content of a post (deletion requests, source compliance). Keeps a tombstone so clusters stay consistent. */
export function removePost(db: DB, postId: number, note: string) {
  const p = one(db, 'SELECT id, cluster_id FROM posts WHERE id=?', postId);
  if (!p) return;
  run(db, `UPDATE posts SET status='removed', title='[entfernt]', content_text='', author='', links='[]', meta='{}', updated_at=? WHERE id=?`, nowIso(), postId);
  run(db, 'DELETE FROM posts_fts WHERE rowid=?', postId);
  run(db, `DELETE FROM post_revisions WHERE post_id=?`, postId);
  if (p.cluster_id) {
    run(db, 'INSERT INTO cluster_events(cluster_id,post_id,at,type,note) VALUES(?,?,?,?,?)', p.cluster_id, postId, nowIso(), 'removed', note);
    run(db, `UPDATE clusters SET signature='' WHERE id=?`, p.cluster_id);
  }
}

export interface SourceRunResult {
  sourceId: string;
  ok: boolean;
  stats?: UpsertStats;
  error?: string;
  connection: string;
  notModified?: boolean;
}

export async function runSource(db: DB, cfg: AppConfig, fetch: SafeFetch, sourceId: string): Promise<SourceRunResult> {
  const source = loadSource(db, sourceId);
  if (!source) throw new Error(`Quelle ${sourceId} nicht gefunden`);
  const connector = getConnector(source.kind);
  const started = nowIso();
  const t0 = Date.now();
  const logId = Number(run(db, 'INSERT INTO fetch_log(source_id, started_at, status) VALUES(?,?,?)', source.id, started, 'running').lastInsertRowid);
  const interval = Math.max(5, Number(source.interval_minutes) || cfg.ingestIntervalMinutes);
  const ready = connector.readiness({ config: cfg, source });
  if (!ready.ready) {
    const conn = ready.connection ?? 'error';
    run(db, `UPDATE sources SET connection=?, last_attempt_at=?, last_error=?, next_run_at=? WHERE id=?`, conn, started, ready.message ?? 'Nicht bereit', new Date(Date.now() + interval * 60_000).toISOString(), source.id);
    run(db, 'UPDATE fetch_log SET finished_at=?, status=?, error=?, duration_ms=? WHERE id=?', nowIso(), conn, ready.message ?? '', Date.now() - t0, logId);
    return { sourceId, ok: false, error: ready.message, connection: conn };
  }
  let result: ConnectorResult;
  try {
    result = await connector.run({ db, fetch, config: cfg, source });
  } catch (e: any) {
    const failures = Number(source.consecutive_failures) + 1;
    const backoffMin = Math.min(interval * 2 ** Math.min(failures - 1, 3), 24 * 60);
    const msg = String(e?.message ?? e).slice(0, 500);
    run(
      db,
      `UPDATE sources SET connection='error', last_attempt_at=?, last_error=?, consecutive_failures=?, next_run_at=? WHERE id=?`,
      started, msg, failures, new Date(Date.now() + backoffMin * 60_000).toISOString(), source.id,
    );
    run(db, 'UPDATE fetch_log SET finished_at=?, status=?, http_status=?, error=?, duration_ms=? WHERE id=?', nowIso(), 'error', e?.status ?? null, msg, Date.now() - t0, logId);
    return { sourceId, ok: false, error: msg, connection: 'error' };
  }
  const stats = upsertItems(db, source, result.items, result.removedExternalIds ?? []);
  const conn = result.connection ?? 'connected';
  const ok = conn === 'connected';
  const next = result.nextRunAt ?? new Date(Date.now() + interval * 60_000).toISOString();
  run(
    db,
    `UPDATE sources SET connection=?, last_attempt_at=?, last_success_at=CASE WHEN ? THEN ? ELSE last_success_at END, last_error=?, consecutive_failures=CASE WHEN ? THEN 0 ELSE consecutive_failures END,
       next_run_at=?, etag=COALESCE(?, etag), last_modified=COALESCE(?, last_modified), last_new_items=? WHERE id=?`,
    conn, started, ok ? 1 : 0, nowIso(), ok ? null : (result.message ?? null), ok ? 1 : 0, next, result.etag ?? null, result.lastModified ?? null, stats.newItems, source.id,
  );
  run(
    db,
    'UPDATE fetch_log SET finished_at=?, status=?, http_status=?, new_items=?, updated_items=?, removed_items=?, error=?, duration_ms=? WHERE id=?',
    nowIso(), result.notModified ? 'not_modified' : ok ? 'ok' : conn, result.httpStatus ?? null, stats.newItems, stats.updatedItems, stats.removedItems, ok ? null : (result.message ?? null), Date.now() - t0, logId,
  );
  run(db, `UPDATE sources SET config=json_set(config, '$.statusMessage', ?) WHERE id=?`, result.message ?? null, source.id);
  return { sourceId, ok, stats, connection: conn, notModified: result.notModified };
}

export function dueSources(db: DB): Row[] {
  return all(db, `SELECT id FROM sources WHERE enabled=1 AND (next_run_at IS NULL OR next_run_at <= ?) ORDER BY next_run_at`, nowIso());
}

