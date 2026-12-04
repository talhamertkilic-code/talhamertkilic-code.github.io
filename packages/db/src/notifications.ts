import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Database } from './client.js';
import { withTenant } from './client.js';

/**
 * Telling a lawyer there is something waiting.
 *
 * Read on the owner connection, because the question crosses tenants by nature -
 * "who, anywhere, is due a message right now" - and the answer is used to send
 * each firm only its own numbers. The per-firm reads that follow go through
 * `withTenant` like everything else.
 */

export type NotificationCadence = 'immediate' | 'daily' | 'off';

export interface DueNotification {
  userId: string;
  orgId: string;
  email: string;
  cadence: NotificationCadence;
  pendingCount: number;
  criticalCount: number;
}

export async function dueNotifications(db: Database): Promise<DueNotification[]> {
  const rows = await db.execute<{
    user_id: string;
    org_id: string;
    email: string;
    cadence: NotificationCadence;
    pending_count: number;
    critical_count: number;
  }>(sql`select * from app.due_notifications()`);

  return [...rows].map((r) => ({
    userId: r.user_id,
    orgId: r.org_id,
    email: r.email,
    cadence: r.cadence,
    pendingCount: Number(r.pending_count),
    criticalCount: Number(r.critical_count),
  }));
}

export interface NotificationLine {
  title: string;
  sourceNameTr: string;
  isCritical: boolean;
  recipientCount: number;
}

/**
 * What to list in the message.
 *
 * Counts and public legislation titles, and nothing else. `recipientCount` is
 * deliberately a number: a lawyer's mailbox sits outside our tenant isolation,
 * is usually synced to a phone and is sometimes read by an assistant, so the
 * names belong behind authentication rather than in an email.
 */
export async function notificationLines(
  db: Database,
  orgId: string,
  limit = 5,
): Promise<NotificationLine[]> {
  return withTenant(db, orgId, async (tx) => {
    const rows = await tx.execute<Record<string, unknown>>(sql`
      select
        doc.title,
        src.name_tr as source_name_tr,
        (t.urgency = 'critical') as is_critical,
        (
          select count(*)::int from draft_recipients dr
          where dr.draft_id = d.id and dr.selection <> 'removed_by_lawyer'
        ) as recipient_count
      from drafts d
      join documents doc on doc.id = d.document_id
      join sources src   on src.id = doc.source_id
      left join document_tags t on t.document_id = doc.id
      where d.org_id = ${orgId}::uuid
        and d.status in ('pending_review', 'edited')
        -- The thirty days a new firm was given are shown, not announced; the
        -- counts in app.due_notifications leave them out too.
        and d.origin = 'live'
        -- Demoted by the firm's own rules: in the inbox, not in the email.
        and d.priority = 'normal'
      -- Critical first, then newest: the order a lawyer would sort them in.
      order by (t.urgency = 'critical') desc nulls last, d.created_at desc
      limit ${limit}
    `);

    return [...rows].map((r) => ({
      title: String(r.title),
      sourceNameTr: String(r.source_name_tr),
      isCritical: r.is_critical === true,
      recipientCount: Number(r.recipient_count ?? 0),
    }));
  });
}

/**
 * A fingerprint of what a message would say.
 *
 * The point is silence. A daily cadence that fires whether or not anything
 * changed teaches the reader that the message means nothing, and then the day it
 * does mean something they have already stopped opening it.
 */
