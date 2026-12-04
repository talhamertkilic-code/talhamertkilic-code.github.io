import { describe, expect, it, vi } from 'vitest';
import type { Database } from '@mr/db';
import { createRetentionHandler } from './retention.js';
import type { QueueMessage } from '../consumer.js';

/**
 * The nightly sweep's two notes, and the thing that was missing: closing them.
 *
 * An alert only a person can close stays open after the fault is fixed -
 * measured on 2026-09-19, where the note naming five datasets without sweep
 * code was still open a day after all five had been written. An operator who
 * learns that a channel does not close itself stops reading the channel, which
 * costs more than the note was worth.
 */

const message: QueueMessage = { msgId: 1, readCount: 1, enqueuedAt: new Date(), payload: {} };

vi.mock('@mr/db', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, sweepAll: vi.fn(), raiseAlert: vi.fn(), resolveAlert: vi.fn() };
});

const db = {} as Database;
const log = () => {};

async function mocked() {
  return (await import('@mr/db')) as unknown as {
    sweepAll: ReturnType<typeof vi.fn>;
    raiseAlert: ReturnType<typeof vi.fn>;
    resolveAlert: ReturnType<typeof vi.fn>;
  };
}

const swept = (dataset: string, over: Record<string, unknown> = {}) => ({
  dataset,
  action: 'delete',
  affected: 0,
  cappedOut: false,
  ...over,
});

describe('the nightly retention sweep', () => {
  it('says which policies have no code behind them', async () => {
    const m = await mocked();
    m.sweepAll.mockResolvedValue([swept('raw_snapshots'), swept('partner_inquiries', { skipped: 'no_sweep_defined' })]);
    m.raiseAlert.mockReset();
    m.resolveAlert.mockReset();

    await createRetentionHandler({ db, log })(message);

    expect(m.raiseAlert.mock.calls[0]?.[1]).toMatchObject({ dedupeKey: 'retention:unimplemented' });
    expect(m.raiseAlert.mock.calls[0]?.[1]?.messageTr).toContain('partner_inquiries');
    expect(m.resolveAlert).not.toHaveBeenCalledWith(db, 'retention:unimplemented', expect.anything());
  });

  it('closes that note once every policy has its sweep', async () => {
    const m = await mocked();
    m.sweepAll.mockResolvedValue([swept('raw_snapshots', { affected: 3 }), swept('partner_inquiries')]);
    m.raiseAlert.mockReset();
    m.resolveAlert.mockReset();

    await createRetentionHandler({ db, log })(message);

    expect(m.raiseAlert).not.toHaveBeenCalled();
    expect(m.resolveAlert.mock.calls.map((c) => c[1])).toEqual([
      'retention:unimplemented',
      'retention:capped',
    ]);
  });

  it('leaves the backlog note open while a sweep is still hitting its cap', async () => {
    const m = await mocked();
    m.sweepAll.mockResolvedValue([swept('fetch_attempts', { affected: 5000, cappedOut: true })]);
    m.raiseAlert.mockReset();
    m.resolveAlert.mockReset();

    await createRetentionHandler({ db, log })(message);

    expect(m.raiseAlert.mock.calls.map((c) => c[1]?.dedupeKey)).toEqual(['retention:capped']);
    expect(m.resolveAlert.mock.calls.map((c) => c[1])).toEqual(['retention:unimplemented']);
  });

  it('changes nothing on a dry run', async () => {
    const m = await mocked();
    m.sweepAll.mockResolvedValue([swept('partner_inquiries', { skipped: 'no_sweep_defined' })]);
    m.raiseAlert.mockReset();
    m.resolveAlert.mockReset();

    await createRetentionHandler({ db, log })({ ...message, payload: { dryRun: true } });

    expect(m.raiseAlert).not.toHaveBeenCalled();
    expect(m.resolveAlert).not.toHaveBeenCalled();
  });
});
