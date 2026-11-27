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
  evidence: EvidenceBrief | null;
  method: 'llm' | 'extractive';
  claimType: Claim;
  claimLabel: string;
  verification: Verification;
  eventDate: string | null;
  firstSeenAt: string;
  lastUpdatedAt: string;
  /** Last time a new fact (not a mere further report) was added. */
  lastMaterialAt: string;
  materiality: number;
  materialReasons: string[];
  bestEvidence: { label: string; url: string; postId: number } | null;
  objections?: { text: string; publisher: string; postId: number; url: string; kind: string }[];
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

export interface Quote {
  ticker: string;
  price: number | null;
  change: number | null;
  change_pct: number | null;
  as_of: string | null;
  fetched_at: string;
  provider: string;
  delay_note: string;
}

export interface MarketBrief {
  labels: string[];
  tickers: string[];
  significance: number;
  speakers: { id: string; entityId: string | null; name: string; role: string; origin: 'own' | 'reported'; viaX: boolean }[];
  filings: number;
  context: { text: string; postId: number; publisher: string } | null;
  companies: { id: string; name: string; ticker: string | null; watched?: boolean }[];
  latestUpdate: { postId: number; at: string | null; text: string; publisher: string; kind: string } | null;
  topStatement: { name: string; role: string; claim: string; origin: 'own' | 'reported'; occasion: string | null; publisher: string; url?: string; at: string | null; dateKind?: 'statement' | 'publication' } | null;
  reportedMoves: { postId: number; text: string; publisher: string; at: string | null }[];
  isEvent: boolean;
  quotes: Quote[];
}

export interface EvidenceBrief {
  label: string;
  level: string;
  detail: string;
  speculative: boolean;
}

export interface StatementGroup {
  key: string;
  entityId: string | null;
  name: string;
  role: string;
  watched: boolean;
  clusterId: number;
  clusterIds: number[];
  clusterTitle: string;
  origin: 'own' | 'reported';
  viaX: boolean;
  /** What was said – a sourced quote (original) or a short paraphrase from the headline (media report). */
  claim: string;
  quote: string | null;
  url: string | null;
  occasion: string | null;
  dateKind: 'statement' | 'publication';
  about: string[];
  context: string;
  commentary: boolean;
  firstAt: string | null;
  lastAt: string | null;
  best: { label: string; url: string | null };
  evidence: string;
  reports: { postId: number; publisher: string; at: string | null; title: string; url: string; origin: 'own' | 'reported'; clusterId: number }[];
}

export interface FilingDoc {
  type: string;
  label: string;
  url: string;
}

export interface EntityResponse {
  entity: { id: string; type: string; name: string; role: string; ticker: string | null; cik: string | null; homepage: string | null; watched: boolean; x_handle: string | null; x_status: string };
  affiliations: { id: string; name: string; role?: string; ticker?: string | null }[];
  quotes: Quote[];
  quotesEnabled: boolean;
  days: number;
  events: ClusterItem[];
  mentions: ClusterItem[];
  statements: StatementGroup[];
  primary: {
    filings: { id: number; clusterId: number | null; title: string; at: string; url: string; items: { code: string; label: string }[]; docs: FilingDoc[] }[];
    official: { id: number; title: string; url: string; published_at: string; cluster_id: number | null; source: string }[];
  };
}

export interface IngestStatus {
  lastSuccessAt: string | null;
  lastCycleAt: string | null;
  running: boolean;
  phase: string;
  sourcesOk: number;
  sourcesTotal: number;
  problems: { id: string; name: string; connection: string; message: string; lastSuccessAt: string | null }[];
  stale: { id: string; name: string; lastSuccessAt: string }[];
  xConnected: boolean;
  quotes: { enabled: boolean; provider: string };
  llm: boolean;
}

export interface MarketsResponse {
  days: number;
  since: string;
  firstVisit: boolean;
  status: IngestStatus;
  highlights: ClusterItem[];
  /** 'since' = new since the last visit; 'recent' = nothing new, showing the most material of the last 48 hours. */
  highlightsMode: 'since' | 'recent';
  events: ClusterItem[];
  kindCounts: Record<string, number>;
  statements: StatementGroup[];
  filings: { id: number; clusterId: number | null; title: string; url: string; at: string; company: string; entityId: string | null; ticker: string | null; items: { code: string; label: string }[]; kinds: string[]; docs: FilingDoc[] }[];
  counts: { events: number; statements: number; filings: number };
  topicEnabled: boolean;
}

export interface Statement {
  entityId: string | null;
  name: string;
  role?: string;
  postId: number;
  publisher: string;
  at: string | null;
  title: string;
  url?: string;
  origin: 'own' | 'reported';
  viaX: boolean;
  quote?: string;
  claim?: string;
  occasion?: string | null;
  dateKind?: 'statement' | 'publication';
  commentary?: boolean;
  about?: string[];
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
  filings?: { postId: number; company: string; items: string[]; at: string | null; url: string; docs?: FilingDoc[] }[];
  reportedMoves?: { postId: number; text: string; publisher: string; at: string | null }[];
  developments?: { postId: number; at: string | null; text: string; publisher: string; kind: string }[];
  context?: { text: string; postId: number; publisher: string } | null;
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
  redirectedFrom: number | null;
  evidenceFull: { label?: string; detail?: string; level?: string; speculative?: boolean; origins?: string[]; primary?: { postId: number; label: string; url: string }[] };
  quotes: Quote[];
  quotesEnabled: boolean;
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
  essentials: ClusterItem[];
  essentialsMode: 'since' | 'recent';
  top: ClusterItem[];
  updates: ClusterItem[];
  disputed: ClusterItem[];
  mustRead: { clusterId: number; title: string; url: string; source: string; role: string; why: string }[];
  market: { from: string; items: ClusterItem[]; statements: StatementGroup[]; filings: MarketsResponse['filings'] };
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


