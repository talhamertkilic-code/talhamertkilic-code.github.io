import { SENSITIVE_KEYS, loadConfig } from '@mr/core';
import { createDatabase, startOperatorNoteCourier } from '@mr/db';
import { createBrowserPool } from '@mr/fetcher';
import pino from 'pino';
import { startConsumer, type ConsumerHandle, type Handler } from './consumer.js';
import { createSleepDetector } from './sleep-detector.js';
import { sql } from 'drizzle-orm';
import { createFanoutHandler } from './handlers/fanout.js';
import { createDeliverHandler } from './handlers/deliver.js';
import { createMaintenanceHandler } from './handlers/maintenance.js';
import { createTranslateHandler } from './handlers/translate.js';
import { createCrawlHandler } from './handlers/crawl.js';
import { createRetentionHandler } from './handlers/retention.js';
import { createNotifyHandler } from './handlers/notify.js';
import { createPasswordResetHandler } from './handlers/password-reset.js';
import { createOperatorAlertHandler } from './handlers/operator-alerts.js';
import { createSmtpSender } from '@mr/delivery';
import { parseChatIds, sendToAll } from '@mr/alerts';
import { startTelegramInbox } from './telegram-inbox.js';
import { startDeadMansSwitch } from './dead-mans-switch.js';

/**
 * Worker entry point.
 *
 * One process drains every queue. Splitting them across processes is a scaling
 * decision to make when a queue actually saturates, not before - and at this
 * volume (a few hundred documents a day) nothing will.
 */

const config = loadConfig();
/**
 * Last lock on the log line.
 *
 * Every call site here is written not to log an address or a token, and one of
 * them will be wrong one day - the calendar token and a failing query's
 * parameters both reached the log that way (2026-09-20). `SENSITIVE_KEYS` was
 * written for this and had never been wired to anything, so a field named
 * `email` printed itself. Now it cannot, whoever writes the next log line.
 */
const REDACT_PATHS = [
  ...SENSITIVE_KEYS,
  ...SENSITIVE_KEYS.map((key) => `*.${key}`),
  ...SENSITIVE_KEYS.map((key) => `*.*.${key}`),
];

const logger = pino({
  level: config.LOG_LEVEL,
  redact: { paths: REDACT_PATHS, censor: '<gizli>' },
});

// The owner connection: the pipeline crosses tenants by design (one document is
// summarised once for everyone), and nothing here takes a tenant id from user
// input. Anything serving an HTTP request uses the RLS-bound `app` connection.
// Five connections for eight concurrent loops: each query is short, so a loop
// that finds the pool busy waits a moment rather than failing - and the
// session pooler's fifteen are shared with the API and every ops tool.
const db = createDatabase({ ownerUrl: config.DATABASE_URL, max: 5 });

/**
 * The headless browser, for the handful of sources whose list only exists after
 * scripts run.
 *
 * Created here but not launched here: `createBrowserPool` starts Chromium on the
 * first render and not before, so a worker that never touches a browser-channel
 * source never pays for one. That matters on a small instance, where a hundred
 * megabytes of idle renderer is a hundred megabytes not available to the
 * queues.
 */
const browserPool = createBrowserPool();

const handles: ConsumerHandle[] = [];

/**
 * Queues with a handler. Anything not listed here keeps its messages visible
 * rather than acknowledging them, so an unimplemented step is a growing backlog
 * somebody can see - not work that quietly disappeared.
 */
/**
 * Messages a queue receives that it has no handler for.
 *
 * Left visible rather than acknowledged, so an unimplemented step shows up as a
 * growing backlog somebody can see instead of as work that quietly disappeared.
 */
function notImplemented(queue: string): Handler {
  return async (message) => {
    logger.warn({ queue, msgId: message.msgId }, 'no handler registered yet');
    return { ok: false, error: 'handler not implemented' };
  };
}

