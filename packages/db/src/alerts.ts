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
