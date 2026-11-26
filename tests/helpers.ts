import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { openDb, run, type DB } from '../server/db.ts';
import { seed } from '../server/seed.ts';
import { loadConfig, type AppConfig } from '../server/config.ts';
import { upsertItems } from '../server/pipeline/ingest.ts';
import type { RawItem } from '../server/connectors/types.ts';

export function testDb(): DB {
  const db = openDb(':memory:');
  seed(db);
  // Test-only sources with clear roles/publishers.
  const add = (id: string, publisher: string, role: string, entity: string | null = null, hints: string[] = []) =>
    run(db, `INSERT INTO sources(id,name,kind,url,config,publisher,role,entity_id,topic_hints,enabled,interval_minutes,terms_note,created_at) VALUES(?,?,?,?,?,?,?,?,?,1,60,'',?)`, id, id, 'rss', `https://${id}.example/feed`, '{}', publisher, role, entity, JSON.stringify(hints), new Date().toISOString());
  add('t-acme', 'Acme AI', 'primary', 'openai', ['ki-modelle']);
  add('t-media1', 'Tech Daily', 'media');
  add('t-media2', 'Chip Weekly', 'media');
  add('t-media3', 'Robo News', 'media');
  add('t-blog', 'Jane Analyst', 'analysis');
  add('t-person', 'Simon Willison', 'person', 'simon-willison');
  return db;
}

export function testConfig(over: Partial<AppConfig['llm']> = {}): AppConfig {
  const cfg = loadConfig();
  cfg.dbPath = ':memory:';
  cfg.fetch.allowPrivateNetworks = true;
  cfg.fetch.retries = 0;
  cfg.fetch.timeoutMs = 3000;
  cfg.llm = { ...cfg.llm, provider: 'none', apiKey: '', ...over };
  cfg.x.bearerToken = '';
  return cfg;
}

let seq = 0;
export function item(p: Partial<RawItem> & { title: string }): RawItem {
  seq++;
  return {
    externalId: p.externalId ?? `ext-${seq}`,
    url: p.url ?? `https://example.com/post-${seq}`,
    kind: p.kind ?? 'article',
    publishedAt: p.publishedAt ?? new Date(Date.now() - 3600_000).toISOString(),
    ...p,
  } as RawItem;
}

export function ingest(db: DB, sourceId: string, items: RawItem[], removed: string[] = []) {
  const src = db.prepare('SELECT * FROM sources WHERE id=?').get(sourceId) as any;
  return upsertItems(db, src, items, removed);
}

export async function mockServer(handler: (req: http.IncomingMessage, res: http.ServerResponse, body: string) => void) {
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => handler(req, res, body));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  // Never keep the test process alive because of a mock server left open by a failing test.
  server.unref();
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((r) => {
        server.closeAllConnections();
        server.close(() => r());
      }),
  };
}

/** OpenAI-compatible mock that answers with whatever JSON the test provides. */
export async function mockLlm(respond: (messages: { role: string; content: string }[]) => unknown) {
  const calls: any[] = [];
  const srv = await mockServer((req, res, body) => {
    const payload = JSON.parse(body || '{}');
    calls.push(payload);
    const out = respond(payload.messages ?? []);
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content: typeof out === 'string' ? out : JSON.stringify(out) } }], usage: { prompt_tokens: 1000, completion_tokens: 200 } }));
  });
  return { ...srv, calls };
}
