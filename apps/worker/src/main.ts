import { loadConfig } from '@mr/core';
import { createDatabase } from '@mr/db';
import pino from 'pino';
import { startConsumer, type ConsumerHandle } from './consumer.js';

/**
 * Worker entry point.
 *
 * One process drains every queue. Splitting them across processes is a scaling
 * decision to make when a queue actually saturates, not before - and at this
 * volume (a few hundred documents a day) nothing will.
 */

const config = loadConfig();
const logger = pino({ level: config.LOG_LEVEL });

// The owner connection: the pipeline crosses tenants by design (one document is
// summarised once for everyone), and nothing here takes a tenant id from user
// input. Anything serving an HTTP request uses the RLS-bound `app` connection.
const db = createDatabase({ ownerUrl: config.DATABASE_URL });

const handles: ConsumerHandle[] = [];

function consume(queue: string, visibilityTimeoutS = config.QUEUE_VISIBILITY_TIMEOUT_S): void {
  handles.push(
    startConsumer(db.owner, {
      queue,
      workerId: `${config.WORKER_ID}:${queue}`,
      visibilityTimeoutS,
      idlePollMs: config.QUEUE_POLL_INTERVAL_MS,
      onLog: (event) => logger.info(event),
      handler: async (message) => {
        // Handlers land in the next commits; until then a message is left to
        // retry rather than acknowledged, so nothing is silently dropped.
        logger.warn({ queue, msgId: message.msgId }, 'no handler registered yet');
        return { ok: false, error: 'handler not implemented' };
      },
    }),
  );
}

for (const queue of ['crawl', 'extract', 'classify', 'summarise', 'fanout', 'notify', 'retention']) {
  consume(queue);
}
// Sending is the slowest step and the one that must never be handed to a second
// worker mid-flight, so it gets a longer lease.
consume('deliver', 300);

logger.info({ workerId: config.WORKER_ID, queues: handles.length }, 'worker started');

async function shutdown(signal: string): Promise<void> {
  logger.info({ signal }, 'shutting down');
  for (const handle of handles) handle.stop();
  await Promise.allSettled(handles.map((h) => h.done));
  await db.close();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
