export type Claim = 'release' | 'announcement' | 'research' | 'benchmark' | 'opinion' | 'unconfirmed' | 'report';
export type Verification = 'confirmed' | 'corroborated' | 'disputed' | 'unclear';

export interface Reason {
  factor: string;
  label: string;
  detail: string;
  effect: 'up' | 'down' | 'neutral';
  weight: number;
}

export interface ClusterItem {
  id: number;
  title: string;
  summary: string;
  summaryKind: 'ai' | 'source_excerpt';
  method: 'llm' | 'extractive';
  claimType: Claim;
  claimLabel: string;
  verification: Verification;
  eventDate: string | null;
  firstSeenAt: string;
  lastUpdatedAt: string;
  topics: { id: string; name: string }[];
  entities: { id: string; name: string; type: string; watched: boolean }[];
  postCount: number;
  reactionCount: number;
  publishers: string[];
  hn: { points: number; comments: number; url: string } | null;
  relevance: { tier: 'hoch' | 'mittel' | 'niedrig'; reasons: Reason[] };
  score: number;
  isNew: boolean;
  updatedSince: boolean;
  hasDiscussion: boolean;
  read: boolean;
  changedSinceRead: boolean;
  bookmarked: boolean;
  primaryUrl?: string;
  market: MarketBrief | null;
}

export interface MarketBrief {
  labels: string[];
  tickers: string[];
  significance: number;
  speakers: { id: string; name: string; origin: 'own' | 'reported'; viaX: boolean }[];
  filings: number;
}

export interface Statement {
  entityId: string;
  name: string;
  postId: number;
  publisher: string;
  at: string | null;
  title: string;
  origin: 'own' | 'reported';
  viaX: boolean;
  clusterId?: number;
  clusterTitle?: string;
  watched?: boolean;
}

export interface MarketFull {
  kinds?: string[];
  labels?: string[];
  significance?: number;
  companies?: { id: string; name: string; ticker: string | null }[];
  tickers?: string[];
  statements?: Statement[];
  filings?: { postId: number; company: string; items: string[]; at: string | null; url: string }[];
}

export interface SummaryFull {
  method: 'llm' | 'extractive';
  model?: string;
  created_at: string;
  title: string;
  summary: string;
  summaryKind: 'ai' | 'source_excerpt';
  summarySource?: string;
  summaryPostId?: number;
  significance: string;
  significanceKind: 'ai' | 'rule';
  facts: { text: string; source_ids: number[]; kind: 'ai' | 'quote' }[];
  caveats: { text: string; source_ids: number[]; kind: 'ai' | 'quote' }[];
  positions: { holder: string; holderVerified: boolean; source_ids: number[]; position: string; evidence: string }[];
  disagreement: { kind: 'none' | 'genuine' | 'different_conditions' | 'definitional' | 'not_assessed'; explanation: string };
  inference: string;
  error?: string;
  dropped?: number;
}

export interface PostView {
  id: number;
  status: string;
  title: string;
  url: string;
  kind: string;
  source: { id: string; name: string; publisher: string; role: string; terms: string; aggregator: string | null };
  author: string;
  authorEntity: { id: string; name: string } | null;
  authorConfidence: 'verified' | 'publisher' | 'none';
  publishedAt: string | null;
  fetchedAt: string;
  eventDate: string | null;
  claimType: Claim;
  claimReason: string;
  novelty: 'new' | 'update' | 'correction' | 'repeat' | 'reaction' | 'release' | null;
  noveltyNote: string | null;
  revision: number;
  excerpt: string;
  links: string[];
  meta: Record<string, any>;
}

export interface ClusterDetail extends ClusterItem {
  summaryFull: SummaryFull | null;
  marketFull: MarketFull;
  posts: PostView[];
  events: { id: number; post_id: number | null; at: string; type: string; note: string }[];
  revisions: { id: number; post_id: number; changed_at: string; old_title: string; old_excerpt: string; note: string }[];
  docs: string[];
}

export interface Overview {
  since: string;
  firstVisit: boolean;
  counts: { posts: number; clusters: number; sources: number };
  health: Record<string, number>;
  llm: { enabled: boolean; provider: string; model: string | null };
  job: { running: boolean; phase: string; progress: { done: number; total: number }; finishedAt: string | null; lastError: string | null };
  topics: { id: string; name: string; enabled: number }[];
}

export interface Briefing {
  since: string;
  firstVisit: boolean;
  newCount: number;
  updatedCount: number;
  byVerification: Record<string, number>;
  byTopic: { name: string; n: number }[];
  top: ClusterItem[];
  updates: ClusterItem[];
  disputed: ClusterItem[];
  mustRead: { clusterId: number; title: string; url: string; source: string; role: string; why: string }[];
  market: { from: string; items: ClusterItem[]; statements: Statement[] };
  dataHealth: { failing: { id: string; name: string; connection: string; last_error: string | null; last_success_at: string | null }[]; stale: { id: string; name: string; last_success_at: string }[]; lastCycle: any; llm: boolean };
}

export interface Evidence {
  id: number;
  clusterId: number | null;
  title: string;
  url: string;
  publisher: string;
  sourceName: string;
  author: string;
  authorVerified: boolean;
  date: string | null;
  excerpt: string;
  claimType: Claim | null;
  kind: string;
  role: string;
}

export interface Answer {
  question: string;
  askedAt: string;
  method: 'llm' | 'extractive';
  intent: string;
  period: { from: string | null; to: string; label: string };
  coveredRange: { from: string | null; to: string | null };
  filters: { topics: string[]; entities: string[]; clusterId?: number };
  sufficient: boolean;
  notice: string;
  paragraphs: { text: string; source_ids: number[]; kind: 'ai' | 'source' }[];
  sections: { heading: string; note?: string; items: { clusterId: number | null; title: string; claim: Claim | null; date: string | null; text: string; source_ids: number[] }[] }[];
  evidence: Evidence[];
  gaps: string[];
  retrieval?: string;
  inference?: string;
  error?: string;
}

