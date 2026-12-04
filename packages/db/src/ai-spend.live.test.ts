import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { aiSpendBySource, aiSpendState, recordAiCall } from './ai-spend.js';
import { createDatabase, type Database } from './client.js';

/**
 * The spend fuse, against the database and against the thresholds it is actually
 * configured with.
 *
 * Two properties are worth a test and they pull in opposite directions, which is
 * the whole reason this exists:
 *
 *   - crossing the warning line must **not** stop anything
 *   - crossing the stop line must stop summarising
 *
 * The first is the one that would rot quietly. A ceiling that throttles a busy
 * month takes the product away from the firm paying for it, so "warn keeps
 * working" is a promise to a customer, not an implementation detail - and the
 * easiest way to break it is a well-meaning change to one CASE branch.
 *
 * Nothing here writes `app_settings`. The first version did, to pin the
 * thresholds, and that was a bug in the test: a row lock on a table every other
 * suite reads is held for the whole transaction, so four files in parallel
 * started failing on `lock_timeout` as soon as one was added (20260926160000).
 * Reading the configured numbers and spending against them is both safer and a
 * better test - it fails if somebody sets a threshold that makes no sense.
 */

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

function databaseUrl(): string | undefined {
  if (process.env['DATABASE_URL']) return process.env['DATABASE_URL'];
  try {
    const line = readFileSync(join(repoRoot, '.env'), 'utf8')
      .split(/\r?\n/)
      .find((l) => l.startsWith('DATABASE_URL='));
    return line?.slice('DATABASE_URL='.length).trim() || undefined;
  } catch {
    return undefined;
  }
}

const url = databaseUrl();
const handles = url ? createDatabase({ ownerUrl: url, max: 1 }) : null;

afterAll(async () => {
  await handles?.close();
});

class Rollback extends Error {}

