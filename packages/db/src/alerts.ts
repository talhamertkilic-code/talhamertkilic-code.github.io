import { sql } from 'drizzle-orm';
import type { Database } from './client.js';
import type { AlertSeverity } from './crawl.js';

/**
 * Operator alerts, as the sender sees them.
 *
 * `app.raise_alert` has been writing these rows since the day it was added and
 * nothing ever read them: the alert channel existed in `packages/alerts`, fully
 * tested, and was imported by nobody. The thing whose job is to say everything
 * else broke was itself unconnected, and it failed the quietest way possible - by
 * looking healthy while telling nobody anything.
 *
 * Global, not tenant-scoped. An alert is about the system rather than about a
 * firm, and it runs on the worker's owner connection.
 */

export interface PendingAlert {
  id: string;
  dedupeKey: string;
  severity: AlertSeverity;
  messageTr: string;
  runwayMinutes: number | null;
  occurrenceCount: number;
  firstSeenAt: Date;
  acknowledged: boolean;
  resolved: boolean;
  lastNotifiedAt: Date | null;
  notificationCount: number;
}

/**
 * Every alert that is still open.
 *
 * Whether each one is actually due is decided by `decideSend` in
 * `packages/alerts` - a pure function with the repeat schedule in it - rather
 * than by a WHERE clause here. Two reasons: the schedule widens over time and
 * expressing that in SQL would duplicate a rule that is already written and
 * tested, and a pure decision can be exercised without a database.
 *
 * The cap keeps one bad night from turning a tick into a flood; the ordering
 * means the most urgent goes first if the cap ever bites.
 */
export async function openAlerts(db: Database, limit = 50): Promise<PendingAlert[]> {
  const rows = await db.execute<{
    id: string;
    dedupe_key: string;
    severity: AlertSeverity;
    message_tr: string;
    runway_minutes: number | null;
    occurrence_count: number;
    first_seen_at: string | Date;
    acknowledged_at: string | Date | null;
    resolved_at: string | Date | null;
    last_notified_at: string | Date | null;
    notification_count: number;
  }>(sql`
    select id, dedupe_key, severity::text as severity, message_tr, runway_minutes,
           occurrence_count, first_seen_at, acknowledged_at, resolved_at,
           last_notified_at, notification_count
    from operator_alerts
    where resolved_at is null
    order by
      case severity::text when 'p1' then 1 when 'p2' then 2 else 3 end,
      last_notified_at nulls first
    limit ${limit}
  `);

  return rows.map((r) => ({
    id: r.id,
    dedupeKey: r.dedupe_key,
    severity: r.severity,
    messageTr: r.message_tr,
    runwayMinutes: r.runway_minutes,
    occurrenceCount: Number(r.occurrence_count),
    firstSeenAt: asDate(r.first_seen_at),
    acknowledged: r.acknowledged_at !== null,
    resolved: r.resolved_at !== null,
    lastNotifiedAt: r.last_notified_at === null ? null : asDate(r.last_notified_at),
    notificationCount: Number(r.notification_count),
  }));
}

/**
 * Record that an alert went out, and to where.
 *
 * One statement, so a crash between sending and recording cannot repeat an alert
 * forever. `channels` is what actually succeeded, not what was attempted: a chat
 * that has quietly stopped accepting messages should be visible rather than
 * assumed.
 */
export async function recordAlertNotified(
  db: Database,
  alertId: string,
  channels: readonly string[],
): Promise<void> {
  await db.execute(sql`
    select app.record_alert_notified(${alertId}::uuid, ${sql.param([...channels])}::text[])
  `);
}

/** The driver hands timestamptz back as a string through this path. */
function asDate(value: string | Date): Date {
  return value instanceof Date ? value : new Date(value);
}

/**
 * Take an alert, on behalf of the operator who pressed the button.
 *
 * Returns null when the id names nothing - a stale button from an alert that
 * retention has already expired, which is worth telling the presser rather than
 * swallowing.
 *
 * `didAcknowledge` is false when somebody got there first, or when the problem
 * had already resolved itself. Both cases are worth distinguishing to the person
 * pressing, and only the first press should announce anything to the others.
 */
