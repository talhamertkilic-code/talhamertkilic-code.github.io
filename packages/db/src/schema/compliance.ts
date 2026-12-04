import { index, integer, jsonb, pgEnum, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { orgIdColumn, primaryId, timestamps } from './_shared.js';
import { organizations } from './tenancy.js';

export const auditAction = pgEnum('audit_action', [
  'draft.created', 'draft.edited', 'draft.approved', 'draft.discarded',
  'draft.recipients_changed',
  'delivery.queued', 'delivery.sent', 'delivery.failed',
  'recipient.created', 'recipient.updated', 'recipient.deleted', 'recipient.opted_out',
  'oauth.connected', 'oauth.revoked',
  'source.suspended', 'source.resumed',
  'dsr.received', 'dsr.fulfilled',
  'org.dpa_accepted',
  'personal_data.exported', 'personal_data.erased',
  'org.relevance_rule_changed',
]);

/**
 * Accountability record required by KVKK (design §11). Retained three years.
 *
 * `metadata` must never carry personal data: log a pseudonym (see
 * `pseudonymiseEmail` in @mr/core) rather than an address.
 */
export const auditLog = pgTable(
  'audit_log',
  {
    id: primaryId(),
    orgId: orgIdColumn().references(() => organizations.id, { onDelete: 'cascade' }),
    /** Null for system-initiated actions such as scheduled delivery. */
    actorUserId: uuid('actor_user_id'),
    action: auditAction('action').notNull(),
    /** Table name plus row id of what was acted on. */
    subjectType: text('subject_type').notNull(),
    subjectId: uuid('subject_id'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('audit_log_org_time_idx').on(t.orgId, t.occurredAt),
    index('audit_log_subject_idx').on(t.subjectType, t.subjectId),
  ],
);

export const dsrType = pgEnum('dsr_type', ['access', 'rectification', 'erasure', 'objection']);
export const dsrStatus = pgEnum('dsr_status', ['received', 'in_progress', 'fulfilled', 'rejected']);

/**
 * Data-subject requests. KVKK gives us 30 days; `dueAt` is set on insert so an
 * overdue request is a query, not a memory exercise.
 */
export const dsrRequests = pgTable(
  'dsr_requests',
  {
    id: primaryId(),
    orgId: orgIdColumn().references(() => organizations.id, { onDelete: 'cascade' }),
    type: dsrType('type').notNull(),
    status: dsrStatus('status').notNull().default('received'),
    /** Pseudonymised subject reference; the address itself lives on `recipients`. */
    subjectRef: text('subject_ref').notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    dueAt: timestamp('due_at', { withTimezone: true }).notNull(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    resolutionNote: text('resolution_note'),
    ...timestamps,
  },
  (t) => [index('dsr_requests_org_status_idx').on(t.orgId, t.status, t.dueAt)],
);

/**
 * Retention is data, not code: a scheduled job reads these rows and deletes what
 * has aged out. Seeded in migration 0002 with the periods agreed in design §11.
 */
export const retentionPolicies = pgTable('retention_policies', {
  id: primaryId(),
  /** Logical dataset, e.g. `recipients`, `deliveries`, `raw_snapshots`. */
  dataset: text('dataset').notNull().unique(),
  retentionDays: integer('retention_days').notNull(),
  /** Why this period - the legal basis, in Turkish, for the KVKK file. */
  rationaleTr: text('rationale_tr').notNull(),
  ...timestamps,
});