const maintenance = {
  db: db.owner,
  log: (event: Record<string, unknown>) => logger.info(event),
};

/**
 * Where operator alerts go.
 *
 * Null when unconfigured. That is fine on a development box and serious in
 * production: `app.raise_alert` keeps writing rows either way, and with no
 * channel nobody ever hears them - which is exactly how this component spent its
 * first days, written and tested and imported by nobody.
 */
const operatorChannel =
  config.TELEGRAM_BOT_TOKEN && parseChatIds(config.TELEGRAM_CHAT_IDS).length > 0
    ? { botToken: config.TELEGRAM_BOT_TOKEN, chatIds: parseChatIds(config.TELEGRAM_CHAT_IDS) }
    : null;

if (!operatorChannel) {
  logger.warn(
    'operator alerts have nowhere to go: TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_IDS are required',
  );
}

/**
 * Our own outbound mail. Null when SMTP is not configured, which is a valid way
 * to run - the notify handler says so through the alert channel rather than
 * failing silently every quarter of an hour.
 */
const notifySender =
  config.SMTP_URL && config.NOTIFY_FROM_ADDRESS
    ? createSmtpSender({
        url: config.SMTP_URL,
        from: { address: config.NOTIFY_FROM_ADDRESS, name: config.NOTIFY_FROM_NAME },
      })
    : null;

if (!notifySender) {
  logger.warn(
    'lawyer notifications and password reset codes are disabled: SMTP_URL and NOTIFY_FROM_ADDRESS are required',
  );
}

const notifyFrom = {
  address: config.NOTIFY_FROM_ADDRESS ?? 'noreply@localhost',
  name: config.NOTIFY_FROM_NAME,
};

if (config.PAID_WORK_PAUSED) {
  logger.warn(
    'PAID_WORK_PAUSED: no crawling and no translation - nothing that calls a model will run. ' +
      'Queues, retention and the watchdog still run. Unset it to resume.',
  );
}

const handlers: Record<string, Handler> = {
  fanout: createFanoutHandler(db.owner, (event) => logger.info(event)),
  deliver: createDeliverHandler({
    db: db.owner,
    config,
    log: (event) => logger.info(event),
  }),
  // The crawl queue carries both source fetches and the nightly window learner,
  // so the two handlers are chained: maintenance takes the jobs it recognises and
  // hands the rest to the crawler.
  crawl: createMaintenanceHandler(
    maintenance,
    createCrawlHandler(
      {
        pipeline: {
          db: db.owner,
          // The identity travels in From and X-Crawler-Info, never in the
          // User-Agent: measured, resmigazete.gov.tr's WAF string-matches "Bot"
          // there and drops the request (red line #4). packages/fetcher builds
          // the headers, so no caller can get this wrong.
          identity: {
            contactEmail: config.CRAWLER_CONTACT_EMAIL,
            infoUrl: config.CRAWLER_INFO_URL,
          },
          anthropicKey: config.ANTHROPIC_API_KEY,
          openaiKey: config.OPENAI_API_KEY,
          summaryModel: config.ANTHROPIC_MODEL_SUMMARY,
          classifyModel: config.OPENAI_MODEL_CLASSIFY,
          minDelayMs: config.CRAWLER_MIN_DELAY_MS,
          // A ceiling for this worker, above every budget the catalogue sets;
          // app.domain_daily_budget applies the per-domain figure underneath it.
          //
          // It was 50, below two of those figures, and silently won: TCMB's 150
          // - twelve requests a render, set so the central bank gets seven passes
          // a day - became four, and the Gazette could not read a busy day's
          // supplements. The catalogue is the policy; this only stops a typo in
          // it (the column allows 5000) from becoming a flood.
          dailyBudget: 200,
          workerId: `${config.WORKER_ID}:crawl`,
          log: (event) => logger.info(event),
          // Launched lazily on the first source that needs it, and kept alive
          // afterwards. Chromium costs about a second and a hundred megabytes to
          // start; paying that per page would make the browser channel slow
          // enough that somebody would be tempted to raise concurrency to
          // compensate, which is the one thing the politeness contract does not
          // allow.
          browser: browserPool,
        },
        log: (event) => logger.info(event),
        paidWorkPaused: config.PAID_WORK_PAUSED,
      },
      notImplemented('crawl'),
    ),
  ),
  // The notify queue carries five jobs now: the DSR deadline watcher, the silence
  // check, the operator alert push, the password reset code and the lawyer
  // notification. Each handler takes the payloads it recognises and hands the
  // rest to the next.
  notify: createMaintenanceHandler(
    maintenance,
    createOperatorAlertHandler(
      {
        db: db.owner,
        telegram: operatorChannel,
        log: (event) => logger.info(event),
      },
      createPasswordResetHandler(
        {
          db: db.owner,
          config,
          log: (event) => logger.info(event),
          sender: notifySender,
          from: notifyFrom,
        },
        createNotifyHandler({
          db: db.owner,
          config,
          log: (event) => logger.info(event),
          sender: notifySender,
          from: notifyFrom,
        }),
      ),
    ),
  ),
  retention: createRetentionHandler(maintenance),
  // English for clients who read English. The queue was created for a split
  // pipeline and retired unused (20260910160000); translations are real work
  // written to it, so it has a consumer - and a heartbeat - again.
  summarise: createTranslateHandler({
    db: db.owner,
    anthropicKey: config.ANTHROPIC_API_KEY,
    model: config.ANTHROPIC_MODEL_SUMMARY,
    log: (event) => logger.info(event),
  }),
};

