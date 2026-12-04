import { sql } from 'drizzle-orm';
import {
  boolean,
  date,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { orgIdColumn, primaryId, timestamps } from './_shared.js';
import { drafts } from './content.js';
import { recipients } from './recipients.js';
import { organizations, users } from './tenancy.js';

export const emailProvider = pgEnum('email_provider', ['gmail', 'microsoft']);

/**
 * The sending account a firm has connected.
 *
 * Client email leaves the firm's own mailbox, not ours. That is a product
 * decision before it is a technical one: a regulatory alert from
 * `avukat@buro.av.tr` is advice from their lawyer, and the same text from a SaaS
 * domain is marketing. It also means the deliverability consequences of sending
 * badly land on the firm, which is why the digest in `deliveries` is the default
 * rather than an option.
 */
export const emailAccounts = pgTable(
  'email_accounts',
  {
    id: primaryId(),
    orgId: orgIdColumn().references(() => organizations.id, { onDelete: 'cascade' }),
    provider: emailProvider('provider').notNull(),
    /** The address mail is sent from; also what the OAuth grant was issued for. */
    emailAddress: text('email_address').notNull(),

    /**
     * AES-256-GCM ciphertext of the refresh token, encrypted in the application.
     *
     * Not a cloud KMS: personal data must be able to move to Turkey (CLAUDE.md,
     * portability), and a KMS binds us to one provider. The key lives in
     * TOKEN_ENCRYPTION_KEY and is never written to the database.
     */
    // Null once the row is revoked: app.forget_revoked_mailbox_key drops the
    // key with the connection, and a CHECK requires a live row to have one.
    refreshTokenCiphertext: text('refresh_token_ciphertext'),
    /** Which key encrypted it, so rotation is a background job rather than a migration. */
    tokenKeyVersion: integer('token_key_version').notNull().default(1),

    /**
     * The scopes Google actually granted. Checked before every send: we ask only
     * for `gmail.send` (CLAUDE.md red line #7), and anything wider arriving here
     * means the consent screen is not what we think it is.
     */
    scopesGranted: text('scopes_granted').array().notNull(),

    /**
     * Our own ceiling, below the provider's. Gmail cuts a free account off at 500
     * messages a day and a Workspace account at 2000; hitting that limit locks
     * sending for 24 hours, so we stop first and say why.
     */
    dailySendLimit: integer('daily_send_limit').notNull().default(400),

    connectedByUserId: uuid('connected_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    connectedAt: timestamp('connected_at', { withTimezone: true }).notNull().defaultNow(),
    /** Set when the firm disconnects or the grant is revoked at Google. */
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    lastErrorAt: timestamp('last_error_at', { withTimezone: true }),
    lastError: text('last_error'),
    ...timestamps,
  },
  (t) => [
    // One live account per firm. Partial, so disconnected accounts stay as history.
    uniqueIndex('email_accounts_one_active_per_org')
      .on(t.orgId)
      .where(sql`revoked_at IS NULL`),
    index('email_accounts_org_idx').on(t.orgId, t.revokedAt),
  ],
);

/**
 * Per-firm sending behaviour. Settings, not entitlements: what a firm may do is
 * decided by its plan, and this is how it chooses to do it.
 */
export const orgDeliverySettings = pgTable('org_delivery_settings', {
  orgId: orgIdColumn()
    .primaryKey()
    .references(() => organizations.id, { onDelete: 'cascade' }),

  /**
   * Local hour (Europe/Istanbul) the daily digest goes out. One email a day
   * beats five: on a heavy Gazette day the same client would otherwise receive a
   * message per instrument, and the complaint rate that produces is charged to
   * the firm's own domain reputation.
   */
  digestHourLocal: integer('digest_hour_local').notNull().default(18),

  /** Reply-To offered to clients; defaults to the connected account's address. */
  replyToAddress: text('reply_to_address'),

  /**
   * The firm's own KVKK privacy notice.
   *
   * The duty to inform is the controller's, and the controller is the firm - so
   * the notice is theirs and this is only the slot that puts it in front of the
   * client. Optional, because a firm may discharge the duty another way and
   * refusing to send without it would substitute our judgement for theirs on a
   * question that is legally not ours.
   */
  privacyNoticeUrl: text('privacy_notice_url'),
  /**
   * `daily` at `digest_hour_local`, or `weekly` on `digest_weekday` (ISO,
   * Monday = 1) at the same hour. Critical items go out on approval either way.
   */
  digestCadence: text('digest_cadence').notNull().default('daily'),
  digestWeekday: integer('digest_weekday').notNull().default(5),
  /**
   * The one letterhead element held: a colour. No signature, name or address
   * (red line 6) - the message comes from the firm's own mailbox.
   */
  brandColor: text('brand_color'),
  ...timestamps,
});

export const deliveryStatus = pgEnum('delivery_status', [
  'pending',   // bundled, waiting for the worker
  'sending',   // claimed by a worker
  'sent',
  'failed',    // the provider refused; retried a bounded number of times
  'bounced',   // accepted then returned
  'cancelled', // a gate closed between approval and send
]);

/**
 * One email actually sent to one client.
 *
 * This is the ETK evidence row: the burden of proving a commercial electronic
 * message was consented to and sent sits with the firm, and this table is what
 * they show. `retention_policies` already gives it three years.
 */
export const deliveries = pgTable(
  'deliveries',
  {
    id: primaryId(),
    orgId: orgIdColumn().references(() => organizations.id, { onDelete: 'cascade' }),
    /** RESTRICT: a client who has been written to cannot be deleted out from under the proof. */
    recipientId: uuid('recipient_id').notNull().references(() => recipients.id, { onDelete: 'restrict' }),
    emailAccountId: uuid('email_account_id').references(() => emailAccounts.id, { onDelete: 'set null' }),

    subjectTr: text('subject_tr').notNull(),
    status: deliveryStatus('status').notNull().default('pending'),

    /**
     * Which digest this belongs to, in Istanbul local dates. Also the uniqueness
     * key that stops a double-run of the bundler sending a client the same digest
     * twice - the mistake a client notices immediately.
     */
    digestDate: date('digest_date').notNull(),
    /** Critical items skip the digest, so more than one may exist for a date. */
    isImmediate: boolean('is_immediate').notNull().default(false),

    providerMessageId: text('provider_message_id'),
    queuedAt: timestamp('queued_at', { withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    /**
     * When a worker took this for sending. Not updatedAt: the touch trigger
     * rewrites that on every write, so a claim measured by it would never grow
     * stale and a delivery abandoned by a dead worker would never be retried.
     */
    claimedAt: timestamp('claimed_at', { withTimezone: true }),

    attemptCount: integer('attempt_count').notNull().default(0),
    /** Why it was cancelled or failed. Opt-out and suppression are ordinary outcomes. */
    failureReason: text('failure_reason'),
    ...timestamps,
  },
  (t) => [
    // At most one scheduled digest per client per day. Immediate sends are exempt,
    // hence the partial index rather than a plain unique constraint.
    uniqueIndex('deliveries_one_digest_per_recipient_per_day')
      .on(t.recipientId, t.digestDate)
      .where(sql`is_immediate = false`),
    index('deliveries_org_status_idx').on(t.orgId, t.status, t.queuedAt),
    index('deliveries_recipient_idx').on(t.recipientId, t.sentAt),
  ],
);

export const deliveryItemStatus = pgEnum('delivery_item_status', [
  'pending',   // approved, waiting for the digest
  'bundled',   // attached to a delivery
  'sent',
  'cancelled', // the recipient left, or the draft was withdrawn
]);

/**
 * One approved draft, queued for one client.
 *
 * The waiting room between approval and the digest, and the answer to the
 * question support is asked most often: which clients were told about this
 * regulation? A jsonb array of draft ids on `deliveries` would be less code and
 * would make that question unanswerable.
 */
export const deliveryItems = pgTable(
  'delivery_items',
  {
    id: primaryId(),
    orgId: orgIdColumn().references(() => organizations.id, { onDelete: 'cascade' }),
    draftId: uuid('draft_id').notNull().references(() => drafts.id, { onDelete: 'cascade' }),
    recipientId: uuid('recipient_id').notNull().references(() => recipients.id, { onDelete: 'restrict' }),
    /** Null until the bundler groups it into an email. */
    deliveryId: uuid('delivery_id').references(() => deliveries.id, { onDelete: 'set null' }),

    status: deliveryItemStatus('status').notNull().default('pending'),
    /** From `document_tags.urgency = 'critical'`: skips the digest and goes now. */
    isCritical: boolean('is_critical').notNull().default(false),
    cancelledReason: text('cancelled_reason'),
    ...timestamps,
  },
  (t) => [
    // Approving the same draft twice must not queue the client two copies.
    unique('delivery_items_draft_recipient_unique').on(t.draftId, t.recipientId),
    index('delivery_items_pending_idx').on(t.orgId, t.status, t.isCritical),
    index('delivery_items_delivery_idx').on(t.deliveryId),
  ],
);

/**
 * An OAuth handshake in flight.
 *
 * Present here so the schema describes the whole database rather than most of
 * it: this table was created in SQL, and a table the code does not name is one
 * the isolation regression test cannot check.
 *
 * Nothing reads or writes it through Drizzle. `mr_app` holds no privileges on
 * it at all, and the only door is `app.begin_oauth_flow` / `app.consume_oauth_state`
 * - both SECURITY DEFINER, so a state hash or a PKCE verifier can never be
 * reached by a query the application could be talked into shaping.
 */
export const oauthStates = pgTable(
  'oauth_states',
  {
    id: primaryId(),
    /**
     * SHA-256 of the state, never the state itself. The value travels in a URL,
     * through browser history and Google's logs; storing it verbatim would make
     * a read-only leak of this table enough to finish somebody else's handshake.
     */
    stateHash: text('state_hash').notNull().unique(),

    orgId: orgIdColumn().references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    provider: emailProvider('provider').notNull(),

    /** PKCE verifier, sent only at the token exchange. */
    pkceVerifier: text('pkce_verifier').notNull(),

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** Ten minutes: longer than an honest consent screen, short enough that a leak goes stale. */
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    /** Single use, so a replayed callback cannot attach a second mailbox. */
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
  },
  (t) => [index('oauth_states_expiry_idx').on(t.expiresAt)],
);
