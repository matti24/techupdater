import type { Connector, RawItem } from './types.ts';

export const hackerNewsConnector: Connector = {
  kind: 'hackernews',
  label: 'Hacker News (Algolia API)',
  description: 'Stories mit nennenswerter Resonanz der letzten Tage; Kommentare relevanter Diskussionen über die offizielle HN-API.',
  readiness: () => ({ ready: true }),
  async run(ctx) {
    const cfg = ctx.source.config;
    const minPoints = Number(cfg.minPoints ?? 40);
    const hours = Number(cfg.windowHours ?? 48);
    const since = Math.floor(Date.now() / 1000) - hours * 3600;
    const url = `https://hn.algolia.com/api/v1/search_by_date?tags=story&hitsPerPage=200&numericFilters=${encodeURIComponent(`created_at_i>${since},points>=${minPoints}`)}`;
    const res = await ctx.fetch(url, { minIntervalMs: 500 });
    const data = JSON.parse(res.body) as { hits: any[] };
    const items: RawItem[] = (data.hits ?? [])
      .filter((h) => h.title && h.objectID)
      .map((h) => {
        const hnUrl = `https://news.ycombinator.com/item?id=${h.objectID}`;
        const target = typeof h.url === 'string' && /^https?:\/\//.test(h.url) ? h.url : null;
        return {
          externalId: String(h.objectID),
          url: hnUrl,
          title: String(h.title),
          author: String(h.author ?? ''),
          html: h.story_text ?? '',
          publishedAt: h.created_at ?? null,
          kind: 'hn_story' as const,
          meta: { hnUrl, targetUrl: target, hnId: Number(h.objectID) },
          volatileMeta: { points: h.points ?? 0, comments: h.num_comments ?? 0 },
          links: target ? [target] : [],
        };
      });
    return { items, httpStatus: res.status };
  },
};

/** Top-level comments in HN's own ranking order via the official Firebase API. */
export async function fetchHnTopComments(fetch: (url: string, o?: any) => Promise<{ body: string }>, storyId: number, limit: number) {
  const story = JSON.parse((await fetch(`https://hacker-news.firebaseio.com/v0/item/${storyId}.json`, { minIntervalMs: 150 })).body);
  const kids: number[] = (story?.kids ?? []).slice(0, limit * 2);
  const out: { id: number; by: string; time: number; text: string }[] = [];
  for (const id of kids) {
    if (out.length >= limit) break;
    const c = JSON.parse((await fetch(`https://hacker-news.firebaseio.com/v0/item/${id}.json`, { minIntervalMs: 150 })).body);
    if (!c || c.deleted || c.dead || !c.text) continue;
    out.push({ id: c.id, by: c.by ?? '', time: c.time, text: c.text });
  }
  return out;
}
