import { sql } from 'drizzle-orm';
import type { Database } from './client.js';
import { requestSourceCrawl } from './operations.js';

/**
 * The hands of the operations brain.
 *
 * A short, fixed list of things the running system may be told to do, each
 * carried out in its own transaction and each written to `ops_interventions`
 * whatever happens - done, refused, or failed. The list mirrors the CHECK on
 * that table (20260921130000): adding an action is a migration, not a new line
 * of SQL somebody typed into a console at two in the morning.
 *
 * Every action needs a reason, and the reason is the instruction it was given
 * on. When Claude acts, it acts because the operator said so, and the log says
 * which words - "claude, on: kapat şu test alarmını" - so an intervention by an
 * assistant is exactly as accountable as one by a person.
 *
 * All of them are reversible, or harmless to repeat: closing an alert that comes
 * back is reopened by the watchman, a paused source is resumed with the opposite
 * action, a crawl or a sweep enqueued twice is refused by the queue's own
 * de-duplication or by the staleness guard. Nothing here deletes, and nothing
 * here touches a firm's or a client's rows.
 *
 * Runs on the owner connection: these are operator tables, closed to the API.
 */

export const OPS_ACTIONS = [
  'alert-resolve',
  'source-crawl',
  'source-pause',
  'source-resume',
  'breaker-reset',
  'dead-letter-retry',
  'deliveries-sweep',
  'watchdog-run',
] as const;
export type OpsAction = (typeof OPS_ACTIONS)[number];

export const OPS_ACTORS = ['operator', 'claude', 'telegram'] as const;
export type OpsActor = (typeof OPS_ACTORS)[number];

export interface InterventionRequest {
  action: OpsAction;
  /** A source key, a domain, an alert key, `queue:msgId` - or `-` for none. */
  target: string;
  /** The instruction this is carried out on, in the words it was given. */
  reason: string;
  actor: OpsActor;
}

export interface InterventionResult {
  outcome: 'done' | 'refused' | 'failed';
  /** One sentence, in Turkish, for the person who asked. */
  messageTr: string;
  detail: Record<string, unknown>;
}

/** What each action does and what it needs, for `ops:act list` and the panel. */
export const OPS_ACTION_HELP_TR: Record<OpsAction, { target: string; doesTr: string }> = {
  'alert-resolve': {
    target: '<alarm anahtarı>',
    doesTr: 'Açık bir alarmı kapatır; sebep kapanış notu olur. Sorun sürüyorsa nöbetçi yeniden açar.',
  },
  'source-crawl': {
    target: '<kaynak>',
    doesTr: 'Kaynağı pencere beklemeden bir kez taratır. Para anahtarı kapalıysa işçi yine reddeder.',
  },
  'source-pause': {
    target: '<kaynak>',
    doesTr: 'Kaynağı askıya alır (kill switch): tarayıcı o kuruma hiç istek atmaz.',
  },
  'source-resume': {
    target: '<kaynak>',
    doesTr: 'Askıya alınmış kaynağı yeniden açar. Adaptörü olmayan (paused) kaynağı açmaz.',
  },
  'breaker-reset': {
    target: '<alan adı>',
    doesTr:
      'Açık devre kesiciyi kapatır. Kurumun o günkü "yavaşla" çarpanına dokunmaz: nezaket sözleşmesi onu gün sonuna kadar korur.',
  },
  'dead-letter-retry': {
    target: '<kuyruk>:<mesaj no>',
    doesTr: 'Beş denemede ölen bir işi aynı yükle yeniden kuyruğa alır. Kalıcı hatayla düşenleri almaz: önce sebep düzelmeli.',
  },
  'deliveries-sweep': {
    target: '-',
    doesTr: 'Kuyruğa yazılamadan kalmış onaylı gönderimleri şimdi kuyruğa alır (on dakikalık süpürmenin elle hâli).',
  },
  'watchdog-run': {
    target: '-',
    doesTr: 'Nöbetçiyi şimdi çalıştırır; bulgular panoya ve Telegram’a düşer.',
  },
};

/** The queues a dead letter may be taken back into. The rest have no handler. */
const RETRYABLE_QUEUES = ['crawl', 'deliver', 'fanout', 'notify', 'retention', 'summarise'] as const;

/** Mirrors MAX_DELIVERIES in the worker: a message read this often died of exhaustion. */
const EXHAUSTED_AFTER = 5;

export function isOpsAction(value: string): value is OpsAction {
  return (OPS_ACTIONS as readonly string[]).includes(value);
}

export function isOpsActor(value: string): value is OpsActor {
  return (OPS_ACTORS as readonly string[]).includes(value);
}

/** One step: what to say and record. Throwing means "failed". */
type Step = (tx: Database, target: string, reason: string) => Promise<Omit<InterventionResult, 'detail'> & { detail?: Record<string, unknown> }>;