async function inRolledBackTx(body: (tx: Database) => Promise<void>): Promise<void> {
  if (!handles) return;
  try {
    await handles.owner.transaction(async (tx) => {
      await body(tx as unknown as Database);
      throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }
}

describe.skipIf(!handles)('the model spend ledger', () => {
  it('is configured with a fuse well above any plausible month', async () => {
    await inRolledBackTx(async (tx) => {
      const state = await aiSpendState(tx);

      // The measured worst plausible month is about $200 and the busiest real day
      // cost $1.37. A stop level at or below those would make the fuse a budget,
      // which is the one thing it must not be.
      expect(state.stopDailyUsd ?? 0).toBeGreaterThan(20);
      expect(state.stopMonthlyUsd ?? 0).toBeGreaterThan(250);
      // And the warning has to come first, or it is not a warning.
      expect(state.warnDailyUsd ?? 0).toBeLessThan(state.stopDailyUsd ?? 0);
      expect(state.warnMonthlyUsd ?? 0).toBeLessThan(state.stopMonthlyUsd ?? 0);
    });
  });

  it('adds up what was spent and stays quiet under the lines', async () => {
    await inRolledBackTx(async (tx) => {
      const before = await aiSpendState(tx);
      const after = await recordAiCall(tx, {
        kind: 'summarise',
        model: 'claude-sonnet-5',
        costUsd: 0.0426,
        inputTokens: 2880,
        outputTokens: 1100,
      });

      expect(after.todayUsd - before.todayUsd).toBeCloseTo(0.0426, 5);
      // Only meaningful while the day is genuinely quiet, which it is: the ledger
      // opened today and the worker has spent nothing through it.
      if (before.todayUsd + 0.0426 < (before.warnDailyUsd ?? Infinity)) {
        expect(after.verdict).toBe('ok');
      }
    });
  });

  /**
   * The promise to the customer: the warning is a message.
   *
   * If this ever fails because `warn` started stopping work, the fix is the code,
   * not the test. A firm's bulletin must not stop arriving because our month was
   * busier than we guessed.
   */
  it('warns without stopping, and stays warning', async () => {
    await inRolledBackTx(async (tx) => {
      const state = await aiSpendState(tx);
      const warn = state.warnDailyUsd;
      const stop = state.stopDailyUsd;
      if (warn === null || stop === null) return;

      // Land between the two lines, whatever they are set to.
      const target = warn + (stop - warn) / 4;
      const first = await recordAiCall(tx, {
        kind: 'summarise',
        model: 'claude-sonnet-5',
        costUsd: Number((target - state.todayUsd).toFixed(6)),
      });
      expect(first.verdict).toBe('warn');

      // Warning is a steady state, not a countdown: a second call still warns.
      const second = await recordAiCall(tx, { kind: 'summarise', model: 'claude-sonnet-5', costUsd: 0.05 });
      expect(second.verdict).toBe('warn');
      expect(second.todayUsd).toBeLessThan(stop);
    });
  });

  it('blows the daily fuse only at the fuse', async () => {
    await inRolledBackTx(async (tx) => {
      const state = await aiSpendState(tx);
      const stop = state.stopDailyUsd;
      if (stop === null) return;

      // A cent under: still working.
      const under = await recordAiCall(tx, {
        kind: 'summarise',
        model: 'claude-sonnet-5',
        costUsd: Number((stop - state.todayUsd - 0.01).toFixed(6)),
      });
      expect(under.verdict).not.toBe('stop');

      const over = await recordAiCall(tx, { kind: 'summarise', model: 'claude-sonnet-5', costUsd: 0.02 });
      expect(over.verdict).toBe('stop');
      expect(over.todayUsd).toBeGreaterThanOrEqual(stop);
    });
  });

  /** The monthly fuse is independent: a quiet day inside an expensive month. */
  it('blows the monthly fuse even when today is cheap', async () => {
    await inRolledBackTx(async (tx) => {
      const state = await aiSpendState(tx);
      const monthlyStop = state.stopMonthlyUsd;
      const dailyStop = state.stopDailyUsd;
      if (monthlyStop === null || dailyStop === null) return;

      // Spent earlier this month, not today, so the daily figure stays small.
      // Split across rows because one call may not exceed the sanity check on the
      // column - which is itself a guard worth having.
      const earlier = monthlyStop - state.monthUsd + 1;
      const perRow = 900;
      for (let left = earlier; left > 0; left -= perRow) {
        await tx.execute(sql`
          insert into ai_calls (called_at, kind, model, cost_usd)
          values (date_trunc('month', now() at time zone 'Europe/Istanbul') + interval '2 days',
                  'summarise', 'claude-sonnet-5', ${Math.min(left, perRow)})
        `);
      }

      const after = await recordAiCall(tx, { kind: 'classify', model: 'gpt-5.6-luna', costUsd: 0.0004 });
      expect(after.verdict).toBe('stop');
      expect(after.todayUsd).toBeLessThan(dailyStop);
      expect(after.monthUsd).toBeGreaterThanOrEqual(monthlyStop);
    });
  });

  /**
   * The question the ledger was added to answer.
   *
   * Before it, "which source is expensive" needed a hand-written join against
   * `crawl_runs` - which is how BDDK's $0.23 per document, thirteen times the
   * average, was found in the first place.
   */
  it('attributes cost to the source that caused it', async () => {
    await inRolledBackTx(async (tx) => {
      const sources = await tx.execute<{ id: string; key: string }>(sql`
        select id, key from sources order by key limit 2
      `);
      const [first, second] = [...sources];
      if (!first || !second) return;

      const doc = await tx.execute<{ id: string }>(sql`select id from documents limit 1`);
      const documentId = doc[0]?.id ?? null;

      await recordAiCall(tx, {
        kind: 'summarise', model: 'claude-sonnet-5', costUsd: 0.5,
        sourceId: first.id, documentId,
      });
      await recordAiCall(tx, {
        kind: 'summarise', model: 'claude-sonnet-5', costUsd: 0.01,
        sourceId: second.id,
      });

      const rows = await aiSpendBySource(tx, { days: 1 });
      expect(rows.find((r) => r.sourceKey === first.key)?.usd).toBeCloseTo(0.5, 4);
      expect(rows.find((r) => r.sourceKey === second.key)?.usd).toBeCloseTo(0.01, 4);
      // Ordered by cost, so the first row is the one to look at.
      expect(rows[0]?.sourceKey).toBe(first.key);
    });
  });

  /** A kind nobody defined is a bug, and the database says so rather than storing it. */
  it('refuses a call it has no category for', async () => {
    await inRolledBackTx(async (tx) => {
      await expect(
        tx.execute(sql`insert into ai_calls (kind, model, cost_usd) values ('embedding', 'x', 1)`),
      ).rejects.toThrow();
    });
  });
});
