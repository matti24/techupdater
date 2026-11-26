import type { DB } from '../db.ts';
import { all, one, run, j, nowIso, tx } from '../db.ts';
import { processPending, publisherOf } from './cluster.ts';
import { rankClusters } from './rank.ts';
import { titleKey } from './text.ts';

/**
 * Removes duplicate posts that earlier versions stored twice (same headline + same publisher via two feeds or
 * two search queries). The earliest post is kept and remembers where else the article appeared.
 */
export function dedupePosts(db: DB): number {
  const sources = new Map(all(db, 'SELECT * FROM sources').map((s) => [s.id, s]));
  const rows = all(db, `SELECT * FROM posts WHERE status='active' AND kind NOT IN ('hn_story','hn_comment') ORDER BY COALESCE(fetched_at, published_at), id`);
  const seen = new Map<string, any>();
  let removed = 0;
  tx(db, () => {
    for (const p of rows) {
      const meta = j<Record<string, any>>(p.meta, {});
      if (meta.filing) continue;
      const key = p.title_key ?? titleKey(p.title);
      if (key.length < 20) continue;
      const k = `${key}|${publisherOf(p, sources)}`;
      const keep = seen.get(k);
      if (!keep) {
        seen.set(k, p);
        continue;
      }
      const km = j<Record<string, any>>(keep.meta, {});
      km.alsoIn = [...new Set([...(km.alsoIn ?? []), sources.get(p.source_id)?.name ?? p.source_id])];
      keep.meta = JSON.stringify(km);
      run(db, 'UPDATE posts SET meta=? WHERE id=?', keep.meta, keep.id);
      run(db, 'DELETE FROM posts_fts WHERE rowid=?', p.id);
      run(db, 'DELETE FROM post_revisions WHERE post_id=?', p.id);
      run(db, 'DELETE FROM posts WHERE id=?', p.id);
      removed++;
    }
  });
  return removed;
}

/**
 * Re-clusters all posts with the current rules while keeping cluster ids stable: each new cluster takes over the id
 * that most of its posts had before. Ids that disappear (merged events) become aliases, so direct links like
 * `?c=310`, bookmarks and read state keep working.
 */
export function rebuildClustersStable(db: DB) {
  const before = new Map<number, number>(all(db, `SELECT id, cluster_id FROM posts WHERE cluster_id IS NOT NULL`).map((r) => [r.id, r.cluster_id]));
  const oldIds = new Set(all(db, 'SELECT id FROM clusters').map((r) => r.id as number));
  const oldSummaries = new Map(all(db, `SELECT id, summary, summary_signature, summary_method FROM clusters`).map((r) => [r.id as number, r]));
  tx(db, () => {
    db.exec(`DELETE FROM clusters; DELETE FROM cluster_events;
             UPDATE posts SET cluster_id=NULL, processed_hash=NULL, novelty=NULL, novelty_note=NULL, meta=json_remove(meta,'$.copyOf');`);
    // Keep the autoincrement counter above all old ids so new and old ids never collide.
    const max = Math.max(0, ...oldIds, Number(one(db, `SELECT MAX(old_id) m FROM cluster_aliases`)?.m ?? 0));
    run(db, `INSERT OR REPLACE INTO sqlite_sequence(name, seq) VALUES('clusters', ?)`, max);
  });
  processPending(db);

  const taken = new Set<number>();
  const clusters = all(db, 'SELECT id FROM clusters ORDER BY first_seen_at, id').map((r) => r.id as number);
  tx(db, () => {
    for (const cid of clusters) {
      const votes = new Map<number, number>();
      for (const p of all(db, 'SELECT id FROM posts WHERE cluster_id=?', cid)) {
        const o = before.get(p.id);
        if (o !== undefined) votes.set(o, (votes.get(o) ?? 0) + 1);
      }
      const ranked = [...votes.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
      let finalId = cid;
      const pick = ranked.find(([o]) => !taken.has(o));
      if (pick) {
        finalId = pick[0];
        taken.add(finalId);
        run(db, 'UPDATE clusters SET id=? WHERE id=?', finalId, cid);
        run(db, 'UPDATE posts SET cluster_id=? WHERE cluster_id=?', finalId, cid);
        run(db, 'UPDATE cluster_events SET cluster_id=? WHERE cluster_id=?', finalId, cid);
      }
      // Re-use an existing summary when membership did not change (avoids re-running a paid analysis).
      const prev = oldSummaries.get(finalId);
      if (prev?.summary) run(db, `UPDATE clusters SET summary=?, summary_signature=?, summary_method=? WHERE id=? AND signature=?`, prev.summary, prev.summary_signature, prev.summary_method, finalId, prev.summary_signature);
    }
    // Old ids that no longer exist point to the cluster that took most of their posts.
    const now = nowIso();
    const finalOf = new Map<number, number>(all(db, 'SELECT id, cluster_id FROM posts WHERE cluster_id IS NOT NULL').map((r) => [r.id, r.cluster_id]));
    const flows = new Map<number, Map<number, number>>();
    for (const [pid, o] of before) {
      const f = finalOf.get(pid);
      if (f === undefined) continue;
      if (!flows.has(o)) flows.set(o, new Map());
      flows.get(o)!.set(f, (flows.get(o)!.get(f) ?? 0) + 1);
    }
    for (const o of oldIds) {
      if (taken.has(o)) {
        run(db, 'DELETE FROM cluster_aliases WHERE old_id=?', o);
        continue;
      }
      const best = [...(flows.get(o) ?? new Map()).entries()].sort((a, b) => b[1] - a[1])[0];
      if (best) run(db, 'INSERT OR REPLACE INTO cluster_aliases(old_id, new_id, created_at) VALUES(?,?,?)', o, best[0], now);
    }
    // Earlier aliases whose target vanished follow the target's own alias.
    for (const a of all(db, 'SELECT * FROM cluster_aliases')) {
      if (one(db, 'SELECT id FROM clusters WHERE id=?', a.new_id)) continue;
      const next = one(db, 'SELECT new_id FROM cluster_aliases WHERE old_id=?', a.new_id)?.new_id;
      if (next) run(db, 'UPDATE cluster_aliases SET new_id=? WHERE old_id=?', next, a.old_id);
    }
    // Bookmarks/read state of merged ids move to the surviving cluster.
    for (const u of all(db, 'SELECT * FROM user_state WHERE cluster_id NOT IN (SELECT id FROM clusters)')) {
      const target = one(db, 'SELECT new_id FROM cluster_aliases WHERE old_id=?', u.cluster_id)?.new_id;
      if (target && !one(db, 'SELECT cluster_id FROM user_state WHERE cluster_id=?', target)) {
        run(db, 'UPDATE user_state SET cluster_id=? WHERE cluster_id=?', target, u.cluster_id);
      }
    }
  });
  rankClusters(db);
  return { clusters: clusters.length, kept: taken.size, aliases: Number(one(db, 'SELECT COUNT(*) n FROM cluster_aliases')?.n ?? 0) };
}

export function resolveClusterId(db: DB, id: number): number | null {
  if (one(db, 'SELECT id FROM clusters WHERE id=?', id)) return id;
  let cur = id;
  for (let i = 0; i < 5; i++) {
    const next = one(db, 'SELECT new_id FROM cluster_aliases WHERE old_id=?', cur)?.new_id;
    if (!next) return null;
    if (one(db, 'SELECT id FROM clusters WHERE id=?', next)) return next;
    cur = next;
  }
  return null;
}

