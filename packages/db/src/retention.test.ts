import { describe, expect, it, vi } from 'vitest';
import type { Database } from './client.js';
import { sweepOne, unimplementedDatasets, type RetentionPolicy, type SweepResult } from './retention.js';

/**
 * The decisions the sweep makes before it touches anything.
 *
 * What each dataset's SQL actually does is verified against a real Postgres with
 * real aged rows; what belongs here is the logic that decides whether to run the
 * SQL at all - because those are the branches that protect data, and they should
 * fail the build rather than a nightly job.
 */

function fakeDb(rowCount = 3) {
  const executed: string[] = [];
  const db = {
    execute: vi.fn(async (query: unknown) => {
      executed.push(text(query));
      // One shape covering every query the sweeps make: `n` for the counts,
      // `id` for the row pickers, `ok` for app.erase_recipient's boolean.
      const rows = Array.from({ length: rowCount }, (_, i) => ({
        n: rowCount,
        id: `id-${i}`,
        ok: true,
      }));
      return Object.assign(rows, { count: rowCount });
    }),
    transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(db)),
  } as unknown as Database;
  return { db, executed };
}

/** Drizzle's sql template holds its chunks in class instances, not plain strings. */
function text(query: unknown): string {
  const parts: string[] = [];
  const walk = (node: unknown): void => {
    if (typeof node === 'string') { parts.push(node); return; }
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (node && typeof node === 'object') Object.values(node).forEach(walk);
  };
  walk(query);
  return parts.join(' ');
}

const policy = (over: Partial<RetentionPolicy> & { dataset: string }): RetentionPolicy => ({
  retentionDays: 90,
  action: 'delete',
  maxRowsPerRun: 5000,
  enabled: true,
  ...over,
});

describe('what the sweep refuses to touch', () => {
  /**
   * These rows are what a firm shows a regulator: the ETK proof a message was
   * sent, and the KVKK accountability record. A retention job that can reach
   * them is a retention job that can destroy the defence, so the refusal is in
   * the code as well as in the table - the table is one UPDATE away from saying
   * something else.
   */
  it.each(['deliveries', 'audit_log'])(
    'refuses %s younger than three years even when the policy row says delete',
    async (dataset) => {
      const { db, executed } = fakeDb();
      const result = await sweepOne(db, policy({ dataset, action: 'delete', retentionDays: 1 }));

      expect(result.skipped).toBe('protected');
      expect(result.affected).toBe(0);
      expect(executed, 'nothing may be issued for a protected dataset').toHaveLength(0);
    },
  );

  it.each(['deliveries', 'audit_log'])(
    'refuses %s at 1094 days: the floor is the ETK period, not the table',
    async (dataset) => {
      const { db, executed } = fakeDb();
      const result = await sweepOne(db, policy({ dataset, retentionDays: 1094 }));
      expect(result.skipped).toBe('protected');
      expect(executed).toHaveLength(0);
    },
  );

  /**
   * Keeping them for ever was the other failure: every legal text says three
   * years, and past its purpose a record is a KVKK m.7 breach, not caution.
   */
  it.each(['deliveries', 'audit_log'])('sweeps %s once three years have passed', async (dataset) => {
    const { db, executed } = fakeDb();
    const result = await sweepOne(db, policy({ dataset, retentionDays: 1095 }));
    expect(result.skipped).toBeUndefined();
    expect(result.affected).toBe(3);
    expect(executed.join(' ')).toContain(`delete from ${dataset}`);
  });

  it('refuses anything marked protected, whatever its name', async () => {
    const { db, executed } = fakeDb();
    const result = await sweepOne(db, policy({ dataset: 'raw_snapshots', action: 'protected' }));
    expect(result.skipped).toBe('protected');
    expect(executed).toHaveLength(0);
  });

  it('skips a disabled policy without running anything', async () => {
    const { db, executed } = fakeDb();
    const result = await sweepOne(db, policy({ dataset: 'raw_snapshots', enabled: false }));
    expect(result.skipped).toBe('disabled');
    expect(executed).toHaveLength(0);
  });

  /**
   * A period written down and enforced by nothing is the failure this module was
   * built to end. It has to be reported rather than ignored, because a dataset
   * that is never swept looks exactly like one with nothing to sweep.
   */
  it('reports a policy with no implementation instead of passing silently', async () => {
    const { db, executed } = fakeDb();
    const result = await sweepOne(db, policy({ dataset: 'a_dataset_nobody_implemented' }));

    expect(result.skipped).toBe('no_sweep_defined');
    expect(executed).toHaveLength(0);
    expect(unimplementedDatasets([result])).toEqual(['a_dataset_nobody_implemented']);
  });
});

