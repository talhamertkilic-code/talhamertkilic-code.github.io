import { index, integer, jsonb, pgEnum, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { orgIdColumn, primaryId, timestamps } from './_shared.js';
import { organizations } from './tenancy.js';

export const auditAction = pgEnum('audit_action', [
  'draft.created', 'draft.edited', 'draft.approved', 'draft.discarded',
  'draft.recipients_changed',
  'delivery.queued', 'delivery.sent', 'delivery.failed',
  'recipient.created', 'recipient.updated', 'recipient.deleted', 'recipient.opted_out',
  'mailbox.connected', 'mailbox.disconnected',
  'source.suspended', 'source.resumed',
  'dsr.received', 'dsr.fulfilled',
  'org.dpa_accepted',
  'personal_data.exported', 'personal_data.erased',
  'org.relevance_rule_changed',
  'legal.accepted',
  'auth.registered', 'auth.password_changed', 'auth.session_revoked',
  'auth.password_reset_code_sent',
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

export const legalDocument = pgEnum('legal_document', [
  'kvkk_aydinlatma',
  'kullanim_kosullari',
  'veri_isleme_sozlesmesi',
]);

/**
 * What a person or a firm accepted, and which exact text they accepted.
 *
 * A timestamp on `organizations` said the DPA had been accepted and could not
 * say *which* DPA - so the day the text is revised, every firm's record silently
 * starts claiming they accepted a document they have never seen. The version and
 * the SHA-256 of the text as it was shown are what make this evidence instead of
 * a log.
 *
 * Written only by `app.accept_legal_document`. mr_app may read it and not write
 * it, for the same reason it cannot write `subscriptions` or `suppression_list`:
 * a route that can insert evidence is a route that can be talked into inserting
 * evidence.
 */
export const legalAcceptances = pgTable(
  'legal_acceptances',
  {
    id: primaryId(),
    orgId: orgIdColumn().references(() => organizations.id, { onDelete: 'cascade' }),
    /** RESTRICT: closing an account pseudonymises the user row rather than deleting it,
     * precisely so records like this one survive. */
    userId: uuid('user_id').notNull(),
    document: legalDocument('document').notNull(),
    version: text('version').notNull(),
    documentUrl: text('document_url').notNull(),
    /** The fingerprint of the text shown. A version label can be edited; this cannot. */
    documentSha256: text('document_sha256').notNull(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }).notNull().defaultNow(),
    ...timestamps,
  },
  (t) => [
    index('legal_acceptances_org_idx').on(t.orgId, t.document, t.acceptedAt),
    index('legal_acceptances_user_idx').on(t.userId, t.document),
  ],
);
