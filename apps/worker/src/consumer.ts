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
  /** How long to wait when the queue is empty. */
  idlePollMs: number;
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
 */
export function startConsumer(db: Database, options: ConsumerOptions): ConsumerHandle {
  const { queue, handler, workerId, visibilityTimeoutS, idlePollMs } = options;
  const batchSize = options.batchSize ?? 5;
  const log = options.onLog ?? (() => {});
  const report = options.report ?? (() => ({}));

  let running = true;
  let processed = 0;

  const done = (async () => {
    while (running) {
      let messages: QueueMessage[];
      try {
        messages = await readBatch(db, queue, visibilityTimeoutS, batchSize);
      } catch (error) {
        // The database being unreachable is not a reason to spin: back off and
        // let the heartbeat go stale so the external monitor notices.
        log({ level: 'error', queue, event: 'read_failed', error: loggableError(error) });
        await sleep(idlePollMs * 5);
        continue;
      }

      if (messages.length === 0) {
        await heartbeat(db, workerId, queue, processed, report()).catch(() => {});
        await sleep(idlePollMs);
        continue;
      }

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

      await heartbeat(db, workerId, queue, processed, report()).catch(() => {});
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