/**
 * What this process says about itself with every heartbeat.
 *
 * The operations panel used to guess the worker's settings from outside; the
 * worker knows them. Flags only - whether mail is configured, not the address;
 * whether paid work is paused, not a key - plus how long the process was frozen
 * (sleep-detector.ts). A setting that changed shows on the panel within a
 * heartbeat instead of at the next incident.
 */
const startedAt = new Date().toISOString();
const SLEEP_TICK_MS = 60_000;
const sleepDetector = createSleepDetector({ intervalMs: SLEEP_TICK_MS });
const sleepTimer = setInterval(() => sleepDetector.tick(), SLEEP_TICK_MS);

function processReport(): Record<string, unknown> {
  return {
    startedAt,
    paidWorkPaused: config.PAID_WORK_PAUSED,
    smtp: notifySender !== null,
    telegram: operatorChannel !== null,
    deadMansSwitch: config.HEALTHCHECK_PING_URL !== undefined,
    // Whether client mail can be sent at all: the firm's SMTP password is
    // sealed with this key, so without it every send fails at the same step.
    clientMailbox: config.TOKEN_ENCRYPTION_KEY !== undefined,
    sleep: sleepDetector.report(),
  };
}

function consume(
  queue: string,
  visibilityTimeoutS = config.QUEUE_VISIBILITY_TIMEOUT_S,
  batchSize?: number,
): void {
  const handler = handlers[queue];

  handles.push(
    startConsumer(db.owner, {
      queue,
      workerId: `${config.WORKER_ID}:${queue}`,
      visibilityTimeoutS,
      ...(batchSize ? { batchSize } : {}),
      idlePollMs: config.QUEUE_POLL_INTERVAL_MS,
      maxIdlePollMs: config.QUEUE_IDLE_MAX_MS,
      onLog: (event) => logger.info(event),
      handler: handler ?? notImplemented(queue),
      report: processReport,
    }),
  );
}

