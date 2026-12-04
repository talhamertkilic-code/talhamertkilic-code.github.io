import { sql } from 'drizzle-orm';
import { loggableError } from '@mr/core';
import type { Database } from '@mr/db';
import { decideOutcome, deadLetterSeverity, type HandlerResult } from './outcome.js';

/**
 * The generic pgmq consumer loop.
 *
 * Every queue in the pipeline is drained by this, with only the handler
 * differing. Keeping the loop in one place means the retry semantics, the poison
 * message guard and the heartbeat are written once and cannot drift between
 * queues - the usual way a worker fleet ends up with one queue that silently
 * retries forever.
 */

export interface QueueMessage {
  msgId: number;
  /** How many times pgmq has delivered this message, including now. */
  readCount: number;
  /**
   * When the message was written, not when it was read.
   *
   * A handler whose work was scheduled under a rule that was true at that moment
   * needs this: the gap between the two is the whole of a worker outage, and
   * acting on a stale decision is how a queue turns a backlog into a burst.
   */
  enqueuedAt: Date;
  /** Identifiers only - never personal data (CLAUDE.md red line #9). */
  payload: Record<string, unknown>;
}

export type Handler = (message: QueueMessage) => Promise<HandlerResult>;

export interface ConsumerOptions {
  queue: string;
  handler: Handler;
  workerId: string;
  /** Seconds a message stays invisible while a handler works on it. */
  visibilityTimeoutS: number;
  /** How long to wait after the first empty read. The floor, not the rate. */
  idlePollMs: number;
  /**
   * The longest this loop will sleep on a queue that keeps coming back empty.
   *
   * See the backoff note on `startConsumer`: this is the worst case a message
   * waits before anybody looks at it, so it is the latency the product accepts
   * in exchange for not asking a question whose answer has been "no" for hours.
   */
  maxIdlePollMs?: number;
  /**
   * The shortest gap between two heartbeat writes.
   *
   * Liveness, not bookkeeping: the watchdog calls a role silent after 20
   * minutes, so anything well under that is enough, and writing one per poll
   * only turns an idle worker into a writer.
   */
  heartbeatEveryMs?: number;
  /** How many messages to take per read. */
  batchSize?: number;
  onLog?: (event: Record<string, unknown>) => void;
  /**
   * What the process says about itself with each heartbeat: its configuration
   * as flags, and how long it was frozen. Never a value, never a secret.
   */
  report?: () => Record<string, unknown>;
}

/**
 * Read up to `batchSize` messages, making them invisible for
 * `visibilityTimeoutS`.
 *
 * If this worker dies mid-handler, the timeout expires and another worker picks
 * the message up. That is why the visibility timeout must exceed the slowest
 * realistic handler: a summarisation call taking longer than the timeout would
 * be handed to a second worker while the first is still working, and the
 * document would be summarised twice.
 */
async function readBatch(
  db: Database,
  queue: string,
  visibilityTimeoutS: number,
  batchSize: number,
): Promise<QueueMessage[]> {
  const rows = await db.execute<{
    msg_id: number;
    read_ct: number;
    enqueued_at: string | Date;
    message: unknown;
  }>(
    sql`select msg_id, read_ct, enqueued_at, message
        from pgmq.read(${queue}, ${visibilityTimeoutS}, ${batchSize})`,
  );

  return [...rows].map((row) => ({
    msgId: Number(row.msg_id),
    readCount: Number(row.read_ct),
    enqueuedAt: row.enqueued_at instanceof Date ? row.enqueued_at : new Date(row.enqueued_at),
    payload: (row.message ?? {}) as Record<string, unknown>,
  }));
}

/** Archived rather than deleted: pgmq keeps the row, and retention expires it. */
async function archive(db: Database, queue: string, msgId: number): Promise<void> {
  await db.execute(sql`select pgmq.archive(${queue}, ${msgId}::bigint)`);
}

/**
 * End of the automatic road: archive the message so it stops being retried, and
 * raise an alert so a person knows it needs attention. Both in one transaction -
 * a message that is quietly parked without an alert is a silent failure, which
 * is the class of bug this system works hardest to avoid.
 */