const done = (messageTr: string, detail: Record<string, unknown> = {}) =>
  ({ outcome: 'done', messageTr, detail }) as const;
const refused = (messageTr: string, detail: Record<string, unknown> = {}) =>
  ({ outcome: 'refused', messageTr, detail }) as const;

const STEPS: Record<OpsAction, Step> = {
  'alert-resolve': async (tx, key, reason) => {
    const rows = await tx.execute<{ id: string; message_tr: string }>(sql`
      update operator_alerts
         set status = 'resolved', resolved_at = now(),
             resolution_note_tr = ${`Elle kapatıldı: ${reason}`.slice(0, 500)}
       where dedupe_key = ${key} and status <> 'resolved'
      returning id::text, message_tr
    `);
    const row = rows[0];
    return row
      ? done(`Alarm kapatıldı: ${key}.`, { alertId: row.id })
      : refused(`Açık bir "${key}" alarmı yok; kapatılacak bir şey bulunmadı.`);
  },

  'source-crawl': async (tx, key) => {
    const result = await requestSourceCrawl(tx, key);
    if (result.ok) return done(`${result.nameTr} için tarama kuyruğa alındı.`);
    if (result.reason === 'unknown') {
      return refused(`"${key}" diye bir kaynak yok.`, { suggestions: result.suggestions });
    }
    return refused(`${result.nameTr} ${result.status} durumda; taranmaz.`, { status: result.status });
  },

  'source-pause': async (tx, key, reason) => {
    // A suspension has to say why (sources_suspension_has_reason): the next
    // person to find a source switched off should not have to guess.
    const rows = await tx.execute<{ name_tr: string }>(sql`
      update sources set status = 'suspended', suspended_reason = ${reason.slice(0, 500)}, updated_at = now()
       where key = ${key} and status = 'active'
      returning name_tr
    `);
    const row = rows[0];
    return row
      ? done(`${row.name_tr} askıya alındı; o kuruma istek atılmayacak.`)
      : refused(`"${key}" açık (active) bir kaynak değil; askıya alınacak bir şey yok.`);
  },

  'source-resume': async (tx, key) => {
    // Only what was suspended. A `paused` source has no adapter in this build -
    // un-pausing one is the last line of the commit that writes the adapter.
    const rows = await tx.execute<{ name_tr: string }>(sql`
      update sources set status = 'active', suspended_reason = null, updated_at = now()
       where key = ${key} and status = 'suspended'
      returning name_tr
    `);
    const row = rows[0];
    return row
      ? done(`${row.name_tr} yeniden açıldı; bir sonraki pencerede taranır.`)
      : refused(`"${key}" askıya alınmış (suspended) bir kaynak değil; açılacak bir şey yok.`);
  },

  'breaker-reset': async (tx, domain) => {
    // The breaker only. delay_multiplier is the institution's own "slow down"
    // (a 429 or 503 it sent today) and it stays until midnight, whatever we
    // think of the site now: that is the courtesy contract, not a fault.
    const rows = await tx.execute<{ domain: string; failures: number }>(sql`
      update domain_leases
         set circuit_open_until = null, consecutive_failures = 0,
             circuit_probe_at = null, circuit_probes = 0, updated_at = now()
       where domain = ${domain} and circuit_open_until is not null
      returning domain, consecutive_failures as failures
    `);
    return rows[0]
      ? done(`${domain} için devre kesici kapatıldı; istekler bir sonraki pencerede yeniden başlar.`)
      : refused(`${domain} için açık bir devre kesici yok.`);
  },

  'dead-letter-retry': async (tx, target) => {
    const match = /^([a-z]+):(\d+)$/.exec(target);
    const queue = match?.[1];
    const msgId = match?.[2];
    if (!queue || !msgId || !(RETRYABLE_QUEUES as readonly string[]).includes(queue)) {
      return refused(`Hedef "<kuyruk>:<mesaj no>" biçiminde olmalı; kuyruk ${RETRYABLE_QUEUES.join(', ')} olabilir.`);
    }
    // The queue name has been checked against a fixed list above, so it can be
    // spliced into the archive table's name; nothing else is.
    const rows = await tx.execute<{ message: Record<string, unknown>; read_ct: number }>(sql`
      select message, read_ct from ${sql.raw(`pgmq.a_${queue}`)} where msg_id = ${Number(msgId)}::bigint
    `);
    const row = rows[0];
    if (!row) return refused(`${queue} arşivinde ${msgId} numaralı mesaj yok.`);
    if (Number(row.read_ct) < EXHAUSTED_AFTER) {
      return refused(
        `${queue}:${msgId} ${row.read_ct} kez okunmuş; bu bir yorulma değil, ya başarıyla bitmiş ya da kalıcı bir hatayla düşmüş bir iş. Kalıcı hatada önce sebep düzeltilmeli.`,
        { readCount: Number(row.read_ct) },
      );
    }
    // app.enqueue checks the payload again: ids only (red line #9).
    const queued = await tx.execute<{ id: string }>(sql`
      select app.enqueue(${queue}, ${JSON.stringify(row.message)}::jsonb)::text as id
    `);
    return done(`${queue}:${msgId} yeniden kuyruğa alındı (yeni mesaj ${queued[0]?.id ?? '?'}).`, {
      newMsgId: queued[0]?.id ?? null,
    });
  },

  'deliveries-sweep': async (tx) => {
    // The same statement the ten-minute cron runs (requeue-unsent-deliveries).
    const rows = await tx.execute<{ n: number }>(sql`
      select count(*)::int as n from (
        select app.enqueue_once('deliver', jsonb_build_object('orgId', org_id::text, 'deliveryId', id::text))
          from app.unsent_deliveries()
      ) queued
    `);
    const n = Number(rows[0]?.n ?? 0);
    return n > 0
      ? done(`${n} gönderim kuyruğa alındı.`, { queued: n })
      : done('Kuyruğa yazılamadan kalmış gönderim yok.', { queued: 0 });
  },

  'watchdog-run': async (tx) => {
    const rows = await tx.execute<{ summary: string | null }>(sql`select app.watchdog_run() as summary`);
    return done(`Nöbetçi çalıştı: ${rows[0]?.summary ?? 'bulgu yok'}.`);
  },
};

