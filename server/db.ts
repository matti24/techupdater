import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { titleKey } from './pipeline/text.ts';

export type DB = DatabaseSync;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS topics (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  keywords TEXT NOT NULL DEFAULT '[]',
  enabled INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS entities (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('person','org','project')),
  name TEXT NOT NULL,
  aliases TEXT NOT NULL DEFAULT '[]',
  role TEXT NOT NULL DEFAULT '',
  topics TEXT NOT NULL DEFAULT '[]',
  homepage TEXT,
  github TEXT,
  x_handle TEXT,
  x_user_id TEXT,
  x_status TEXT NOT NULL DEFAULT 'none',
  verification TEXT NOT NULL DEFAULT '[]',
  watched INTEGER NOT NULL DEFAULT 0,
  suggested INTEGER NOT NULL DEFAULT 0,
  suggestion_reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sources (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  url TEXT NOT NULL DEFAULT '',
  config TEXT NOT NULL DEFAULT '{}',
  publisher TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'media',
  entity_id TEXT,
  topic_hints TEXT NOT NULL DEFAULT '[]',
  enabled INTEGER NOT NULL DEFAULT 1,
  interval_minutes INTEGER NOT NULL DEFAULT 60,
  terms_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  connection TEXT NOT NULL DEFAULT 'pending',
  last_attempt_at TEXT,
  last_success_at TEXT,
  last_error TEXT,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  next_run_at TEXT,
  etag TEXT,
  last_modified TEXT,
  last_new_items INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS fetch_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_id TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  status TEXT NOT NULL,
  http_status INTEGER,
  new_items INTEGER NOT NULL DEFAULT 0,
  updated_items INTEGER NOT NULL DEFAULT 0,
  removed_items INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  duration_ms INTEGER
);
CREATE INDEX IF NOT EXISTS fetch_log_source ON fetch_log(source_id, started_at DESC);

CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_id TEXT NOT NULL,
  external_id TEXT NOT NULL,
  url TEXT NOT NULL,
  canonical_url TEXT NOT NULL,
  title TEXT NOT NULL,
  author TEXT NOT NULL DEFAULT '',
  author_entity_id TEXT,
  author_confidence TEXT NOT NULL DEFAULT 'none',
  content_text TEXT NOT NULL DEFAULT '',
  content_hash TEXT NOT NULL,
  published_at TEXT,
  event_date TEXT,
  fetched_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'active',
  kind TEXT NOT NULL,
  meta TEXT NOT NULL DEFAULT '{}',
  links TEXT NOT NULL DEFAULT '[]',
  claim_type TEXT,
  claim_reason TEXT,
  topic_ids TEXT NOT NULL DEFAULT '[]',
  topic_matches TEXT NOT NULL DEFAULT '{}',
  entity_ids TEXT NOT NULL DEFAULT '[]',
  cluster_id INTEGER,
  novelty TEXT,
  novelty_note TEXT,
  processed_hash TEXT,
  UNIQUE(source_id, external_id)
);
CREATE INDEX IF NOT EXISTS posts_cluster ON posts(cluster_id);
CREATE INDEX IF NOT EXISTS posts_canonical ON posts(canonical_url);
CREATE INDEX IF NOT EXISTS posts_published ON posts(published_at DESC);

CREATE VIRTUAL TABLE IF NOT EXISTS posts_fts USING fts5(title, content, author, tokenize='porter unicode61');

CREATE TABLE IF NOT EXISTS post_revisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id INTEGER NOT NULL,
  changed_at TEXT NOT NULL,
  old_title TEXT NOT NULL,
  old_excerpt TEXT NOT NULL,
  old_hash TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS clusters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  first_seen_at TEXT NOT NULL,
  last_updated_at TEXT NOT NULL,
  event_date TEXT,
  claim_type TEXT,
  verification TEXT NOT NULL DEFAULT 'single',
  topic_ids TEXT NOT NULL DEFAULT '[]',
  entity_ids TEXT NOT NULL DEFAULT '[]',
  keyterms TEXT NOT NULL DEFAULT '[]',
  primary_post_id INTEGER,
  post_count INTEGER NOT NULL DEFAULT 0,
  signature TEXT NOT NULL DEFAULT '',
  summary TEXT,
  summary_signature TEXT,
  summary_method TEXT,
  relevance TEXT NOT NULL DEFAULT '{}',
  score REAL NOT NULL DEFAULT 0,
  has_discussion INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active'
);
CREATE INDEX IF NOT EXISTS clusters_updated ON clusters(last_updated_at DESC);

