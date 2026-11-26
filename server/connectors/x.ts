import type { Connector, RawItem, ConnectorContext } from './types.ts';
import { FetchError } from '../net/fetcher.ts';
import { all, run, one, nowIso, j } from '../db.ts';

export function xMonthlySpend(ctx: Pick<ConnectorContext, 'db'>): number {
  const start = new Date();
  start.setUTCDate(1);
  start.setUTCHours(0, 0, 0, 0);
  return Number(one(ctx.db, `SELECT COALESCE(SUM(cost_usd),0) s FROM api_usage WHERE service='x' AND at >= ?`, start.toISOString())?.s ?? 0);
}

function recordUsage(ctx: ConnectorContext, endpoint: string, resources: number, unitPrice: number) {
  run(ctx.db, `INSERT INTO api_usage(at, service, endpoint, resources, cost_usd) VALUES(?,?,?,?,?)`, nowIso(), 'x', endpoint, resources, resources * unitPrice);
}

function normName(s: string) {
  return s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim();
}

/** An X account is only attributed to an entity if the display name plausibly matches the entity's name. */
export function displayNameMatches(entityName: string, aliases: string[], displayName: string): boolean {
  const dn = normName(displayName);
  return [entityName, ...aliases].some((n) => {
    const parts = normName(n).split(' ').filter((p) => p.length > 1);
    return parts.length > 0 && parts.every((p) => dn.includes(p));
  });
}

async function xGet(ctx: ConnectorContext, path: string) {
  const res = await ctx.fetch(`${ctx.config.x.apiBase}${path}`, {
    headers: { authorization: `Bearer ${ctx.config.x.bearerToken}`, accept: 'application/json' },
    minIntervalMs: 1100,
    retries: 1,
  });
  return { data: JSON.parse(res.body), headers: res.headers };
}

