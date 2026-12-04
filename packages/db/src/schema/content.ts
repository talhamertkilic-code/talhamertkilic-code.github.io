import { boolean, index, integer, jsonb, pgEnum, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { orgIdColumn, primaryId, timestamps } from './_shared.js';
import { sources } from './sources.js';
import { organizations, users } from './tenancy.js';

/**
 * Storage lifecycle (see docs/compliance/veri-yasam-dongusu.md).
 *
 * `archived` is the important state: the bulky body is dropped but the record of
 * what existed, where it came from and who received it survives. A client who
 * later says "you never told me about this" must be answerable, so evidence
 * outlives content.
 */
export const lifecycleState = pgEnum('lifecycle_state', ['active', 'archived', 'purged']);

//------------------------------------------------------------------------------
// Documents
//------------------------------------------------------------------------------

/**
 * One publication from one institution. Global: the Official Gazette is the same
 * document for every law firm, so it is fetched, parsed and summarised once.
 */
export const documents = pgTable(
  'documents',
  {
    id: primaryId(),
    sourceId: uuid('source_id').notNull().references(() => sources.id, { onDelete: 'restrict' }),

    // --- Provenance -----------------------------------------------------------
    // The lawyer must be able to see exactly what was summarised and where it came
    // from before approving anything. These columns are what the draft screen
    // shows next to the summary; none of them is optional in practice.
    /** Canonical, citable URL of the document at the institution. */
    sourceUrl: text('source_url').notNull(),
    /** Where the crawler actually landed, when it differs (redirects, PDF mirror). */
    fetchedFromUrl: text('fetched_from_url'),
    title: text('title').notNull(),
    /** Official number where one exists: Gazette issue, circular no, decision no. */
    officialRef: text('official_ref'),
    /** Publication time as stated by the institution. */
    publishedAt: timestamp('published_at', { withTimezone: true }),
    /** When we first saw it. Feeds the learned publication window (design §5.3). */
    observedAt: timestamp('observed_at', { withTimezone: true }).notNull().defaultNow(),
    /** Which channel produced it: imap, structured or browser - and which attempt. */
    retrievedVia: text('retrieved_via').notNull(),

    // --- Content --------------------------------------------------------------
    /**
     * Extracted plain text: the exact input the summariser saw. Kept so the
     * summary can always be checked against its source, and dropped on archive.
     */
    bodyText: text('body_text'),
    /**
     * SHA-256 of the normalised body. The de-duplication key, and the reason a
     * document is never processed twice - including irrelevant ones we discard.
     */
    contentHash: text('content_hash').notNull(),

    // --- Lifecycle ------------------------------------------------------------
    lifecycle: lifecycleState('lifecycle').notNull().default('active'),
    /** When the body was dropped; the row itself stays as evidence. */
    bodyPurgedAt: timestamp('body_purged_at', { withTimezone: true }),
    /** Compliance deadline or end of validity, when the text states one. */
    effectiveUntil: timestamp('effective_until', { withTimezone: true }),
    /**
     * Which deadline reader last went through the text (`DEADLINE_EXTRACTOR_VERSION`).
     * The dates themselves are in `document_deadlines`.
     */
    deadlinesScannedVersion: text('deadlines_scanned_version'),
    /** Set when later legislation replaces this one; archives early. */
    supersededByDocumentId: uuid('superseded_by_document_id'),

    ...timestamps,
  },
  (t) => [
    // Same content, whatever URL it arrived at, is the same document.
    unique('documents_content_hash_unique').on(t.contentHash),
    index('documents_source_published_idx').on(t.sourceId, t.publishedAt),
    index('documents_lifecycle_idx').on(t.lifecycle, t.publishedAt),
  ],
);

/**
 * Classifier output. Written before summarisation, because a document tagged
 * `none` is dropped here and never reaches the expensive model - which is most of
 * what the Gazette publishes on any given day.
 */
export const documentTags = pgTable(
  'document_tags',
  {
    id: primaryId(),
    documentId: uuid('document_id').notNull().references(() => documents.id, { onDelete: 'cascade' }),
    /** entrepreneur | investor | both | none */
    audience: text('audience').notNull(),
    topics: text('topics').array().notNull(),
    /** Sectors and licences the instrument is addressed to; empty when it is general. */
    sectors: text('sectors').array().notNull().default([]),
    licenses: text('licenses').array().notNull().default([]),
    /** Matters to a practising lawyer whoever the clients are. Kept even when audience is none. */
    practiceRelevant: boolean('practice_relevant').notNull().default(false),
    /** critical | high | normal | info - drives notification channel, not delivery. */
    urgency: text('urgency').notNull(),
    /** Date the obligation starts to bind, when the text states one. */
    effectiveFrom: timestamp('effective_from', { withTimezone: true }),
    /** 0-1. Low confidence surfaces the document for human triage rather than dropping it. */
    confidence: integer('confidence').notNull(),
    /** Model and prompt version, so a classification can be explained later. */
    classifierVersion: text('classifier_version').notNull(),
    ...timestamps,
  },
  (t) => [
    unique('document_tags_document_unique').on(t.documentId),
    index('document_tags_audience_idx').on(t.audience, t.urgency),
  ],
);

/**
 * Raw HTML/PDF exactly as fetched. Kept 90 days purely to debug parsers, then
 * deleted: it holds no personal data, only public legislation, and it is by far
 * the bulkiest thing we store.
 */
export const rawSnapshots = pgTable(
  'raw_snapshots',
  {
    id: primaryId(),
    documentId: uuid('document_id').notNull().references(() => documents.id, { onDelete: 'cascade' }),
    contentType: text('content_type').notNull(),
    /** Object-storage key. Bytes never live in Postgres. */
    storageKey: text('storage_key').notNull(),
    byteSize: integer('byte_size').notNull(),
    capturedAt: timestamp('captured_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('raw_snapshots_captured_idx').on(t.capturedAt)],
);

//------------------------------------------------------------------------------
// Summaries
//------------------------------------------------------------------------------

/**
 * Cached globally, never per tenant: 200 firms following the same Gazette item
 * must not cost 200 model calls. Firms read this row and only get a private copy
 * when they edit (see `drafts`).
 */
export const summaries = pgTable(
  'summaries',
  {
    id: primaryId(),
    documentId: uuid('document_id').notNull().references(() => documents.id, { onDelete: 'cascade' }),
    /** One of the eight styles in @mr/core. */
    style: text('style').notNull(),
    /** entrepreneur | investor | practice - the lens, which changes emphasis, not just wording. */
    audience: text('audience').notNull(),

    bodyTr: text('body_tr'),
    /** Subject line offered for the client email; the lawyer may rewrite it. */
    subjectTr: text('subject_tr'),

    /** Prompt and model that produced this, so output stays explainable. */
    promptVersion: text('prompt_version').notNull(),
    model: text('model').notNull(),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),

    lifecycle: lifecycleState('lifecycle').notNull().default('active'),
    bodyPurgedAt: timestamp('body_purged_at', { withTimezone: true }),
    /** Bumped whenever a firm uses this summary; unused variants are purged first. */
    useCount: integer('use_count').notNull().default(0),

    ...timestamps,
  },
  (t) => [
    unique('summaries_doc_style_audience_version_unique')
      .on(t.documentId, t.style, t.audience, t.promptVersion),
    index('summaries_lifecycle_idx').on(t.lifecycle, t.useCount),
  ],
);

/**
 * Every claim a summary makes must be traceable to a quote from the source text.
 *
 * Legal content tolerates no invention: a summary whose quotes cannot be found
 * verbatim in `documents.bodyText` is rejected and regenerated rather than shown.
 * These rows are also what the draft screen highlights, so the lawyer can see
 * which sentence each point came from.
 */
export const summaryCitations = pgTable(
  'summary_citations',
  {
    id: primaryId(),
    summaryId: uuid('summary_id').notNull().references(() => summaries.id, { onDelete: 'cascade' }),
    /** Verbatim quote from the source document. */
    quote: text('quote').notNull(),
    /** Character offset in bodyText, for highlighting. Null once the body is purged. */
    startOffset: integer('start_offset'),
    endOffset: integer('end_offset'),
    /** Whether the quote was found verbatim at verification time. */
    verified: text('verified').notNull().default('pending'),
    ...timestamps,
  },
  (t) => [index('summary_citations_summary_idx').on(t.summaryId)],
);

//------------------------------------------------------------------------------
// Drafts - the tenant's private copy
//------------------------------------------------------------------------------

export const draftStatus = pgEnum('draft_status', [
  'pending_review', 'edited', 'approved', 'queued', 'sent', 'discarded',
]);

/**
 * What the lawyer actually sees and approves.
 *
 * `summaryId` always points at the untouched machine output, and `bodyTr` holds
 * the firm's edited text. Keeping both means the original is never lost: the
 * screen can show the AI version and the edited version side by side, and the
 * difference between them is the training signal that makes later summaries sound
 * like this firm.
 */
export const drafts = pgTable(
  'drafts',
  {
    id: primaryId(),
    orgId: orgIdColumn().references(() => organizations.id, { onDelete: 'cascade' }),
    documentId: uuid('document_id').notNull().references(() => documents.id, { onDelete: 'restrict' }),
    /** The shared summary this started from. Never rewritten by a tenant. */
    summaryId: uuid('summary_id').notNull().references(() => summaries.id, { onDelete: 'restrict' }),

    status: draftStatus('status').notNull().default('pending_review'),

    /** Null until the firm edits; null means "identical to the shared summary". */
    bodyTr: text('body_tr'),
    subjectTr: text('subject_tr'),

    approvedByUserId: uuid('approved_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    approvedAt: timestamp('approved_at', { withTimezone: true }),

    /**
     * The recipient list as it stood at the moment of approval: SHA-256 over the
     * sorted recipient ids.
     *
     * Approval covers the list as well as the text (CLAUDE.md red line #2), and
     * fan-out can run again between the lawyer reading the screen and pressing
     * approve. Pinning the list here is what makes "this is what they agreed to"
     * a fact rather than an assumption, and lets a later audit prove it.
     */
    approvedRecipientDigest: text('approved_recipient_digest'),
    approvedRecipientCount: integer('approved_recipient_count'),
    discardedAt: timestamp('discarded_at', { withTimezone: true }),
    /** Why it was rejected. Feeds source tuning as much as prompt tuning. */
    discardReason: text('discard_reason'),

    lifecycle: lifecycleState('lifecycle').notNull().default('active'),
    ...timestamps,
  },
  (t) => [
    /**
     * One instrument, one draft.
     *
     * This was (org_id, summary_id), which let a document summarised in three
     * styles become three drafts for one firm - and since the inbox lists
     * drafts, a lawyer's morning showed the same regulation three times, each
     * with its own approve button. The draft is the firm's review of the
     * instrument; the style is only which shared summary that review started
     * from.
     */
    unique('drafts_org_document_unique').on(t.orgId, t.documentId),
    index('drafts_org_status_idx').on(t.orgId, t.status, t.createdAt),
  ],
);

/**
 * Edit history. Kept because the (before, after) pair is the few-shot example that
 * teaches later summaries this firm's voice - the part a competitor cannot copy.
 */
export const draftRevisions = pgTable(
  'draft_revisions',
  {
    id: primaryId(),
    orgId: orgIdColumn().references(() => organizations.id, { onDelete: 'cascade' }),
    draftId: uuid('draft_id').notNull().references(() => drafts.id, { onDelete: 'cascade' }),
    editedByUserId: uuid('edited_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    bodyBefore: text('body_before'),
    bodyAfter: text('body_after').notNull(),
    revisionNo: integer('revision_no').notNull(),
    ...timestamps,
  },
  (t) => [
    unique('draft_revisions_draft_no_unique').on(t.draftId, t.revisionNo),
    index('draft_revisions_org_idx').on(t.orgId, t.createdAt),
  ],
);

export const recipientSelection = pgEnum('recipient_selection', [
  'suggested',        // matched by the targeting engine
  'added_by_lawyer',  // the lawyer put them on the list
  'removed_by_lawyer',// matched, but the lawyer took them off
]);

/**
 * The recipient list attached to a draft.
 *
 * Targeting proposes; the lawyer disposes. Approval covers this list as well as
 * the text, and every add or removal is a calibration signal recorded against the
 * rule that produced the suggestion.
 */
export const draftRecipients = pgTable(
  'draft_recipients',
  {
    id: primaryId(),
    orgId: orgIdColumn().references(() => organizations.id, { onDelete: 'cascade' }),
    draftId: uuid('draft_id').notNull().references(() => drafts.id, { onDelete: 'cascade' }),
    recipientId: uuid('recipient_id').notNull(),
    selection: recipientSelection('selection').notNull().default('suggested'),
    /** Why the engine suggested (or skipped) this person, for an explainable list. */
    matchReason: jsonb('match_reason').$type<Record<string, unknown>>().notNull().default({}),
    decidedByUserId: uuid('decided_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    unique('draft_recipients_draft_recipient_unique').on(t.draftId, t.recipientId),
    index('draft_recipients_org_draft_idx').on(t.orgId, t.draftId),
  ],
);
