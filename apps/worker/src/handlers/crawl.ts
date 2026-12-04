import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Handler } from '../consumer.js';
import { runMevzuat, runResmiGazete, type PipelineDeps } from '../pipeline.js';

/**
 * One pass over one source.
 *
 * The scheduler decides *when* (app.due_sources, in SQL, from the source's own
 * publication window); this decides *how*, by dispatching on the source key to
 * the adapter that knows that institution's shape. Adding the 24th institution
 * is a row in `sources` and an entry in the table below.
 */

const crawlPayloadSchema = z.object({
  sourceId: z.uuid(),
  /** Which cadence asked for this: the publication window, or the probe. */
  tier: z.enum(['in_window', 'off_window']),
});

export interface CrawlDeps {
  pipeline: Omit<PipelineDeps, 'persistForOrgId'>;
  log: (event: Record<string, unknown>) => void;
  /**
   * The firm drafts are created for while there is exactly one. Left unset the
   * run reads and stores documents without producing drafts, which is the right
   * behaviour before any firm has signed up.
   */
  persistForOrgId?: string | undefined;
  /** Injected in tests. */
  today?: () => string;
}

/**
 * One pass over one source, by source key.
 *
 * Adding the 24th institution is a row in `sources` and an entry here. A source
 * not named in this table cannot be fetched: the catalogue keeps those `paused`,
 * and un-pausing one is the last line of the commit that adds its adapter.
 *
 * The passes do not have a common return type and are not made to have one. The
 * Gazette's produces documents, classifications and summaries; the Mevzuat Bilgi
 * Sistemi's produces a list of instrument names and no text at all. Forcing them
 * into one shape would mean inventing empty fields for whichever source lacks
 * them, so what each returns is logged by the adapter's own summariser below.
 */
interface Adapter {
  run: (deps: PipelineDeps, date: string, tier: 'in_window' | 'off_window') => Promise<unknown>;
  /** What to put in the log line, in that source's own terms. */
  describe: (result: never) => Record<string, unknown>;
}

const ADAPTERS: Record<string, Adapter> = {
  'resmi-gazete': {
    run: (deps, date, tier) =>
      runResmiGazete(deps, date, {
        // The probe is a question, not a crawl: it asks whether anything was
        // published outside the window we believe in. One item is enough to
        // answer it, and the window learner does the rest on its own schedule.
        maxItems: tier === 'off_window' ? 1 : 5,
      }),
    describe: (r: { itemsInIndex: number; processed: unknown[]; totalCostUsd: number }) => ({
      itemsInIndex: r.itemsInIndex,
      processed: r.processed.length,
      costUsd: Number(r.totalCostUsd.toFixed(4)),
    }),
  },

  // No `maxItems`: the whole list is one page and reading it costs one request,
  // so there is nothing for a probe to economise on. A probe and a full pass are
  // the same work here.
  'mevzuat-bilgi-sistemi': {
    run: (deps, date) => runMevzuat(deps, date),
    describe: (r: { listed: number; recorded: number }) => ({
      listed: r.listed,
      recorded: r.recorded,
    }),
  },
};

export function createCrawlHandler(deps: CrawlDeps, fallback: Handler): Handler {
  return async (message) => {
    const parsed = crawlPayloadSchema.safeParse(message.payload);
    // Not a source fetch - the nightly window learner shares this queue.
    if (!parsed.success) return fallback(message);

    const { sourceId, tier } = parsed.data;

    const rows = await deps.pipeline.db.execute<{ key: string; name_tr: string }>(sql`
      select key, name_tr from sources where id = ${sourceId}::uuid and status = 'active'
    `);
    const source = rows[0];
    if (!source) {
      // Suspended between the scheduler enqueueing this and the worker reading
      // it. The kill switch has to win that race, so this is a success: the job
      // is done, and doing it means not fetching.
      deps.log({ event: 'crawl_skipped', sourceId, reason: 'source is not active' });
      return { ok: true };
    }

    const adapter = ADAPTERS[source.key];
    if (!adapter) {
      // Should be unreachable: a source with no adapter is `paused` in the
      // catalogue and the scheduler never returns it. If it happens, the
      // catalogue and the code have drifted, and retrying will not fix that.
      deps.log({ event: 'crawl_no_adapter', source: source.key });
      return { ok: false, permanent: true, error: `no adapter for source "${source.key}"` };
    }

    // Recorded before the work, not after. The cadence is a fact about attempts:
    // if a pass fails, the next one should still wait its interval rather than
    // retrying immediately against an institution that just refused us.
    await deps.pipeline.db.execute(sql`
      select app.mark_source_polled(${sourceId}::uuid, ${tier}::public.crawl_tier)
    `);

    const date = (deps.today ?? istanbulToday)();

    try {
      const result = await adapter.run(
        { ...deps.pipeline, persistForOrgId: deps.persistForOrgId },
        date,
        tier,
      );

      deps.log({
        event: 'crawl_done',
        source: source.key,
        tier,
        date,
        ...adapter.describe(result as never),
      });
      return { ok: true };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      deps.log({ event: 'crawl_failed', source: source.key, tier, date, error: reason });

      // A politeness refusal is the system working: the budget is spent or the
      // circuit is open, and the next scheduled pass will pick it up. Retrying
      // it here would be an attempt to get around our own rate limit.
      if (/politeness/.test(reason)) return { ok: true };

      return { ok: false, error: reason };
    }
  };
}

/** Istanbul's today - the date an institution means when it says "today". */
function istanbulToday(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}
