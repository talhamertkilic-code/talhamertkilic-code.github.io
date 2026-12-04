import { index, pgEnum, pgTable, text, timestamp, unique } from 'drizzle-orm/pg-core';
import { orgIdColumn, primaryId, timestamps } from './_shared.js';
import { organizations } from './tenancy.js';

export const consentSource = pgEnum('consent_source', [
  'existing_client',   // already a client of the firm; service-relationship basis
  'written',           // signed or emailed opt-in
  'iys',               // consent recorded in İleti Yönetim Sistemi
  'web_form',
]);

/**
 * A law firm's client, as an email destination and nothing more.
 *
 * Data minimisation is a red line (CLAUDE.md #6): the address, segments, topics,
 * a profile built from closed lists, and the consent record. No name, no phone, no
 * national id, no address - and deliberately no column for them, so they cannot be
 * added later without a reviewed migration.
 */
export const recipients = pgTable(
  'recipients',
  {
    id: primaryId(),
    orgId: orgIdColumn().references(() => organizations.id, { onDelete: 'cascade' }),

    email: text('email').notNull(),

    /**
     * `entrepreneur`, `investor`, or both. This is the gate that decides which
     * summaries reach this person (design §7.2) - the product's sharpest rule.
     */
    segments: text('segments').array().notNull(),
    /** Optional narrowing within a segment; empty means every topic. */
    topicInterests: text('topic_interests').array().notNull().default([]),
    /**
     * The client's profile - closed lists only (packages/core profile.ts), checked
     * by constraints. Describes a company's regulatory position; holds nothing
     * that could be a name or a note.
     */
    sectors: text('sectors').array().notNull().default([]),
    licenses: text('licenses').array().notNull().default([]),
    /** `tr` or `en`: which language this client's alerts are written in. */
    language: text('language').notNull().default('tr'),

    /**
     * ETK proof burden sits with the firm; the product produces the evidence.
     * `consentEvidence` is a short free-text note, never a document dump.
     */
    consentSource: consentSource('consent_source').notNull(),
    consentAt: timestamp('consent_at', { withTimezone: true }).notNull().defaultNow(),
    consentEvidence: text('consent_evidence'),

    /** Opt-out is honoured immediately and permanently. */
    optedOutAt: timestamp('opted_out_at', { withTimezone: true }),
    /** Token behind the one-click unsubscribe link; rotated on opt-in. */
    unsubscribeToken: text('unsubscribe_token').notNull(),

    /** Soft delete so delivery history stays auditable for the ETK retention period. */
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    unique('recipients_org_email_unique').on(t.orgId, t.email),
    unique('recipients_unsubscribe_token_unique').on(t.unsubscribeToken),
    index('recipients_org_active_idx').on(t.orgId, t.deletedAt),
  ],
);

/**
 * Addresses that must never be written to again: hard bounces, complaints and
 * opt-outs. Checked before every send, ahead of any targeting logic.
 */
export const suppressionList = pgTable(
  'suppression_list',
  {
    id: primaryId(),
    orgId: orgIdColumn().references(() => organizations.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    reason: text('reason').notNull(),
    suppressedAt: timestamp('suppressed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique('suppression_list_org_email_unique').on(t.orgId, t.email)],
);
