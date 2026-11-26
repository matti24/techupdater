import { loadConfig } from './config.ts';
import { openDb } from './db.ts';
import { seed } from './seed.ts';
import { createFetcher } from './net/fetcher.ts';
import { createJobRunner } from './jobs/runner.ts';

const cmd = process.argv[2] ?? 'ingest';
const cfg = loadConfig();
const db = openDb(cfg.dbPath);
seed(db);
const fetch = createFetcher({ userAgent: cfg.userAgent, ...cfg.fetch });
const jobs = createJobRunner(db, cfg, fetch);

if (cmd === 'ingest') {
  const only = process.argv.slice(3);
  const t0 = Date.now();
  const r: any = await jobs.runCycle({ force: true, sourceIds: only.length ? only : undefined });
  for (const s of r.sources ?? []) {
    console.log(`${s.ok ? '✓' : '✗'} ${s.sourceId.padEnd(34)} ${s.ok ? `+${s.stats?.newItems ?? 0} neu, ${s.stats?.updatedItems ?? 0} geändert${s.notModified ? ' (304)' : ''}` : `${s.connection}: ${s.error ?? ''}`}`);
  }
  console.log(`Diskussionen: ${JSON.stringify(r.discussions)} · Analyse: ${JSON.stringify(r.analysis)} · ${((Date.now() - t0) / 1000).toFixed(1)} s`);
} else if (cmd === 'recluster') {
  const { processPending } = await import('./pipeline/cluster.ts');
  const { rankClusters } = await import('./pipeline/rank.ts');
  const { analyzeClusters } = await import('./pipeline/analyze.ts');
  db.exec(`DELETE FROM clusters; DELETE FROM cluster_events; DELETE FROM sqlite_sequence WHERE name IN ('clusters','cluster_events');
           UPDATE posts SET cluster_id=NULL, processed_hash=NULL, novelty=NULL, novelty_note=NULL, meta=json_remove(meta,'$.copyOf');`);
  const touched = processPending(db);
  rankClusters(db);
  const a = await analyzeClusters(db, cfg);
  rankClusters(db);
  console.log(`${touched.size} Cluster neu gebildet · Analyse: ${JSON.stringify(a)}`);
} else {
  console.log('Verwendung: node server/cli.ts ingest [sourceId …] | recluster');
}
db.close();