export function digestFingerprint(lines: readonly NotificationLine[], pendingCount: number): string {
  const canonical = [
    String(pendingCount),
    ...lines.map((l) => `${l.isCritical ? '!' : ''}${l.title}`),
  ].join('\n');
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

/**
 * Record that a message went out.
 *
 * Written whether or not the send succeeded, on purpose. A provider outage that
 * left `last_notified_at` untouched would have every subsequent run try the same
 * message again - and when the provider came back, deliver an hour of them at
 * once. Failure is reported through the alerting channel instead, which is the
 * thing built for it.
 */
export async function markNotified(
  db: Database,
  orgId: string,
  userId: string,
  fingerprint: string,
): Promise<void> {
  await withTenant(db, orgId, async (tx) => {
    await tx.execute(sql`
      update notification_preferences
         set last_notified_at = now(), last_digest_hash = ${fingerprint}
       where user_id = ${userId}::uuid and org_id = ${orgId}::uuid
    `);
  });
}

/** Has this person already been told exactly this? */
export async function alreadySent(
  db: Database,
  orgId: string,
  userId: string,
  fingerprint: string,
): Promise<boolean> {
  const rows = await db.execute<{ same: boolean }>(sql`
    select (last_digest_hash = ${fingerprint}) as same
    from notification_preferences
    where user_id = ${userId}::uuid and org_id = ${orgId}::uuid
  `);
  return rows[0]?.same === true;
}

export interface NotificationPreference {
  cadence: NotificationCadence;
  dailyHourLocal: number;
  criticalImmediately: boolean;
  lastNotifiedAt: Date | null;
  /**
   * Where to write, or null.
   *
   * The only address this product holds about a member, and it is theirs to
   * give: identity is a username and a password hash (red line #6), so there is
   * nothing to fall back on. Null means the panel is the only place the firm is
   * told there is something waiting - which `app.due_notifications` enforces by
   * returning nobody it has no way to reach.
   */
  notifyEmail: string | null;
}

export async function getNotificationPreference(
  db: Database,
  orgId: string,
  userId: string,
): Promise<NotificationPreference | null> {
  return withTenant(db, orgId, async (tx) => {
    const rows = await tx.execute<{
      cadence: NotificationCadence;
      daily_hour_local: number;
      critical_immediately: boolean;
      last_notified_at: string | null;
      notify_email: string | null;
    }>(sql`
      select cadence, daily_hour_local, critical_immediately, last_notified_at, notify_email
      from notification_preferences
      where user_id = ${userId}::uuid and org_id = ${orgId}::uuid
    `);

    const row = rows[0];
    return row
      ? {
          cadence: row.cadence,
          dailyHourLocal: row.daily_hour_local,
          criticalImmediately: row.critical_immediately,
          lastNotifiedAt: row.last_notified_at ? new Date(row.last_notified_at) : null,
          notifyEmail: row.notify_email,
        }
      : null;
  });
}

export async function setNotificationPreference(
  db: Database,
  orgId: string,
  userId: string,
  input: {
    cadence?: NotificationCadence;
    dailyHourLocal?: number;
    criticalImmediately?: boolean;
    /**
     * The address, or an empty string to remove it.
     *
     * Empty rather than null, because `undefined` already means "leave it
     * alone" here and a member taking their address back off the record is a
     * different instruction from not mentioning it.
     */
    notifyEmail?: string;
  },
): Promise<NotificationPreference | null> {
  const notifyEmail = input.notifyEmail === undefined ? undefined : input.notifyEmail.trim();
  return withTenant(db, orgId, async (tx) => {
    await tx.execute(sql`
      insert into notification_preferences (user_id, org_id)
      values (${userId}::uuid, ${orgId}::uuid)
      on conflict (user_id) do nothing
    `);

    await tx.execute(sql`
      update notification_preferences set
        cadence = coalesce(${input.cadence ?? null}::notification_cadence, cadence),
        daily_hour_local = coalesce(${input.dailyHourLocal ?? null}, daily_hour_local),
        critical_immediately = coalesce(${input.criticalImmediately ?? null}, critical_immediately),
        -- Undefined leaves it, '' removes it, anything else replaces it. This
        -- column was accepted by the signature and silently never written until
        -- 2026-10-05: the API answered 200 and the address stayed empty, which
        -- the live tests could not see because they set it with raw SQL.
        notify_email = case
          when ${notifyEmail ?? null}::text is null then notify_email
          when ${notifyEmail ?? null}::text = '' then null
          else ${notifyEmail ?? null}::text
        end
      where user_id = ${userId}::uuid and org_id = ${orgId}::uuid
    `);

    const rows = await tx.execute<{
      cadence: NotificationCadence;
      daily_hour_local: number;
      critical_immediately: boolean;
      last_notified_at: string | null;
      notify_email: string | null;
    }>(sql`
      select cadence, daily_hour_local, critical_immediately, last_notified_at, notify_email
      from notification_preferences
      where user_id = ${userId}::uuid and org_id = ${orgId}::uuid
    `);

    const row = rows[0];
    return row
      ? {
          cadence: row.cadence,
          dailyHourLocal: row.daily_hour_local,
          criticalImmediately: row.critical_immediately,
          lastNotifiedAt: row.last_notified_at ? new Date(row.last_notified_at) : null,
          notifyEmail: row.notify_email,
        }
      : null;
  });
}

