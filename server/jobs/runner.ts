import type { AppConfig } from '../config.ts';
import type { DB } from '../db.ts';
import { all, run, nowIso } from '../db.ts';
import type { SafeFetch } from '../net/fetcher.ts';
import { runSource, dueSources, type SourceRunResult } from '../pipeline/ingest.ts';
import { processPending } from '../pipeline/cluster.ts';
import { rankClusters } from '../pipeline/rank.ts';
import { fetchDiscussions } from '../pipeline/discussions.ts';
import { analyzeClusters, detectPositionChanges } from '../pipeline/analyze.ts';
import { refreshQuotes } from '../connectors/quotes.ts';

export interface JobState {
  running: boolean;
  phase: string;
  startedAt: string | null;
  finishedAt: string | null;
  progress: { done: number; total: number };
  lastResult: any;
  lastError: string | null;
}

export function createJobRunner(db: DB, cfg: AppConfig, fetch: SafeFetch) {
  const state: JobState = { running: false, phase: 'idle', startedAt: null, finishedAt: null, progress: { done: 0, total: 0 }, lastResult: null, lastError: null };
  let timer: NodeJS.Timeout | null = null;

  async function runCycle(opts: { sourceIds?: string[]; force?: boolean; analyze?: boolean } = {}) {
    if (state.running) return { skipped: true, reason: 'Ein Aktualisierungslauf läuft bereits' };
    state.running = true;
    state.startedAt = nowIso();
    state.lastError = null;
    run(db, `INSERT INTO jobs(name, running, last_started_at) VALUES('cycle',1,?) ON CONFLICT(name) DO UPDATE SET running=1, last_started_at=excluded.last_started_at`, state.startedAt);
    const result: any = { sources: [] as SourceRunResult[] };
    try {
      const ids = opts.sourceIds?.length ? opts.sourceIds : opts.force ? all(db, 'SELECT id FROM sources WHERE enabled=1').map((r) => r.id) : dueSources(db).map((r) => r.id);
      state.phase = 'Quellen abrufen';
      state.progress = { done: 0, total: ids.length };
      // Moderate parallelism; per-host throttling inside the fetcher keeps each host polite.
      const queue = [...ids];
      const workers = Array.from({ length: Math.min(4, queue.length) }, async () => {
        for (let id = queue.shift(); id; id = queue.shift()) {
          try {
            result.sources.push(await runSource(db, cfg, fetch, id));
          } catch (e) {
            result.sources.push({ sourceId: id, ok: false, error: (e as Error).message, connection: 'error' });
          }
          state.progress.done++;
        }
      });
      await Promise.all(workers);

      state.phase = 'Gruppieren & einordnen';
      let touched = processPending(db);
      rankClusters(db, touched);

      state.phase = 'Diskussionen laden';
      result.discussions = await fetchDiscussions(db, fetch);
      const touched2 = processPending(db);
      touched = new Set([...touched, ...touched2]);
      rankClusters(db, touched);

      if (opts.analyze !== false) {
        state.phase = 'Zusammenfassen';
        result.analysis = await analyzeClusters(db, cfg);
        result.positionChanges = await detectPositionChanges(db, cfg);
      }
      state.phase = 'Kursdaten';
      result.quotes = await refreshQuotes(db, cfg, fetch).catch((e) => ({ error: (e as Error).message }));
      state.phase = 'Priorisieren';
      rankClusters(db);
      result.touchedClusters = touched.size;
      state.lastResult = result;
      return result;
    } catch (e) {
      state.lastError = (e as Error).message;
      throw e;
    } finally {
      state.running = false;
      state.phase = 'idle';
      state.finishedAt = nowIso();
      run(db, `UPDATE jobs SET running=0, last_finished_at=?, last_result=? WHERE name='cycle'`, state.finishedAt, JSON.stringify({ ok: !state.lastError, error: state.lastError, summary: summarize(result) }));
    }
  }

  function summarize(r: any) {
    const s: SourceRunResult[] = r.sources ?? [];
    return {
      sources: s.length,
      ok: s.filter((x) => x.ok).length,
      failed: s.filter((x) => !x.ok).length,
      // "not successful" splits into real fetch errors and sources that cannot run without credentials/budget.
      errors: s.filter((x) => !x.ok && x.connection === 'error').length,
      notConnected: s.filter((x) => !x.ok && (x.connection === 'needs_credentials' || x.connection === 'budget_exhausted')).length,
      failedSources: s.filter((x) => !x.ok).map((x) => ({ id: x.sourceId, connection: x.connection })),
      newItems: s.reduce((a, x) => a + (x.stats?.newItems ?? 0), 0),
      updatedItems: s.reduce((a, x) => a + (x.stats?.updatedItems ?? 0), 0),
      analysis: r.analysis,
      discussions: r.discussions,
    };
  }

  function start() {
    if (!cfg.schedulerEnabled || timer) return;
    run(db, `UPDATE jobs SET running=0 WHERE name='cycle'`);
    const tick = () => {
      if (!state.running && dueSources(db).length) runCycle().catch((e) => console.error('[scheduler]', e));
    };
    timer = setInterval(tick, 60_000);
    setTimeout(tick, 2_000);
  }

  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  return { state, runCycle, start, stop };
}

export type JobRunner = ReturnType<typeof createJobRunner>;