async function deadLetter(
  db: Database,
  queue: string,
  msgId: number,
  reason: string,
  payload: Record<string, unknown>,
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pgmq.archive(${queue}, ${msgId}::bigint)`);
    await tx.execute(sql`
      select app.raise_alert(
        ${`queue:${queue}:dead_letter`},
        ${deadLetterSeverity(queue)}::alert_severity,
        ${`Kuyruk "${queue}": bir iş kalıcı olarak başarısız oldu (${queue}:${msgId}). Sebep: ${reason}. Mesaj: ${JSON.stringify(payload).slice(0, 160)}. Sebep giderildiyse: npm run ops:act -- dead-letter-retry ${queue}:${msgId} --why "..."`},
        NULL,
        NULL
      )
    `);
  });
}

/** Push a message's next visibility further out, implementing our own backoff. */
async function delayRedelivery(
  db: Database,
  queue: string,
  msgId: number,
  afterMs: number,
): Promise<void> {
  const seconds = Math.ceil(afterMs / 1000);
  await db.execute(sql`select pgmq.set_vt(${queue}, ${msgId}::bigint, ${seconds})`);
}

async function heartbeat(
  db: Database,
  workerId: string,
  role: string,
  jobsProcessed: number,
  detail: Record<string, unknown>,
): Promise<void> {
  // An alerting system inside the thing it monitors cannot report its own death,
  // so this row is what an external monitor watches for silence.
  await db.execute(sql`
    insert into worker_heartbeats (worker_id, role, last_seen_at, jobs_processed, detail)
    values (${workerId}, ${role}, now(), ${jobsProcessed}, ${JSON.stringify(detail)}::jsonb)
    on conflict (worker_id) do update
      set last_seen_at = now(), jobs_processed = ${jobsProcessed}, detail = excluded.detail
  `);
}

export interface ConsumerHandle {
  stop: () => void;
  done: Promise<void>;
}

/**
 * Run until stopped.
 *
 * Stopping is cooperative: the loop finishes the message in flight rather than
 * abandoning it. A handler killed mid-send could leave a client email sent but
 * unrecorded, and the delivery log is what proves to a firm what went out.
 *
 * ## Why an idle queue is asked less and less often
 *
 * Measured on the live database (2026-09-26): `pgmq.read` was 468,879 calls and
 * **22.9% of all database time**, and the heartbeat beside it another 6.4% over
 * 469,080 writes. Almost none of it found anything. Six queues asking every two
 * seconds is 259,000 questions a day, and this pipeline's work arrives on cron
 * ticks measured in minutes - so the overwhelming majority of those questions
 * were asked of a queue that had been empty since the last tick.
 *
 * A fixed poll interval cannot be both: short enough to pick work up promptly
 * and long enough not to dominate a small instance's database. So the interval
 * is not fixed. Each consecutive empty read multiplies the wait by half again,
 * up to `maxIdlePollMs`; the first message resets it to `idlePollMs`. A queue
 * that is working stays responsive, and one that has been empty all night is
 * asked twice a minute.
 *
 * What this costs is stated plainly because it is real: a message enqueued at
 * the worst moment waits up to `maxIdlePollMs` before anybody looks at it. That
 * is acceptable here and nowhere near acceptable everywhere - every producer in
 * this system is a cron tick or a lawyer clicking approve, and none of them is
 * waiting on a round trip.
 */
export function startConsumer(db: Database, options: ConsumerOptions): ConsumerHandle {
  const { queue, handler, workerId, visibilityTimeoutS, idlePollMs } = options;
  const batchSize = options.batchSize ?? 5;
  const maxIdlePollMs = Math.max(options.maxIdlePollMs ?? 30_000, idlePollMs);
  const heartbeatEveryMs = options.heartbeatEveryMs ?? 15_000;
  const log = options.onLog ?? (() => {});
  const report = options.report ?? (() => ({}));

  let running = true;
  let processed = 0;
  let idleMs = idlePollMs;
  let lastBeatAt = 0;

  /**
   * Write the heartbeat unless one was written recently.
   *
   * `force` is for the moments the row has to be right rather than merely
   * fresh: the first beat after start-up, and the one after work was done, which
   * carries `jobsProcessed`.
   */
  async function beat(force: boolean): Promise<void> {
    const now = Date.now();
    if (!force && now - lastBeatAt < heartbeatEveryMs) return;
    lastBeatAt = now;
    await heartbeat(db, workerId, queue, processed, report()).catch(() => {});
  }

  const done = (async () => {
    while (running) {
      let messages: QueueMessage[];
      try {
        messages = await readBatch(db, queue, visibilityTimeoutS, batchSize);
      } catch (error) {
        // The database being unreachable is not a reason to spin: back off and
        // let the heartbeat go stale so the external monitor notices.
        log({ level: 'error', queue, event: 'read_failed', error: loggableError(error) });
        await sleep(Math.min(idlePollMs * 5, maxIdlePollMs));
        continue;
      }

      if (messages.length === 0) {
        await beat(false);
        await sleep(idleMs);
        idleMs = Math.min(Math.ceil(idleMs * 1.5), maxIdlePollMs);
        continue;
      }

      // Work arrived: ask again immediately once this batch is done, and keep
      // asking quickly until the queue runs dry again.
      idleMs = idlePollMs;

      for (const message of messages) {
        if (!running) break;

        let result: HandlerResult;
        try {
          result = await handler(message);
        } catch (error) {
          // A handler that throws is a bug, not a business outcome. Treat it as
          // transient so it retries, but record it loudly.
          // Not the raw message: a failing query carries its parameters, and this
          // string becomes the dead-letter alert that leaves for Telegram.
          result = { ok: false, error: loggableError(error) };
          log({ level: 'error', queue, msgId: message.msgId, event: 'handler_threw', error: result.error });
        }

        const outcome = decideOutcome(result, message.readCount);

        try {
          switch (outcome.action) {
            case 'archive':
              await archive(db, queue, message.msgId);
              processed += 1;
              break;
            case 'retry':
            case 'defer':
              await delayRedelivery(db, queue, message.msgId, outcome.afterMs);
              break;
            case 'dead_letter':
              await deadLetter(db, queue, message.msgId, outcome.reason, message.payload);
              log({ level: 'warn', queue, msgId: message.msgId, event: 'dead_letter', reason: outcome.reason });
              break;
          }
        } catch (error) {
          // Failing to record the outcome leaves the message visible again after
          // its timeout, which is the safe direction: it will be retried rather
          // than lost.
          log({ level: 'error', queue, msgId: message.msgId, event: 'outcome_failed', error: loggableError(error) });
        }
      }

      // Forced: this is the beat that carries the new `jobsProcessed`, and a
      // count that lags behind the work is the one an operator distrusts.
      await beat(true);
    }
  })();

  return {
    stop: () => {
      running = false;
    },
    done,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