// Not every queue pgmq holds is one this worker drains. `extract`, `classify`
// and `summarise` were created for a pipeline split across queues; the pipeline
// runs inline inside one crawl pass instead, so nothing has ever written to
// them. Consuming them anyway cost nothing visible and one thing that matters:
// each consumer writes a `worker_heartbeats` row, so the table an external
// monitor reads to detect our death showed eight healthy roles where five exist.
// A liveness signal that reports work nobody does is worse than none.
for (const queue of ['fanout', 'notify', 'retention']) {
  consume(queue);
}
// A crawl pass is several polite requests five seconds apart plus a model call
// per item - minutes, not the two the default allows. Past its visibility
// timeout a message is handed to the next read while the first pass is still
// running, and the document is summarised twice. One at a time, too: the fifth
// message of a batch would otherwise wait out four passes with its clock
// already running.
consume('crawl', 900, 1);
// Sending is the slowest step and the one that must never be handed to a second
// worker mid-flight, so it gets a longer lease.
consume('deliver', 300);
// A translation is one model call: a minute at most, well inside five. While
// paid work is paused the queue is left unread, so a lawyer's request waits
// instead of being answered with a failure nobody meant.
if (!config.PAID_WORK_PAUSED) consume('summarise', 300);
else {
  // Not consumed while paused - so not reported either. The row a previous run
  // left behind would read as a translator that died hours ago, and the
  // watchman would say so (measured 2026-09-21: an ACİL finding for a queue
  // deliberately left unread). A role this process does not serve has no
  // heartbeat; the consumer writes it again the moment the pause is lifted.
  void db.owner
    .execute(sql`delete from worker_heartbeats where worker_id = ${`${config.WORKER_ID}:summarise`}`)
    .catch(() => {});
}

// Reading button presses, which is the half of alerting that has no queue.
// Telegram spins the button until the press is answered, so this holds its own
// long poll instead of waiting for a tick - a button that visibly does nothing
// is the fastest way to teach an operator to mute the channel.
if (operatorChannel) {
  handles.push(
    startTelegramInbox({
      db: db.owner,
      telegram: operatorChannel,
      log: (event) => logger.info(event),
    }),
  );
}

// The watchman's notes. pg_cron writes them from inside the database whether or
// not this process is alive; carrying them is shared with the API, and a note is
// claimed with SKIP LOCKED so neither courier can send the same one twice.
const noteCourier = operatorChannel
  ? startOperatorNoteCourier({
      db: db.owner,
      intervalMs: 30_000,
      send: async (text) => {
        const results = await sendToAll(operatorChannel, text);
        // One reachable phone is a delivered alarm. Marking it failed because a
        // second chat is unreachable would send it again to the first.
        const ok = results.some((r) => r.ok);
        return {
          ok,
          detail: ok
            ? undefined
            : results.map((r) => `${r.chatId}: ${r.error ?? 'bilinmiyor'}`).join('; '),
        };
      },
      log: (event) => logger.info(event),
    })
  : null;

// The only alarm that cannot come from inside. Everything else here is raised by
// code running in this process, so none of it can report this process's death.
if (config.HEALTHCHECK_PING_URL) {
  handles.push(
    startDeadMansSwitch({
      db: db.owner,
      pingUrl: config.HEALTHCHECK_PING_URL,
      workerId: config.WORKER_ID,
      log: (event) => logger.info(event),
    }),
  );
} else {
  logger.warn('no dead man switch: HEALTHCHECK_PING_URL is unset, so nothing watches for our death');
}

logger.info(
  {
    workerId: config.WORKER_ID,
    queues: handles.length,
    operatorAlerts: operatorChannel !== null,
    deadMansSwitch: config.HEALTHCHECK_PING_URL !== undefined,
  },
  'worker started',
);

async function shutdown(signal: string): Promise<void> {
  logger.info({ signal }, 'shutting down');
  noteCourier?.stop();
  clearInterval(sleepTimer);
  for (const handle of handles) handle.stop();
  await Promise.allSettled(handles.map((h) => h.done));
  // Before the database, because closing the browser can take a moment and a
  // renderer left running outlives the process that was supposed to own it.
  await browserPool.close();
  await db.close();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
