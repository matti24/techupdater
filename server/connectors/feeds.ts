import { XMLParser } from 'fast-xml-parser';
import type { Connector, RawItem, PostKind } from './types.ts';
import { extractLinks, isoOrNull } from '../pipeline/text.ts';

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  cdataPropName: false as any,
  processEntities: true,
  htmlEntities: true,
  trimValues: true,
  parseTagValue: false,
});

function text(v: any): string {
  if (v === undefined || v === null) return '';
  if (typeof v === 'string' || typeof v === 'number') return String(v);
  if (Array.isArray(v)) return text(v[0]);
  if (typeof v === 'object') return text(v['#text'] ?? v['@_href'] ?? '');
  return '';
}

function arr<T>(v: T | T[] | undefined): T[] {
  return v === undefined || v === null ? [] : Array.isArray(v) ? v : [v];
}

function atomLink(links: any): string {
  const list = arr(links);
  const alt = list.find((l: any) => typeof l === 'object' && (!l['@_rel'] || l['@_rel'] === 'alternate') && l['@_href']);
  const any = list.find((l: any) => typeof l === 'object' && l['@_href']);
  return text((alt ?? any)?.['@_href'] ?? list.find((l) => typeof l === 'string') ?? '');
}

export interface ParsedFeed {
  title: string;
  items: { id: string; url: string; title: string; author: string; html: string; published: string | null; updated: string | null; raw: any }[];
}

export function parseFeed(xml: string): ParsedFeed {
  if (!/^\s*(<\?xml|<rss|<feed|<rdf:RDF)/i.test(xml.slice(0, 500).replace(/^\uFEFF/, '')) && !/<(rss|feed|rdf:RDF)[\s>]/i.test(xml.slice(0, 2000))) {
    throw new Error('Antwort ist kein RSS/Atom-Feed');
  }
  const doc = parser.parse(xml);
  if (doc.rss?.channel || doc['rdf:RDF']) {
    const ch = doc.rss?.channel ?? doc['rdf:RDF'].channel ?? {};
    const rawItems = arr(doc.rss?.channel?.item ?? doc['rdf:RDF']?.item);
    return {
      title: text(ch.title),
      items: rawItems.map((it: any) => {
        const url = text(it.link) || text(it.guid);
        return {
          id: text(it.guid) || url || text(it.title),
          url,
          title: text(it.title),
          author: text(it['dc:creator'] ?? it.author ?? ''),
          html: text(it['content:encoded']) || text(it.description) || '',
          published: isoOrNull(text(it.pubDate) || text(it['dc:date'])),
          updated: isoOrNull(text(it['atom:updated'])),
          raw: it,
        };
      }),
    };
  }
  if (doc.feed) {
    const f = doc.feed;
    return {
      title: text(f.title),
      items: arr(f.entry).map((e: any) => {
        const authors = arr(e.author).map((a: any) => text(a?.name ?? a)).filter(Boolean);
        return {
          id: text(e.id) || atomLink(e.link),
          url: atomLink(e.link),
          title: text(e.title),
          author: authors.join(', '),
          html: text(e.content) || text(e.summary) || '',
          published: isoOrNull(text(e.published) || text(e.updated)),
          updated: isoOrNull(text(e.updated)),
          raw: e,
        };
      }),
    };
  }
  throw new Error('Unbekanntes Feed-Format');
}

function withinAge(iso: string | null, maxAgeDays: number): boolean {
  if (!iso) return true;
  return Date.now() - Date.parse(iso) <= maxAgeDays * 86400_000;
}

export const rssConnector: Connector = {
  kind: 'rss',
  label: 'RSS/Atom-Feed',
  description: 'Offizielle Blogs, Release Notes und Fachmedien über ihre öffentlichen Feeds.',
  readiness: (ctx) => (ctx.source.url ? { ready: true } : { ready: false, message: 'Keine Feed-URL hinterlegt', connection: 'error' }),
  async run(ctx) {
    const { source } = ctx;
    const res = await ctx.fetch(source.url, { etag: source.etag, lastModified: source.last_modified });
    if (res.notModified) return { items: [], notModified: true, httpStatus: 304 };
    const feed = parseFeed(res.body);
    const maxItems = Number(source.config.maxItems ?? 30);
    const maxAgeDays = Number(source.config.maxAgeDays ?? 30);
    const kind: PostKind = (source.config.postKind as PostKind) ?? 'article';
    const items: RawItem[] = feed.items
      .filter((i) => i.url && i.title && withinAge(i.published, maxAgeDays))
      .slice(0, maxItems)
      .map((i) => ({
        externalId: i.id,
        url: i.url,
        title: i.title,
        author: i.author,
        html: i.html,
        publishedAt: i.published,
        kind,
        links: extractLinks(i.html, i.url),
      }));
    return { items, etag: res.etag, lastModified: res.lastModified, httpStatus: res.status };
  },
};

