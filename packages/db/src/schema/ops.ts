import { index, integer, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { primaryId, timestamps } from './_shared.js';
import { sources } from './sources.js';

export const alertSeverity = pgEnum('alert_severity', ['p1', 'p2', 'p3']);
export const alertStatus = pgEnum('alert_status', ['open', 'acknowledged', 'resolved']);

/**
 * Alerts to the operator, not to a customer.
 *
 * The point of this table is the deduplication: a broken parser fails on every
 * pass, and fifty notifications for one problem is how an alert channel gets
 * muted - after which nothing works and nobody knows. Repeats bump
 * `occurrenceCount` on the open alert instead of creating new ones.
 */
export const operatorAlerts = pgTable(
  'operator_alerts',
  {
    id: primaryId(),
    /** e.g. `resmi-gazete:forbidden`. Stable across repeats of one problem. */
    dedupeKey: text('dedupe_key').notNull(),
    severity: alertSeverity('severity').notNull(),
    status: alertStatus('status').notNull().default('open'),

    sourceId: uuid('source_id').references(() => sources.id, { onDelete: 'set null' }),
    messageTr: text('message_tr').notNull(),

    /**
     * Minutes until the firm expects this source's output when the alert fired.
     * 0 means the publication window was already open - the client could be
     * looking right now. This is what makes "fix it before they notice"
     * actionable rather than a hope.
     */
    runwayMinutes: integer('runway_minutes'),

    firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    occurrenceCount: integer('occurrence_count').notNull().default(1),

    /** Channels this alert actually went out on, so a silent failure is visible. */
    channelsNotified: text('channels_notified').array().notNull().default([]),

    /**
     * When it last went out, and how often. The repeat interval widens with the
     * count - a p1 knocks every five minutes for the first half hour, then every
     * ten, then every thirty - so this is state the send decision reads, not
     * bookkeeping.
     */
    lastNotifiedAt: timestamp('last_notified_at', { withTimezone: true }),
    notificationCount: integer('notification_count').notNull().default(0),

    acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
    acknowledgedBy: text('acknowledged_by'),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    resolutionNoteTr: text('resolution_note_tr'),

    /**
     * When the closure was announced. Resolved and unannounced means somebody is
     * still owed an ending: an operator who got twelve messages and then nothing
     * cannot tell "fixed" from "the alerting died too".
     */
    resolutionAnnouncedAt: timestamp('resolution_announced_at', { withTimezone: true }),

    ...timestamps,
  },
  (t) => [
    // Only one open alert per problem. Resolved ones stay as history, which is
    // why this is a partial index rather than a plain unique constraint.
    uniqueIndex('operator_alerts_open_dedupe_unique')
      .on(t.dedupeKey)
      .where(sql`status <> 'resolved'`),
    index('operator_alerts_triage_idx').on(t.status, t.severity, t.lastSeenAt),
    // What the sender reads on every tick: open alerts, least recently told
    // first. Partial, because a resolved alert is never a candidate and the
    // table keeps them for a year.
    index('operator_alerts_pending_notification_idx')
      .on(t.severity, t.lastNotifiedAt)
      .where(sql`resolved_at IS NULL`),
    index('operator_alerts_unannounced_resolution_idx')
      .on(t.resolvedAt)
      .where(sql`resolved_at IS NOT NULL AND resolution_announced_at IS NULL`),
  ],
);

/**
 * Worker liveness.
 *
 * An alerting system that lives inside the thing it monitors cannot report its
 * own death. So each worker writes here every cycle, and an *external* monitor
 * watches this table through a health endpoint: if the whole system stops, the
 * silence is what triggers the page.
 */
export const workerHeartbeats = pgTable(
  'worker_heartbeats',
  {
    workerId: text('worker_id').primaryKey(),
    /** crawl | summarise | deliver | notify | retention */
    role: text('role').notNull(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    /** Jobs completed since start; a flat counter means a stalled consumer. */
    jobsProcessed: integer('jobs_processed').notNull().default(0),
    version: text('version'),
    ...timestamps,
  },
  (t) => [index('worker_heartbeats_seen_idx').on(t.lastSeenAt)],
);
