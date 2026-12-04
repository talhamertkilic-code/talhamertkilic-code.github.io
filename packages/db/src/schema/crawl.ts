import { boolean, index, integer, pgEnum, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { primaryId, timestamps } from './_shared.js';
import { sources } from './sources.js';

/**
 * Which link of the fallback chain produced a result
 * (docs/specs/veri-alim-dayanikliligi.md §1).
 *
 * `a` is the source's primary route; `e` is the human queue, which is what makes
 * "we never fail silently" true rather than aspirational.
 */
export const fallbackPlan = pgEnum('fallback_plan', ['a', 'b', 'c', 'd', 'e']);

export const crawlOutcome = pgEnum('crawl_outcome', [
  'success',            // documents retrieved
  'no_change',          // reachable, nothing new - the ordinary case
  'fallback_success',   // primary failed, a later plan worked
  'exhausted',          // every plan failed; escalated to the human queue
  'skipped_politeness', // budget, window or circuit breaker said no
]);

/**
 * One pass over one source. The unit the dead man's switch watches: a run that
 * should have happened and did not, or happened and found nothing when the source
 * normally publishes, is the earliest signal that a parser has broken.
 */
export const crawlRuns = pgTable(
  'crawl_runs',
  {
    id: primaryId(),
    sourceId: uuid('source_id').notNull().references(() => sources.id, { onDelete: 'cascade' }),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    outcome: crawlOutcome('outcome'),
    /** The plan that ultimately produced the result. */
    planUsed: fallbackPlan('plan_used'),
    /** Whether this pass ran inside the source's learned publication window. */
    withinWindow: boolean('within_window').notNull().default(true),
    documentsFound: integer('documents_found').notNull().default(0),
    documentsNew: integer('documents_new').notNull().default(0),
    /** Operator-facing detail, in Turkish: why it failed, what to look at. */
    notesTr: text('notes_tr'),
    ...timestamps,
  },
  (t) => [
    index('crawl_runs_source_started_idx').on(t.sourceId, t.startedAt),
    index('crawl_runs_outcome_idx').on(t.outcome, t.startedAt),
  ],
);

export const fetchFailureKind = pgEnum('fetch_failure_kind', [
  'timeout',
  'connection',
  'rate_limited',    // 429/503 with Retry-After: back off, do not switch plans
  'forbidden',       // 403/401: blocked, switch plan and alert
  'not_found',       // 404: structure changed
  'server_error',
  'empty_parse',     // 200 but nothing extracted - the most dangerous failure
  'robots_excluded',
  'blocked_address', // the URL resolves inside a network: refused before any request
  'too_large',       // the answer exceeded the size we will hold
]);

/**
 * Every outbound request, recorded.
 *
 * Two reasons this is not optional. First, if an institution asks what we have
 * been doing, the answer has to be exact. Second, the politeness lease is taken
 * in the same transaction as this row, so a request that was made but not logged
 * is impossible by construction rather than by discipline.
 */
export const fetchAttempts = pgTable(
  'fetch_attempts',
  {
    id: primaryId(),
    crawlRunId: uuid('crawl_run_id').references(() => crawlRuns.id, { onDelete: 'cascade' }),
    sourceId: uuid('source_id').references(() => sources.id, { onDelete: 'set null' }),
    /** Politeness bucket key. Kept denormalised so the audit survives source deletion. */
    domain: text('domain').notNull(),
    url: text('url').notNull(),
    plan: fallbackPlan('plan').notNull(),
    /** imap | structured | browser */
    strategy: text('strategy').notNull(),

    httpStatus: integer('http_status'),
    failureKind: fetchFailureKind('failure_kind'),
    durationMs: integer('duration_ms'),
    responseBytes: integer('response_bytes'),
    /** Set when the body was retrieved, so a no-change pass is provable. */
    contentHash: text('content_hash'),

    /**
     * Proof we identified ourselves on this request. The identity headers are a
     * commitment we make publicly on /bot; this column is how we show we kept it.
     */
    identityHeadersSent: boolean('identity_headers_sent').notNull().default(true),
    /** Honoured Retry-After, in milliseconds, when the server sent one. */
    retryAfterMs: integer('retry_after_ms'),

    attemptedAt: timestamp('attempted_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('fetch_attempts_domain_time_idx').on(t.domain, t.attemptedAt),
    index('fetch_attempts_run_idx').on(t.crawlRunId),
    index('fetch_attempts_failure_idx').on(t.failureKind, t.attemptedAt),
  ],
);

/**
 * Cached robots.txt per domain.
 *
 * Absence is not permission: most of these institutions serve no robots.txt at
 * all (measured 2026-09-07), and where that is so we apply our own conservative
 * policy rather than treating silence as consent.
 */
export const robotsCache = pgTable('robots_cache', {
  domain: text('domain').primaryKey(),
  /** Null when the site returned 404 or an error page instead of a robots file. */
  body: text('body'),
  fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  ...timestamps,
});