export const githubConnector: Connector = {
  kind: 'github',
  label: 'GitHub Releases',
  description: 'Releases ausgewählter Repositories über den öffentlichen Atom-Feed (kein Token nötig).',
  readiness: (ctx) => (/^[\w.-]+\/[\w.-]+$/.test(ctx.source.config.repo ?? '') ? { ready: true } : { ready: false, message: 'Repository muss als owner/name angegeben werden', connection: 'error' }),
  async run(ctx) {
    const repo: string = ctx.source.config.repo;
    const res = await ctx.fetch(`https://github.com/${repo}/releases.atom`, { etag: ctx.source.etag, lastModified: ctx.source.last_modified });
    if (res.notModified) return { items: [], notModified: true, httpStatus: 304 };
    const feed = parseFeed(res.body);
    const skipPre = ctx.source.config.skipPrereleases !== false;
    const maxItems = Number(ctx.source.config.maxItems ?? 8);
    const repoShort = repo.split('/')[1];
    const items: RawItem[] = [];
    for (const i of feed.items) {
      const tag = decodeURIComponent(i.url.split('/releases/tag/')[1] ?? i.title);
      // CI bookkeeping tags (e.g. PyTorch "viable/strict/…", "trunk/…") are not releases.
      if (/^(viable|trunk|ciflow|nightly|main|master)\//i.test(tag)) continue;
      const prerelease = /(alpha|beta|rc\d*|preview|nightly|canary|dev\d*|-pre)/i.test(tag) || /(alpha|beta|nightly|preview)/i.test(i.title);
      if (skipPre && prerelease) continue;
      if (!withinAge(i.updated ?? i.published, Number(ctx.source.config.maxAgeDays ?? 45))) continue;
      const title = i.title.toLowerCase().includes(repoShort.toLowerCase()) ? i.title : `${repoShort} ${i.title}`;
      items.push({
        externalId: `${repo}@${tag}`,
        url: i.url,
        title,
        author: i.author,
        html: i.html,
        publishedAt: i.updated ?? i.published,
        eventDate: i.updated ?? i.published,
        kind: 'release',
        meta: { repo, tag, prerelease, repoUrl: `https://github.com/${repo}` },
        links: [`https://github.com/${repo}`, ...extractLinks(i.html, i.url)],
      });
      if (items.length >= maxItems) break;
    }
    return { items, etag: res.etag, lastModified: res.lastModified, httpStatus: res.status };
  },
};

export const arxivConnector: Connector = {
  kind: 'arxiv',
  label: 'arXiv API',
  description: 'Neue Preprints per arXiv-API-Suchanfrage (max. 1 Anfrage alle 3 Sekunden laut Nutzungsbedingungen).',
  readiness: (ctx) => (ctx.source.config.query ? { ready: true } : { ready: false, message: 'Keine Suchanfrage hinterlegt', connection: 'error' }),
  async run(ctx) {
    const q = encodeURIComponent(ctx.source.config.query);
    const max = Number(ctx.source.config.maxItems ?? 15);
    const url = `https://export.arxiv.org/api/query?search_query=${q}&sortBy=submittedDate&sortOrder=descending&max_results=${max}`;
    const res = await ctx.fetch(url, { minIntervalMs: 3100 });
    const feed = parseFeed(res.body);
    const items: RawItem[] = feed.items
      .filter((i) => withinAge(i.published, Number(ctx.source.config.maxAgeDays ?? 21)))
      .map((i) => {
        const m = i.id.match(/abs\/([^v]+?)(v(\d+))?$/);
        const arxivId = m?.[1] ?? i.id;
        const version = Number(m?.[3] ?? 1);
        const cats = arr(i.raw.category).map((c: any) => c?.['@_term']).filter(Boolean);
        return {
          externalId: arxivId,
          url: `https://arxiv.org/abs/${arxivId}`,
          title: i.title.replace(/\s+/g, ' '),
          author: i.author,
          text: String(i.html).replace(/\s+/g, ' ').trim(),
          publishedAt: i.published,
          eventDate: i.published,
          kind: 'paper' as const,
          meta: { arxivId, version, updated: i.updated, categories: cats, comment: text(i.raw['arxiv:comment']), pdf: `https://arxiv.org/pdf/${arxivId}` },
          links: [],
        };
      });
    return { items, httpStatus: res.status };
  },
};