export async function acknowledgeAlert(
  db: Database,
  alertId: string,
  by: string,
): Promise<{ didAcknowledge: boolean; messageTr: string } | null> {
  const rows = await db.execute<{ did_acknowledge: boolean; alert_message_tr: string }>(sql`
    select did_acknowledge, alert_message_tr
    from app.acknowledge_alert(${alertId}::uuid, ${by})
  `);

  const row = rows[0];
  if (!row) return null;
  return { didAcknowledge: row.did_acknowledge, messageTr: row.alert_message_tr };
}

/** A closure that still owes somebody an ending. */
export interface ResolvedAlertNotice {
  id: string;
  messageTr: string;
  closedBy: string;
  durationMinutes: number;
}

/**
 * Claim the resolved alerts nobody has been told about yet.
 *
 * Claiming and reading are one statement: the rows are marked announced before
 * the messages go out. That loses a closing notice if the worker dies in
 * between, which is the right way for this to fail - the alternative repeats the
 * good news every two minutes until someone mutes the channel, and it is the
 * alert itself, not its ending, that must never be lost.
 *
 * Only alerts that were actually sent are returned. The silence check resolves
 * an alert for every healthy source on every pass, and most of those were never
 * pushed to anybody.
 */
export async function claimResolvedAlerts(
  db: Database,
  limit = 20,
): Promise<ResolvedAlertNotice[]> {
  const rows = await db.execute<{
    alert_id: string;
    alert_message_tr: string;
    closed_by: string;
    duration_minutes: number;
  }>(sql`
    select alert_id, alert_message_tr, closed_by, duration_minutes
    from app.claim_resolved_alerts(${limit})
  `);

  return rows.map((r) => ({
    id: r.alert_id,
    messageTr: r.alert_message_tr,
    closedBy: r.closed_by,
    durationMinutes: Number(r.duration_minutes),
  }));
}

/**
 * Every open p3, for the daily digest.
 *
 * A separate query rather than filtering `openAlerts`, because that one is
 * capped and ordered so p1 comes first: on a bad night the cap would drop
 * exactly the alerts this digest exists to carry. Nothing else reads p3s, so
 * anything lost here is lost for good.
 */
export async function openP3Alerts(db: Database, limit = 100): Promise<PendingAlert[]> {
  const rows = await db.execute<{
    id: string;
    dedupe_key: string;
    message_tr: string;
    runway_minutes: number | null;
    occurrence_count: number;
    first_seen_at: string | Date;
    acknowledged_at: string | Date | null;
    last_notified_at: string | Date | null;
    notification_count: number;
  }>(sql`
    select id, dedupe_key, message_tr, runway_minutes, occurrence_count,
           first_seen_at, acknowledged_at, last_notified_at, notification_count
    from operator_alerts
    where resolved_at is null and severity = 'p3'
    order by occurrence_count desc, first_seen_at
    limit ${limit}
  `);

  return rows.map((r) => ({
    id: r.id,
    dedupeKey: r.dedupe_key,
    severity: 'p3',
    messageTr: r.message_tr,
    runwayMinutes: r.runway_minutes,
    occurrenceCount: Number(r.occurrence_count),
    firstSeenAt: asDate(r.first_seen_at),
    acknowledged: r.acknowledged_at !== null,
    resolved: false,
    lastNotifiedAt: r.last_notified_at === null ? null : asDate(r.last_notified_at),
    notificationCount: Number(r.notification_count),
  }));
}

/**
 * When this worker's consumers last proved they were running.
 *
 * The dead man's switch reads it, and reading it is half the check: the query
 * itself is the round trip that proves the database is reachable. A switch that
 * only proved the process was alive would keep reassuring an external monitor
 * while the worker sat unable to read a single job - the most likely real
 * failure, and the one it would be worst to be quiet about.
 */
export async function freshestHeartbeatAt(db: Database, workerId: string): Promise<Date | null> {
  const rows = await db.execute<{ last_seen_at: string | Date | null }>(sql`
    select max(last_seen_at) as last_seen_at
    from worker_heartbeats
    where worker_id = ${workerId} or worker_id like ${`${workerId}:%`}
  `);

  const value = rows[0]?.last_seen_at;
  return value === null || value === undefined ? null : asDate(value);
}