/**
 * Carry out one intervention and write it down.
 *
 * The action and its record share a transaction: an action that happened is
 * never missing from the log. A failure rolls the action back, and is then
 * recorded on its own - an attempt that failed is exactly what the next person
 * looking at the incident needs to know.
 */
export async function intervene(db: Database, request: InterventionRequest): Promise<InterventionResult> {
  const reason = request.reason.trim();
  if (reason.length < 5) {
    return { outcome: 'refused', messageTr: 'Her müdahalenin bir sebebi olmalı (en az 5 karakter).', detail: {} };
  }
  const target = request.target.trim() || '-';

  try {
    return await db.transaction(async (tx) => {
      const step = await STEPS[request.action](tx as unknown as Database, target, reason);
      const result: InterventionResult = { ...step, detail: step.detail ?? {} };
      await record(tx as unknown as Database, request.actor, request.action, target, reason, result);
      return result;
    });
  } catch (error) {
    const result: InterventionResult = {
      outcome: 'failed',
      messageTr: `Müdahale başarısız: ${errorName(error)}.`,
      detail: { error: errorName(error) },
    };
    await record(db, request.actor, request.action, target, reason, result);
    return result;
  }
}

async function record(
  db: Database,
  actor: OpsActor,
  action: OpsAction,
  target: string,
  reason: string,
  result: InterventionResult,
): Promise<void> {
  await db.execute(sql`
    insert into ops_interventions (actor, action, target, reason, outcome, detail)
    values (${actor}, ${action}, ${target.slice(0, 200)}, ${reason.slice(0, 500)}, ${result.outcome},
            ${JSON.stringify({ ...result.detail, messageTr: result.messageTr })}::jsonb)
  `);
}

/** A failure's kind, not its text: a driver's message may quote a value. */
function errorName(error: unknown): string {
  if (error && typeof error === 'object') {
    const code = (error as { code?: unknown }).code ?? (error as { cause?: { code?: unknown } }).cause?.code;
    if (typeof code === 'string' && /^[0-9A-Z_]{4,32}$/.test(code)) return `db ${code}`;
  }
  return error instanceof Error ? error.name : 'hata';
}

export interface InterventionRow {
  happenedAt: string;
  actor: OpsActor;
  action: OpsAction;
  target: string;
  reason: string;
  outcome: InterventionResult['outcome'];
  messageTr: string;
}

/** The most recent interventions, newest first: the brain's memory, for the panel. */
export async function recentInterventions(db: Database, limit = 30): Promise<InterventionRow[]> {
  const rows = await db.execute<{
    happened_at: string;
    actor: OpsActor;
    action: OpsAction;
    target: string;
    reason: string;
    outcome: InterventionResult['outcome'];
    message_tr: string | null;
  }>(sql`
    select happened_at, actor, action, target, reason, outcome, detail ->> 'messageTr' as message_tr
      from ops_interventions
     order by happened_at desc
     limit ${limit}
  `);
  return rows.map((r) => ({
    happenedAt: new Date(r.happened_at).toISOString(),
    actor: r.actor,
    action: r.action,
    target: r.target,
    reason: r.reason,
    outcome: r.outcome,
    messageTr: r.message_tr ?? '',
  }));
}
