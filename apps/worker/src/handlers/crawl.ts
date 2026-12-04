import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Handler } from '../consumer.js';
import { runMevzuat, runResmiGazete, type PipelineDeps } from '../pipeline.js';
import {
  indexAlreadyRead,
  runAnnouncementSource,
  type AnnouncementResult,
} from '../announcements.js';
import { ANNOUNCEMENT_SOURCES, gazetteNoticesSpec } from '../sources-registry.js';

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
  pipeline: PipelineDeps;
  log: (event: Record<string, unknown>) => void;
  /**
   * Read without writing. Left unset the pass stores what it finds and creates a
   * draft for every firm subscribed to the source, which is the whole point.
   */
  dryRun?: boolean | undefined;
  /**
   * While true, a pass is refused before anything is fetched.
   *
   * Refused *here*, not deeper: a pass classifies and summarises what it finds,
   * so there is no useful half of it to run. Returning success leaves the index
   * fingerprint untouched and burns none of an item's retry budget, which is
   * what makes this reversible - the unread stay unread until it is off again.
   */
  paidWorkPaused?: boolean | undefined;
  /** Injected in tests. */
  today?: () => string;
  /** Injected in tests; the clock the staleness check reads. */
  now?: () => Date;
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
    run: async (deps, date, tier) => {
      const result = await runResmiGazete(deps, date, {
        // The probe is a question, not a crawl: it asks whether anything was
        // published outside the window we believe in. One item is enough to
        // answer it; the rest are left marked unread and the next pass takes
        // them. Eight inside the window: a supplementary issue can bring
        // thirty items, and each pass is one index request plus these.
        maxItems: tier === 'off_window' ? 1 : 8,
      });

      // Rekabet Kurumu and SEDDK, through the Gazette they publish in - read
      // once per issue, because a day's notices do not change after it appears
      // and the Gazette's daily budget is ten requests.
      //
      // A failure here is logged, not thrown. The Gazette pass itself succeeded,
      // and reporting it as failed would feed the circuit breaker against the one
      // source every firm depends on, over a notice page.
      //
      // Also a notices index an earlier pass did not finish: it is not re-read
      // for being unchanged, only for having unread items, and today's index
      // no longer points at it once the date has moved on.
      const noticeIndexes = new Set<string>(await unfinishedNoticeIndexes(deps));
      if (result.miscNoticesUrl && !(await indexAlreadyRead(deps.db, result.miscNoticesUrl))) {
        noticeIndexes.add(result.miscNoticesUrl);
      }
      const passes: AnnouncementResult[] = [];
      for (const url of noticeIndexes) {
        try {
          passes.push(await runAnnouncementSource(deps, gazetteNoticesSpec(url), { maxItems: 5 }));
        } catch (error) {
          deps.log({ event: 'gazette_notices_failed', url, error: String(error) });
        }
      }
      const notices: AnnouncementResult | null = passes[0]
        ? {
            ...passes[0],
            listed: passes.reduce((n, p) => n + p.listed, 0),
            documentsStored: passes.reduce((n, p) => n + p.documentsStored, 0),
          }
        : null;
      return { ...result, notices };
    },
    describe: (r: {
      itemsInIndex: number;
      processed: unknown[];
      documentsStored: number;
      documentsAlreadyKnown: number;
      totalCostUsd: number;
      indexesRead: string[];
      itemsAlreadyRead: number;
      leftForNextPass: number;
      notices: AnnouncementResult | null;
    }) => ({
      itemsInIndex: r.itemsInIndex,
      // Today's issue, its supplements, yesterday's last look, the backlog.
      indexesRead: r.indexesRead.length,
      alreadyRead: r.itemsAlreadyRead,
      leftForNextPass: r.leftForNextPass,
      // Attempted and produced, separately. `processed` counts everything the
      // pass touched - unfetchable items, scanned PDFs, classifier drops - so
      // reporting it alone reads as output when it is only effort.
      attempted: r.processed.length,
      stored: r.documentsStored,
      alreadyKnown: r.documentsAlreadyKnown,
      costUsd: Number(r.totalCostUsd.toFixed(4)),
      ...(r.notices
        ? { notices: { listed: r.notices.listed, stored: r.notices.documentsStored } }
        : {}),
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

  // Every institution that publishes an announcement list shares one pass, so
  // they are generated from the registry rather than written out. The table
  // above is for the two sources whose shape is genuinely their own; a third
  // hand-written entry that differed only in a URL would be the copy this
  // avoids.
  ...Object.fromEntries(
    ANNOUNCEMENT_SOURCES.map((spec) => [
      spec.key,
      {
        run: (deps: PipelineDeps, _date: string, tier: 'in_window' | 'off_window') =>
          runAnnouncementSource(deps, spec, {
            // The probe asks one question: has anything appeared. The conditional
            // index check usually answers it without reading a single document,
            // and when the list has moved, one item is enough to prove it - the
            // window learner widens the window and the next in-window pass takes
            // the rest.
            maxItems: tier === 'off_window' ? 1 : 3,
          }),
        describe: (r: AnnouncementResult) => ({
          indexesUnchanged: r.indexesUnchanged,
          listed: r.listed,
          alreadyKnown: r.alreadyKnown,
          outOfHorizon: r.outOfHorizon,
          fetched: r.fetched,
          noticed: r.noticed,
          leftForNextPass: r.leftForNextPass,
          stored: r.documentsStored,
          costUsd: Number(r.totalCostUsd.toFixed(4)),
        }),
      } as Adapter,
    ]),
  ),
};

export function createCrawlHandler(deps: CrawlDeps, fallback: Handler): Handler {
  return async (message) => {
    const parsed = crawlPayloadSchema.safeParse(message.payload);
    // Not a source fetch - the nightly window learner shares this queue.
    if (!parsed.success) return fallback(message);

    const { sourceId, tier } = parsed.data;

    if (deps.paidWorkPaused) {
      // A success, like the kill switch above: the job is done, and doing it
      // means not fetching. The next tick will ask again.
      deps.log({ event: 'crawl_skipped', sourceId, tier, reason: 'paid work is paused' });
      return { ok: true };
    }

    const rows = await deps.pipeline.db.execute<{
      key: string;
      name_tr: string;
      poll_interval_in_window_s: number;
      poll_interval_off_window_s: number;
    }>(sql`
      select key, name_tr, poll_interval_in_window_s, poll_interval_off_window_s
      from sources where id = ${sourceId}::uuid and status = 'active'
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

    // The decision to crawl was made when this message was written, not now.
    //
    // Everything that keeps us welcome is evaluated at that moment by
    // app.due_sources: whether we are inside the publication window, whether four
    // hours have passed since the last off-window probe, whether the probe's
    // share of the day's budget is left. A message that has waited longer than
    // one polling interval has outlived all of it, and a fresher message either
    // already exists or arrives on the next tick.
    //
    // Without this, a worker that has been down since morning comes back and
    // performs a morning's worth of scheduled passes in a minute - measured, on
    // this database: 72 in-window and 52 off-window messages for one source,
    // written five minutes apart while nothing was consuming them. The politeness
    // layer would refuse most of them on the daily budget, but "the budget caught
    // it" is not the same as not asking, and the off-window probes would have run
    // nowhere near four hours apart.
    const maxAgeS =
      tier === 'in_window' ? source.poll_interval_in_window_s : source.poll_interval_off_window_s;
    const ageS = ((deps.now ?? (() => new Date()))().getTime() - message.enqueuedAt.getTime()) / 1000;

    if (ageS > maxAgeS) {
      deps.log({
        event: 'crawl_skipped',
        source: source.key,
        tier,
        reason: 'stale',
        ageS: Math.round(ageS),
        maxAgeS,
      });
      // A success: the job is done, and doing it means not fetching.
      return { ok: true };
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
        { ...deps.pipeline, dryRun: deps.dryRun },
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

/**
 * The Gazette's notices indexes that an earlier pass left unfinished.
 *
 * Kept under the Gazette's own source, because that is whose site they are on
 * and whose budget they spend.
 */
async function unfinishedNoticeIndexes(deps: PipelineDeps): Promise<string[]> {
  const rows = await deps.db.execute<{ url: string }>(sql`
    select f.url from index_fingerprints f
      join sources s on s.id = f.source_id
     where s.key = 'resmi-gazete' and f.unread_items and f.url like '%/ilanlar/%'
  `);
  return rows.map((r) => r.url);
}
