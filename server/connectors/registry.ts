import type { Connector } from './types.ts';
import { rssConnector, githubConnector, arxivConnector } from './feeds.ts';
import { hackerNewsConnector } from './hackernews.ts';
import { xConnector } from './x.ts';
import { googleNewsConnector, secConnector } from './markets.ts';

export const connectors: Record<string, Connector> = {
  rss: rssConnector,
  github: githubConnector,
  arxiv: arxivConnector,
  hackernews: hackerNewsConnector,
  x: xConnector,
  gnews: googleNewsConnector,
  sec: secConnector,
};

export function getConnector(kind: string): Connector {
  const c = connectors[kind];
  if (!c) throw new Error(`Unbekannter Connector: ${kind}`);
  return c;
}

