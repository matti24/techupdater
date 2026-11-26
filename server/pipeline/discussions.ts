import type { DB } from '../db.ts';
import { all, j, run } from '../db.ts';
import type { SafeFetch } from '../net/fetcher.ts';
import { fetchHnTopComments } from '../connectors/hackernews.ts';
import { upsertItems, loadSource } from './ingest.ts';
import type { RawItem } from '../connectors/types.ts';

/**
 * Loads the top-ranked comments of relevant HN discussions so that reactions, caveats and counter-arguments
 * can be shown with the original wording. Limited per run; refreshed at most every 12 hours per story.
 */
export async function fetchDiscussions(db: DB, fetch: SafeFetch, opts: { maxStories?: number; perStory?: number; minComments?: number } = {}) {
  const src = loadSource(db, 'hackernews');
  if (!src || !src.enabled) return { stories: 0, comments: 0 };
  const stories = all(
    db,
    `SELECT p.id, p.meta, p.published_at, c.score FROM posts p JOIN clusters c ON c.id = p.cluster_id
     WHERE p.kind='hn_story' AND p.status='active' AND c.topic_ids <> '[]' AND p.published_at > ?
     ORDER BY c.score DESC LIMIT 40`,
    new Date(Date.now() - 4 * 86400_000).toISOString(),
  );
  let done = 0;
  let total = 0;
  for (const s of stories) {
    if (done >= (opts.maxStories ?? 8)) break;
    const meta = j<Record<string, any>>(s.meta, {});
    if (Number(meta.comments ?? 0) < (opts.minComments ?? 15)) continue;
    if (meta.commentsFetchedAt && Date.now() - Date.parse(meta.commentsFetchedAt) < 12 * 3600_000) continue;
    try {
      const comments = await fetchHnTopComments(fetch, meta.hnId, opts.perStory ?? 6);
      const items: RawItem[] = comments.map((c) => ({
        externalId: `c${c.id}`,
        url: `https://news.ycombinator.com/item?id=${c.id}`,
        title: `Kommentar von ${c.by}`,
        author: c.by,
        html: c.text,
        publishedAt: new Date(c.time * 1000).toISOString(),
        kind: 'hn_comment',
        meta: { parentPostId: s.id, hnId: c.id, storyHnId: meta.hnId },
      }));
      upsertItems(db, src, items);
      total += items.length;
      run(db, 'UPDATE posts SET meta=json_set(meta, ?, ?) WHERE id=?', '$.commentsFetchedAt', new Date().toISOString(), s.id);
      done++;
    } catch (e) {
      run(db, 'UPDATE posts SET meta=json_set(meta, ?, ?) WHERE id=?', '$.commentsError', String((e as Error).message).slice(0, 200), s.id);
    }
  }
  return { stories: done, comments: total };
}