CREATE TABLE IF NOT EXISTS cluster_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cluster_id INTEGER NOT NULL,
  post_id INTEGER,
  at TEXT NOT NULL,
  type TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS cluster_events_cluster ON cluster_events(cluster_id, at);

CREATE TABLE IF NOT EXISTS user_state (
  cluster_id INTEGER PRIMARY KEY,
  read_at TEXT,
  bookmarked_at TEXT,
  read_signature TEXT
);

CREATE TABLE IF NOT EXISTS prefs (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_usage (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  purpose TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0,
  ok INTEGER NOT NULL DEFAULT 1,
  error TEXT
);

CREATE TABLE IF NOT EXISTS ai_cache (
  key TEXT PRIMARY KEY,
  purpose TEXT NOT NULL,
  output TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS embeddings (
  key TEXT PRIMARY KEY,
  model TEXT NOT NULL,
  vector TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS api_usage (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  service TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  resources INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS research_queries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  question TEXT NOT NULL,
  answer TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS position_changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entity_id TEXT NOT NULL,
  topic_id TEXT,
  earlier_post_id INTEGER NOT NULL,
  later_post_id INTEGER NOT NULL,
  summary TEXT NOT NULL,
  context_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  UNIQUE(earlier_post_id, later_post_id)
);

CREATE TABLE IF NOT EXISTS jobs (
  name TEXT PRIMARY KEY,
  running INTEGER NOT NULL DEFAULT 0,
  last_started_at TEXT,
  last_finished_at TEXT,
  last_result TEXT
);
`;

export function openDb(file: string): DB {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  migrate(db);
  return db;
}

/** Additive migrations for databases created by earlier versions. */
function migrate(db: DB) {
  const cols = (t: string) => new Set((db.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name));
  const ent = cols('entities');
  if (!ent.has('ticker')) db.exec('ALTER TABLE entities ADD COLUMN ticker TEXT');
  if (!ent.has('cik')) db.exec('ALTER TABLE entities ADD COLUMN cik TEXT');
  if (!ent.has('orgs')) db.exec(`ALTER TABLE entities ADD COLUMN orgs TEXT NOT NULL DEFAULT '[]'`);
  const cl = cols('clusters');
  if (!cl.has('market')) db.exec(`ALTER TABLE clusters ADD COLUMN market TEXT NOT NULL DEFAULT '{}'`);
  if (!cl.has('evidence')) db.exec(`ALTER TABLE clusters ADD COLUMN evidence TEXT NOT NULL DEFAULT '{}'`);
  // Time of the last *material* change (new facts), independent of further articles without news.
  if (!cl.has('last_material_at')) db.exec('ALTER TABLE clusters ADD COLUMN last_material_at TEXT');
  if (!cols('posts').has('title_key')) {
    db.exec('ALTER TABLE posts ADD COLUMN title_key TEXT');
    const upd = db.prepare('UPDATE posts SET title_key=? WHERE id=?');
    for (const r of db.prepare('SELECT id, title FROM posts').all() as { id: number; title: string }[]) upd.run(titleKey(r.title), r.id);
  }
  db.exec(`CREATE INDEX IF NOT EXISTS posts_title_key ON posts(title_key);
    CREATE TABLE IF NOT EXISTS cluster_aliases (old_id INTEGER PRIMARY KEY, new_id INTEGER NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS quotes (
      ticker TEXT PRIMARY KEY, price REAL, change REAL, change_pct REAL, prev_close REAL,
      as_of TEXT, fetched_at TEXT NOT NULL, provider TEXT NOT NULL, delay_note TEXT NOT NULL DEFAULT '', error TEXT
    );`);
}

export const nowIso = () => new Date().toISOString();

export function j<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || raw === '') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function tx<T>(db: DB, fn: () => T): T {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export function getPref<T>(db: DB, key: string, fallback: T): T {
  const row = db.prepare('SELECT value FROM prefs WHERE key = ?').get(key) as { value: string } | undefined;
  return row ? j<T>(row.value, fallback) : fallback;
}

export function setPref(db: DB, key: string, value: unknown): void {
  db.prepare('INSERT INTO prefs(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(value));
}

export type Row = Record<string, any>;

export function all(db: DB, sql: string, ...params: any[]): Row[] {
  return db.prepare(sql).all(...params) as Row[];
}

export function one(db: DB, sql: string, ...params: any[]): Row | undefined {
  return db.prepare(sql).get(...params) as Row | undefined;
}

export function run(db: DB, sql: string, ...params: any[]) {
  return db.prepare(sql).run(...params);
}
