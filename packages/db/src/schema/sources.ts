import { boolean, index, integer, jsonb, pgEnum, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { orgIdColumn, primaryId, timestamps } from './_shared.js';
import { organizations } from './tenancy.js';

export const sourceChannel = pgEnum('source_channel', ['imap', 'structured', 'browser']);
export const sourceStatus = pgEnum('source_status', ['active', 'paused', 'suspended']);

/**
 * The catalogue of institutions we monitor - global, not per tenant.
 *
 * Sources are data, not code: adding the 24th institution means inserting a row
 * and writing one adapter, never touching the pipeline.
 */
export const sources = pgTable(
  'sources',
  {
    id: primaryId(),
    /** Stable slug, e.g. `resmi-gazete`; the adapter is looked up by this. */
    key: text('key').notNull().unique(),
    nameTr: text('name_tr').notNull(),
    /** Registrable domain. Also the politeness bucket key - one bucket per domain. */
    domain: text('domain').notNull(),
    channel: sourceChannel('channel').notNull(),
    /** Who this institution's output usually concerns; the classifier may narrow it. */
    defaultAudience: text('default_audience').notNull(),
    topics: text('topics').array().notNull(),

    /**
     * Seed publication windows, refined from observed publication times
     * (design §5.3). Shape: PublicationWindow[] from @mr/core.
     */
    scheduleSeed: jsonb('schedule_seed').$type<unknown[]>().notNull(),
    learnedWindow: jsonb('learned_window').$type<unknown[]>(),

    /** Hard ceiling on requests per day. The politeness layer refuses beyond it. */
    dailyRequestBudget: integer('daily_request_budget').notNull().default(50),

    /** How often to poll while the publication window is open. */
    pollIntervalInWindowS: integer('poll_interval_in_window_s').notNull().default(900),
    /**
     * How often to poll outside it.
     *
     * Not round-the-clock crawling: this is the probe that keeps `learned_window`
     * honest. A window is a guess, and institutions publish outside it - repeat
     * issues, a late-evening communique, drift after a public holiday. Without a
     * probe we would miss those permanently and never learn we were missing them,
     * because a window that fails to open produces no error. At four hours it
     * costs at most six requests a day against roughly twenty inside the window.
     */
    pollIntervalOffWindowS: integer('poll_interval_off_window_s').notNull().default(14400),

    /**
     * `suspended` is the kill switch: set it when an institution objects and the
     * source stops immediately. It never clears automatically.
     */
    status: sourceStatus('status').notNull().default('active'),
    suspendedReason: text('suspended_reason'),

    notesTr: text('notes_tr'),
    ...timestamps,
  },
  (t) => [index('sources_status_idx').on(t.status)],
);

/**
 * A firm's subscription to a source - this is the "which websites do I want"
 * choice, and it is freely add/remove: deleting a row simply stops new drafts
 * from that institution. Already-approved drafts are untouched.
 */
export const orgSources = pgTable(
  'org_sources',
  {
    id: primaryId(),
    orgId: orgIdColumn().references(() => organizations.id, { onDelete: 'cascade' }),
    sourceId: uuid('source_id').notNull().references(() => sources.id, { onDelete: 'cascade' }),

    /**
     * Soft switch, kept alongside deletion on purpose: a firm can pause a noisy
     * source for a month without losing its per-source settings below.
     */
    isEnabled: boolean('is_enabled').notNull().default(true),

    /** Restrict to a subset of the source's topics; empty means all of them. */
    topicFilter: text('topic_filter').array().notNull().default([]),
    /** Preferred summary style for this source; null falls back to the firm default. */
    preferredStyle: text('preferred_style'),

    addedAt: timestamp('added_at', { withTimezone: true }).notNull().defaultNow(),
    disabledAt: timestamp('disabled_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    unique('org_sources_org_source_unique').on(t.orgId, t.sourceId),
    index('org_sources_org_enabled_idx').on(t.orgId, t.isEnabled),
  ],
);