export const xConnector: Connector = {
  kind: 'x',
  label: 'X API v2 (Pay-per-use)',
  description:
    'Öffentliche Posts verifizierter Watchlist-Accounts über die offizielle X API. Benötigt einen Bearer Token eines X-Developer-Accounts mit Guthaben (ca. $0.005 pro gelesenem Post, $0.010 pro Profilabruf).',
  readiness: (ctx) =>
    ctx.config.x.bearerToken
      ? { ready: true }
      : { ready: false, connection: 'needs_credentials', message: 'Nicht verbunden: X_BEARER_TOKEN fehlt. Einrichtung siehe README → „X verbinden“.' },
  async run(ctx) {
    const budget = ctx.config.x.monthlyBudgetUsd;
    const priceUser = ctx.config.x.userReadPriceUsd;
    const pricePost = ctx.config.x.postReadPriceUsd;
    const remaining = () => budget - xMonthlySpend(ctx);
    if (remaining() <= 0) return { items: [], connection: 'budget_exhausted', message: `Monatsbudget von $${budget.toFixed(2)} ausgeschöpft – keine weiteren Abrufe.` };

    try {
      // 1) Resolve + verify handles of watched entities (never attribute unverified handles).
      const pending = all(ctx.db, `SELECT * FROM entities WHERE watched=1 AND x_handle IS NOT NULL AND x_handle<>'' AND x_status IN ('none','unverified')`);
      for (let i = 0; i < pending.length; i += 50) {
        const batch = pending.slice(i, i + 50);
        if (remaining() < batch.length * priceUser) break;
        const { data } = await xGet(ctx, `/users/by?usernames=${batch.map((e) => encodeURIComponent(e.x_handle)).join(',')}&user.fields=name,description,verified,url`);
        recordUsage(ctx, 'users/by', (data.data ?? []).length, priceUser);
        for (const e of batch) {
          const u = (data.data ?? []).find((x: any) => String(x.username).toLowerCase() === String(e.x_handle).toLowerCase());
          const ver = j<any[]>(e.verification, []);
          if (!u) {
            run(ctx.db, `UPDATE entities SET x_status='not_found', verification=? WHERE id=?`, JSON.stringify([...ver, { method: 'X API users/by', at: nowIso(), result: 'Handle nicht gefunden' }]), e.id);
            continue;
          }
          const ok = displayNameMatches(e.name, j<string[]>(e.aliases, []), u.name);
          run(
            ctx.db,
            `UPDATE entities SET x_user_id=?, x_status=?, verification=? WHERE id=?`,
            u.id,
            ok ? 'verified' : 'mismatch',
            JSON.stringify([...ver, { method: 'X API users/by', at: nowIso(), result: ok ? `Anzeigename „${u.name}“ passt` : `Anzeigename „${u.name}“ passt nicht zu „${e.name}“ – keine Zuordnung` }]),
            e.id,
          );
        }
      }

      // 2) Fetch recent original posts of verified accounts.
      const items: RawItem[] = [];
      const maxPosts = Math.max(5, Math.min(100, ctx.config.x.maxPostsPerAccount));
      const state = ctx.source.config.sinceIds ?? {};
      let nextRunAt: string | undefined;
      for (const e of all(ctx.db, `SELECT * FROM entities WHERE watched=1 AND x_status='verified' AND x_user_id IS NOT NULL`)) {
        if (remaining() < maxPosts * pricePost) {
          return { items, connection: 'budget_exhausted', message: `Budgetgrenze erreicht ($${budget.toFixed(2)}/Monat). ${items.length} Posts gelesen.` };
        }
        const since = state[e.x_user_id] ? `&since_id=${state[e.x_user_id]}` : '';
        const { data, headers } = await xGet(
          ctx,
          `/users/${e.x_user_id}/tweets?max_results=${maxPosts}&exclude=retweets,replies&tweet.fields=created_at,entities,referenced_tweets,public_metrics,edit_history_tweet_ids,note_tweet,lang${since}`,
        );
        const posts: any[] = data.data ?? [];
        recordUsage(ctx, 'users/:id/tweets', posts.length, pricePost);
        if (posts[0]) state[e.x_user_id] = posts[0].id;
        for (const p of posts) {
          const textBody: string = p.note_tweet?.text ?? p.text ?? '';
          const urls = (p.entities?.urls ?? []).map((u: any) => u.unwound_url ?? u.expanded_url).filter((u: any) => typeof u === 'string' && !/x\.com|twitter\.com/.test(u));
          items.push({
            externalId: p.id,
            url: `https://x.com/${e.x_handle}/status/${p.id}`,
            title: textBody.split('\n')[0].slice(0, 140),
            author: `${e.name} (@${e.x_handle})`,
            text: textBody,
            publishedAt: p.created_at,
            kind: 'x_post',
            meta: { xUserId: e.x_user_id, handle: e.x_handle, entityId: e.id, quoted: (p.referenced_tweets ?? []).find((r: any) => r.type === 'quoted')?.id ?? null, edits: p.edit_history_tweet_ids?.length ?? 1, lang: p.lang },
            volatileMeta: { metrics: p.public_metrics ?? {} },
            links: urls,
          });
        }
        if (headers['x-rate-limit-remaining'] === '0' && headers['x-rate-limit-reset']) {
          nextRunAt = new Date(Number(headers['x-rate-limit-reset']) * 1000).toISOString();
          break;
        }
      }
      ctx.source.config.sinceIds = state;
      run(ctx.db, `UPDATE sources SET config=? WHERE id=?`, JSON.stringify(ctx.source.config), ctx.source.id);

      // 3) Compliance: detect deleted posts weekly so we can purge them as required by X's developer terms.
      const removed: string[] = [];
      const lastCompliance = ctx.source.config.lastComplianceAt ? Date.parse(ctx.source.config.lastComplianceAt) : 0;
      if (Date.now() - lastCompliance > 7 * 86400_000) {
        const stored = all(ctx.db, `SELECT external_id FROM posts WHERE source_id=? AND status='active' AND published_at > ? LIMIT 300`, ctx.source.id, new Date(Date.now() - 30 * 86400_000).toISOString()).map((r) => r.external_id);
        for (let i = 0; i < stored.length; i += 100) {
          const ids = stored.slice(i, i + 100);
          if (remaining() < ids.length * pricePost) break;
          const { data } = await xGet(ctx, `/tweets?ids=${ids.join(',')}`);
          recordUsage(ctx, 'tweets (compliance)', (data.data ?? []).length, pricePost);
          for (const err of data.errors ?? []) if (err.resource_id && /not found|deleted|suspended|authoriz/i.test(`${err.title} ${err.detail}`)) removed.push(err.resource_id);
        }
        ctx.source.config.lastComplianceAt = stored.length ? nowIso() : ctx.source.config.lastComplianceAt;
        run(ctx.db, `UPDATE sources SET config=? WHERE id=?`, JSON.stringify(ctx.source.config), ctx.source.id);
      }
      const verified = Number(one(ctx.db, `SELECT COUNT(*) n FROM entities WHERE watched=1 AND x_status='verified'`)?.n ?? 0);
      return {
        items,
        removedExternalIds: removed,
        nextRunAt,
        connection: 'connected',
        message: verified ? `${verified} verifizierte Accounts · Ausgaben diesen Monat $${xMonthlySpend(ctx).toFixed(3)} von $${budget.toFixed(2)}` : 'Verbunden, aber keine verifizierten Accounts auf der Watchlist.',
      };
    } catch (e) {
      if (e instanceof FetchError && (e.status === 401 || e.status === 403)) {
        return { items: [], connection: 'needs_credentials', message: `X API lehnt den Token ab (HTTP ${e.status}). Bitte Token und App-Berechtigungen prüfen.` };
      }
      if (e instanceof FetchError && e.status === 402) return { items: [], connection: 'budget_exhausted', message: 'X API: Kein Guthaben (HTTP 402).' };
      throw e;
    }
  },
};

