import type { AppConfig } from '../config.ts';
import type { DB, Row } from '../db.ts';
import type { SafeFetch } from '../net/fetcher.ts';

export type PostKind = 'article' | 'release' | 'paper' | 'hn_story' | 'hn_comment' | 'x_post';

export interface RawItem {
  externalId: string;
  url: string;
  title: string;
  author?: string;
  html?: string;
  text?: string;
  publishedAt?: string | null;
  eventDate?: string | null;
  kind: PostKind;
  meta?: Record<string, unknown>;
  links?: string[];
  /** Metadata-only updates (e.g. HN points) that should not count as a content revision. */
  volatileMeta?: Record<string, unknown>;
}

export type Connection = 'connected' | 'needs_credentials' | 'error' | 'disabled' | 'pending' | 'budget_exhausted';

export interface ConnectorResult {
  items: RawItem[];
  notModified?: boolean;
  etag?: string;
  lastModified?: string;
  httpStatus?: number;
  /** External ids that the source explicitly reports as deleted (e.g. X compliance). */
  removedExternalIds?: string[];
  connection?: Connection;
  message?: string;
  /** Override for the next scheduled run (e.g. rate-limit reset). */
  nextRunAt?: string;
}

export interface ConnectorContext {
  db: DB;
  fetch: SafeFetch;
  config: AppConfig;
  source: Row & { config: Record<string, any> };
}

export interface Connector {
  kind: string;
  label: string;
  description: string;
  /** Static readiness check without network access (e.g. credentials present). */
  readiness(ctx: Pick<ConnectorContext, 'config' | 'source'>): { ready: boolean; message?: string; connection?: Connection };
  run(ctx: ConnectorContext): Promise<ConnectorResult>;
}
