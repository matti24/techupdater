import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.ts';
import { openDb } from './db.ts';
import { seed } from './seed.ts';
import { createFetcher } from './net/fetcher.ts';
import { createJobRunner } from './jobs/runner.ts';
import { buildApp } from './http/app.ts';
import { llmEnabled } from './ai/provider.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cfg = loadConfig();
const db = openDb(cfg.dbPath);
seed(db);
const fetch = createFetcher({ userAgent: cfg.userAgent, ...cfg.fetch });
const jobs = createJobRunner(db, cfg, fetch);
const app = await buildApp({ db, cfg, fetch, jobs, staticDir: path.join(root, 'web', 'dist') });

await app.listen({ host: cfg.host, port: cfg.port });
console.log(`Tech Signal Radar läuft auf http://${cfg.host === '0.0.0.0' ? 'localhost' : cfg.host}:${cfg.port}`);
console.log(`  Datenbank: ${cfg.dbPath}`);
console.log(`  KI: ${llmEnabled(cfg) ? `${cfg.llm.provider} / ${cfg.llm.model}` : 'nicht konfiguriert – extraktive Zusammenfassungen'}`);
console.log(`  X: ${cfg.x.bearerToken ? 'Token vorhanden' : 'nicht verbunden (X_BEARER_TOKEN fehlt)'}`);
console.log(`  Scheduler: ${cfg.schedulerEnabled ? 'aktiv' : 'aus'}`);
jobs.start();

const shutdown = async () => {
  jobs.stop();
  await app.close();
  db.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