describe('dry run', () => {
  it('counts without deleting', async () => {
    const { db, executed } = fakeDb(7);
    const result = await sweepOne(db, policy({ dataset: 'raw_snapshots' }), { dryRun: true });

    expect(result.affected).toBe(7);
    expect(executed.join(' ')).toContain('count(*)');
    expect(executed.join(' '), 'a dry run must issue no delete').not.toMatch(/delete from/i);
  });

  it('reports the cap rather than the full backlog, and says it was capped', async () => {
    const { db } = fakeDb(500);
    const result = await sweepOne(
      db,
      policy({ dataset: 'raw_snapshots', maxRowsPerRun: 100 }),
      { dryRun: true },
    );
    expect(result.affected).toBe(100);
    expect(result.cappedOut).toBe(true);
  });
});

describe('applying', () => {
  it('deletes and reports how many', async () => {
    const { db, executed } = fakeDb(3);
    const result = await sweepOne(db, policy({ dataset: 'raw_snapshots', maxRowsPerRun: 10 }));

    expect(result.affected).toBe(3);
    expect(result.cappedOut).toBe(false);
    expect(executed.join(' ')).toMatch(/delete from raw_snapshots/i);
  });

  /**
   * The cap is what stands between one wrong date calculation and the customer's
   * history. Hitting it must be visible, so a backlog that never clears can be
   * told apart from a quiet night.
   */
  it('flags a run that reached its cap', async () => {
    const { db } = fakeDb(50);
    const result = await sweepOne(db, policy({ dataset: 'raw_snapshots', maxRowsPerRun: 50 }));
    expect(result.cappedOut).toBe(true);
  });

  it('carries the cap into the statement it runs', async () => {
    const { db, executed } = fakeDb(1);
    await sweepOne(db, policy({ dataset: 'fetch_attempts', maxRowsPerRun: 42 }));
    expect(executed.join(' ')).toMatch(/limit/i);
  });

  /**
   * Archival is an UPDATE, never a DELETE. The provenance is the point: a
   * year-old summary's words are volume, but which client was told and when is
   * evidence, and the two have different lifetimes.
   */
  it.each(['document_bodies', 'summary_bodies', 'sent_draft_bodies'])(
    '%s thins the body rather than removing the row',
    async (dataset) => {
      const { db, executed } = fakeDb(1);
      await sweepOne(db, policy({ dataset, action: 'archive' }));

      const issued = executed.join(' ');
      expect(issued).toMatch(/update/i);
      expect(issued).not.toMatch(/delete from/i);
      expect(issued).toMatch(/null/i);
    },
  );

  it('never deletes a summary a draft still points at', async () => {
    const { db, executed } = fakeDb(1);
    await sweepOne(db, policy({ dataset: 'unused_summaries' }));
    // use_count is a hint that nobody opened it; an attached draft is the fact
    // that somebody did, and deleting it would leave the draft dangling.
    expect(executed.join(' ')).toMatch(/not exists/i);
  });

  it('only removes alerts somebody has already resolved', async () => {
    const { db, executed } = fakeDb(1);
    await sweepOne(db, policy({ dataset: 'operator_alerts' }));
    expect(executed.join(' ')).toMatch(/'resolved'/);
  });
});

describe('erasure', () => {
  /**
   * Erasure has to be provable for one named person, so each one is its own
   * transaction with its own audit entry. An aggregate count proves nothing
   * about any individual, which is exactly what a data-subject request asks for.
   */
  it('erases one client at a time and records each', async () => {
    const { db, executed } = fakeDb(2);
    const result = await sweepOne(db, policy({ dataset: 'recipient_personal_data', retentionDays: 180 }));

    expect(result.affected).toBe(2);
    const issued = executed.join(' ');
    expect(issued).toMatch(/app\.erase_recipient/);
    expect(issued).toMatch(/personal_data\.erased/);
    expect(db.transaction).toHaveBeenCalledTimes(2);
  });

  it('never issues a plain delete against recipients', async () => {
    const { db, executed } = fakeDb(1);
    await sweepOne(db, policy({ dataset: 'recipient_personal_data' }));
    // deliveries references recipients ON DELETE RESTRICT, and those rows are
    // the firm's ETK proof for three years. The row survives; the person does not.
    expect(executed.join(' ')).not.toMatch(/delete from recipients/i);
  });
});

describe('unimplementedDatasets', () => {
  it('picks out only the ones with no code behind them', () => {
    const results: SweepResult[] = [
      { dataset: 'a', action: 'delete', affected: 1, cappedOut: false },
      { dataset: 'b', action: 'delete', affected: 0, cappedOut: false, skipped: 'no_sweep_defined' },
      { dataset: 'c', action: 'protected', affected: 0, cappedOut: false, skipped: 'protected' },
      { dataset: 'd', action: 'delete', affected: 0, cappedOut: false, skipped: 'disabled' },
    ];
    expect(unimplementedDatasets(results)).toEqual(['b']);
  });
});
