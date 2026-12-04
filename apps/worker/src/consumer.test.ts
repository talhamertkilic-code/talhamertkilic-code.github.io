import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import type { Database } from '@mr/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startConsumer } from './consumer.js';

/**
 * How often an idle worker talks to the database.
 *
 * This is timing, which is the kind of behaviour nobody notices regressing: a
 * loop that polls ten times too often still passes every functional test and
 * only shows up as a bill, or - as it did here - as 22.9% of the database's
 * time spent answering "anything?" with "no". So the interval is asserted.
 */

const dialect = new PgDialect();

interface Recorded {
  reads: number;
  beats: number;
  archives: number;
  /** When each read happened, on the fake clock. */
  readAt: number[];
}

/**
 * A database that answers `pgmq.read` from a script of batches and counts what
 * it was asked. Everything else succeeds silently.
 */
function fakeDb(batches: number[][], recorded: Recorded): Database {
  let read = 0;
  const execute = vi.fn(async (query: SQL) => {
    const { sql: text } = dialect.sqlToQuery(query);

    if (text.includes('pgmq.read')) {
      recorded.reads += 1;
      recorded.readAt.push(Date.now());
      const batch = batches[read] ?? [];
      read += 1;
      return batch.map((msgId) => ({
        msg_id: msgId,
        read_ct: 1,
        enqueued_at: new Date(),
        message: { id: String(msgId) },
      }));
    }
    if (text.includes('worker_heartbeats')) {
      recorded.beats += 1;
      return [];
    }
    if (text.includes('pgmq.archive')) {
      recorded.archives += 1;
      return [];
    }
    return [];
  });

  return { execute } as unknown as Database;
}

function recorder(): Recorded {
  return { reads: 0, beats: 0, archives: 0, readAt: [] };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

/** Let the loop run for `ms` of its own clock, yielding to its awaits. */
async function advance(ms: number): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
}

describe('the consumer loop', () => {
  it('asks an empty queue less and less often, up to the ceiling', async () => {
    const recorded = recorder();
    const consumer = startConsumer(fakeDb([], recorded), {
      queue: 'notify',
      workerId: 'w:notify',
      visibilityTimeoutS: 120,
      idlePollMs: 1000,
      maxIdlePollMs: 8000,
      handler: async () => ({ ok: true }),
    });

    // 1s, 1.5s, 2.25s, 3.4s, 5.1s, 7.6s, then 8s from there: the first minute
    // costs nine reads where a fixed one-second poll would have cost sixty.
    await advance(60_000);
    expect(recorded.reads).toBeGreaterThan(5);
    expect(recorded.reads).toBeLessThan(15);

    // And it settles at the ceiling rather than growing without bound.
    const atOneMinute = recorded.reads;
    await advance(60_000);
    expect(recorded.reads - atOneMinute).toBeGreaterThanOrEqual(6);
    expect(recorded.reads - atOneMinute).toBeLessThanOrEqual(9);

    consumer.stop();
    await advance(20_000);
    await consumer.done;
  });

  it('goes back to asking quickly as soon as there is work', async () => {
    const recorded = recorder();
    // Empty for a long while, then one message, then empty again.
    const batches: number[][] = [];
    for (let i = 0; i < 12; i += 1) batches.push([]);
    batches.push([101]);

    const consumer = startConsumer(fakeDb(batches, recorded), {
      queue: 'deliver',
      workerId: 'w:deliver',
      visibilityTimeoutS: 120,
      idlePollMs: 1000,
      maxIdlePollMs: 8000,
      handler: async () => ({ ok: true }),
    });

    // Long enough to reach the ceiling and then find the message.
    await advance(120_000);
    expect(recorded.archives).toBe(1);

    // The thirteenth read is the one that found the message. The gap before it
    // is the ceiling, because the queue had been empty for a long time.
    const found = 12;
    const gapAt = (i: number): number => (recorded.readAt[i] ?? 0) - (recorded.readAt[i - 1] ?? 0);
    expect(gapAt(found)).toBe(8_000);
    // A queue with work in it is drained without pausing between batches.
    expect(gapAt(found + 1)).toBe(0);
    // And the first empty read after the work waits the base interval, not the
    // backed-off one: finding something resets the backoff.
    expect(gapAt(found + 2)).toBe(1_000);

    consumer.stop();
    await advance(20_000);
    await consumer.done;
  });

  it('writes a heartbeat on start-up and then no more often than asked', async () => {
    const recorded = recorder();
    const consumer = startConsumer(fakeDb([], recorded), {
      queue: 'retention',
      workerId: 'w:retention',
      visibilityTimeoutS: 120,
      idlePollMs: 250,
      maxIdlePollMs: 250,
      heartbeatEveryMs: 10_000,
      handler: async () => ({ ok: true }),
    });

    // The first beat is immediate: a worker that has just started and says
    // nothing for ten seconds looks the same as one that died starting.
    await advance(300);
    expect(recorded.beats).toBe(1);

    // Two hundred and forty polls in the minute that follows, six beats.
    await advance(60_000);
    expect(recorded.reads).toBeGreaterThan(200);
    expect(recorded.beats).toBeLessThanOrEqual(8);

    consumer.stop();
    await advance(1_000);
    await consumer.done;
  });

  it('still beats after work, so the job count an operator reads is current', async () => {
    const recorded = recorder();
    const consumer = startConsumer(fakeDb([[1], [2], [3]], recorded), {
      queue: 'crawl',
      workerId: 'w:crawl',
      visibilityTimeoutS: 900,
      idlePollMs: 1000,
      heartbeatEveryMs: 60_000,
      handler: async () => ({ ok: true }),
    });

    await advance(2_000);
    expect(recorded.archives).toBe(3);
    // One per batch, despite the minute-long throttle.
    expect(recorded.beats).toBeGreaterThanOrEqual(3);

    consumer.stop();
    await advance(60_000);
    await consumer.done;
  });
});
