import path from 'node:path';

function num(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

function str(name: string, fallback = ''): string {
  const v = process.env[name];
  return v === undefined || v.trim() === '' ? fallback : v.trim();
}

export type LlmProviderName = 'none' | 'openai' | 'openai-compatible' | 'anthropic';

export interface AppConfig {
  host: string;
  port: number;
  dbPath: string;
  userAgent: string;
  ingestIntervalMinutes: number;
  schedulerEnabled: boolean;
  fetch: { timeoutMs: number; maxBytes: number; retries: number; allowPrivateNetworks: boolean };
  llm: {
    provider: LlmProviderName;
    baseUrl: string;
    apiKey: string;
    model: string;
    embeddingModel: string;
    inputPricePerMTok: number;
    outputPricePerMTok: number;
    dailyBudgetUsd: number;
    maxClustersPerRun: number;
    maxInputCharsPerItem: number;
  };
  x: { apiBase: string; bearerToken: string; monthlyBudgetUsd: number; postReadPriceUsd: number; userReadPriceUsd: number; maxPostsPerAccount: number };
  quotes: { provider: 'none' | 'finnhub' | 'alphavantage'; apiKey: string; baseUrl: string; maxPerRun: number };
}

export function loadConfig(): AppConfig {
  const provider = str('LLM_PROVIDER', 'none') as LlmProviderName;
  const defaults: Record<LlmProviderName, { baseUrl: string; model: string }> = {
    none: { baseUrl: '', model: '' },
    openai: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4.1-mini' },
    'openai-compatible': { baseUrl: 'http://127.0.0.1:11434/v1', model: 'llama3.1' },
    anthropic: { baseUrl: 'https://api.anthropic.com/v1', model: 'claude-haiku-4-5' },
  };
  const d = defaults[provider] ?? defaults.none;
  return {
    host: str('HOST', '127.0.0.1'),
    port: num('PORT', 5317),
    dbPath: path.resolve(str('DB_PATH', 'data/radar.db')),
    userAgent: str('USER_AGENT', 'TechSignalRadar/0.1 (+local personal research tool)'),
    ingestIntervalMinutes: num('INGEST_INTERVAL_MINUTES', 30),
    schedulerEnabled: str('SCHEDULER', 'on') !== 'off',
    fetch: {
      timeoutMs: num('FETCH_TIMEOUT_MS', 20000),
      maxBytes: num('FETCH_MAX_BYTES', 6 * 1024 * 1024),
      retries: num('FETCH_RETRIES', 2),
      allowPrivateNetworks: str('ALLOW_PRIVATE_NETWORKS', 'off') === 'on',
    },
    llm: {
      provider: provider in defaults ? provider : 'none',
      baseUrl: str('LLM_BASE_URL', d.baseUrl).replace(/\/$/, ''),
      apiKey: str('LLM_API_KEY'),
      model: str('LLM_MODEL', d.model),
      embeddingModel: str('LLM_EMBEDDING_MODEL', ''),
      inputPricePerMTok: num('LLM_INPUT_PRICE_PER_MTOK', 0),
      outputPricePerMTok: num('LLM_OUTPUT_PRICE_PER_MTOK', 0),
      dailyBudgetUsd: num('LLM_DAILY_BUDGET_USD', 1),
      maxClustersPerRun: num('LLM_MAX_CLUSTERS_PER_RUN', 25),
      maxInputCharsPerItem: num('LLM_MAX_INPUT_CHARS_PER_ITEM', 2500),
    },
    x: {
      apiBase: str('X_API_BASE', 'https://api.x.com/2').replace(/\/$/, ''),
      bearerToken: str('X_BEARER_TOKEN'),
      monthlyBudgetUsd: num('X_MONTHLY_BUDGET_USD', 5),
      postReadPriceUsd: num('X_POST_READ_PRICE_USD', 0.005),
      userReadPriceUsd: num('X_USER_READ_PRICE_USD', 0.01),
      maxPostsPerAccount: num('X_MAX_POSTS_PER_ACCOUNT', 10),
    },
    quotes: {
      provider: (['finnhub', 'alphavantage'].includes(str('QUOTES_PROVIDER')) ? str('QUOTES_PROVIDER') : 'none') as AppConfig['quotes']['provider'],
      apiKey: str('QUOTES_API_KEY'),
      baseUrl: str('QUOTES_BASE_URL'),
      maxPerRun: num('QUOTES_MAX_PER_RUN', 20),
    },
  };
}


