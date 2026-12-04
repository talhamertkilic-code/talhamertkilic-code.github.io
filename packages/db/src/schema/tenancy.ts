import { relations } from 'drizzle-orm';
import { index, integer, pgEnum, pgTable, smallint, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { orgIdColumn, primaryId, timestamps } from './_shared.js';

/** A law firm. The tenant boundary of the whole system. */
export const organizations = pgTable('organizations', {
  id: primaryId(),
  /** URL-safe handle, also used for the Mode 3 sending subdomain. */
  slug: text('slug').notNull().unique(),
  /**
   * The firm signs a data-processing agreement at onboarding: they are the data
   * controller, we are the processor (design §11). Null means not yet signed,
   * and an unsigned firm cannot add recipients.
   */
  dpaAcceptedAt: timestamp('dpa_accepted_at', { withTimezone: true }),
  dpaAcceptedByUserId: uuid('dpa_accepted_by_user_id'),

  /**
   * When the firm lost client delivery - since 2026-10-05 only by lapsing, as
   * every package has it.
   *
   * Separate from the entitlement on purpose: the entitlement answers "may they
   * use it?", this answers "when did they stop?", and only the second can start
   * a retention clock. The stored client list is frozen rather than deleted, and
   * the retention job removes it once `recipients` (180 days) has run out from
   * this date - so an upgrade next month restores the list, and an abandoned
   * account does not keep other people's clients on file indefinitely.
   */
  clientDeliveryFrozenAt: timestamp('client_delivery_frozen_at', { withTimezone: true }),

  /**
   * When the firm closed its account.
   *
   * The row stays. Deleting it cascades into `audit_log` and `deliveries` -
   * measured, not assumed - and those are precisely the two that have to
   * survive: KVKK accountability for three years, and the firm's own ETK proof
   * that a commercial message was consented to. What closing removes is
   * everything else, plus the identities that could sign back in.
   */
  closedAt: timestamp('closed_at', { withTimezone: true }),
  /** Who closed it. The deletion convention (20260925104000) pairs every marker with an actor. */
  closedByUserId: uuid('closed_by_user_id'),
  ...timestamps,
});

/**
 * A person who logs in, and everything we know about them.
 *
 * Which is: a name they chose, a password hash, and a recovery code hash. No
 * address, no full name, no provider subject - identity stopped being Google's
 * on 2026-09-25 (migration 20260925101000) and the columns that carried it were
 * dropped rather than left empty. Red line #6 is about not holding what we do
 * not need, and an address we never write to was exactly that.
 *
 * Where a notification is sent is a separate, optional field on
 * `notification_preferences`: a delivery address the member asks us to use, not
 * an identity we require them to have.
 */
export const users = pgTable('users', {
  id: primaryId(),
  /** Lower-cased and unique; `app.normalise_username` is the single definition. */
  username: text('username').notNull().unique(),
  /**
   * scrypt, encoded `scrypt$N$r$p$salt$hash` by packages/core. Null means this
   * account cannot sign in - which is what closing an account leaves behind.
   */
  passwordHash: text('password_hash'),
  passwordUpdatedAt: timestamp('password_updated_at', { withTimezone: true }).notNull().defaultNow(),
  /**
   * The one-time recovery code, hashed the same way.
   *
   * We hold no address, so there is no reset link to send; this is the only
   * thing standing between a forgotten password and a lost firm. Cleared the
   * moment it is claimed, and reissued by the reset that follows.
   */
  recoveryCodeHash: text('recovery_code_hash'),
  recoveryCodeSetAt: timestamp('recovery_code_set_at', { withTimezone: true }),
  /** Online guessing, counted where an attacker rotating IP addresses cannot dodge it. */
  signInFailures: integer('sign_in_failures').notNull().default(0),
  lockedUntil: timestamp('locked_until', { withTimezone: true }),
  ...timestamps,
});

/**
 * Refresh tokens.
 *
 * The access token is verified by signature and looks nothing up, so signing out
 * has to mean something on this side - and that something is this row. Stored as
 * a sha256 hash for the same reason invitations are: a read-only leak of this
 * table would otherwise be a live session for every firm on the platform.
 *
 * No policy and no grant to mr_app. The only doors are `app.sign_in_succeeded`,
 * `app.rotate_session` and `app.revoke_session`, all SECURITY DEFINER.
 */
export const authSessions = pgTable(
  'auth_sessions',
  {
    id: primaryId(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    issuedAt: timestamp('issued_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    /** Rotation spends a token; the row stays so a replay of it is detectable. */
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revokedReason: text('revoked_reason'),
  },
  (t) => [
    index('auth_sessions_user_idx').on(t.userId, t.revokedAt),
  ],
);

/**
 * The one-time code mailed to a member who forgot their password
 * (`20261005100000`). One row per member: the latest request, the 24-hour window
 * the daily cap counts in, and - once the worker has made it - the code's scrypt
 * hash, its expiry and the wrong tries against it. The address is not here; it
 * is the member's `notification_preferences.notify_email`, read at send time.
 *
 * No policy and no grant to mr_app. The doors are `app.request_password_reset`,
 * `app.issue_password_reset_code`, `app.password_reset_code_for`,
 * `app.password_reset_code_failed` and `app.spend_password_reset_code`.
 */
export const passwordResetCodes = pgTable('password_reset_codes', {
  userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  requestedAt: timestamp('requested_at', { withTimezone: true }).notNull(),
  windowStartedAt: timestamp('window_started_at', { withTimezone: true }).notNull(),
  windowRequests: smallint('window_requests').notNull().default(1),
  codeHash: text('code_hash'),
  issuedAt: timestamp('issued_at', { withTimezone: true }),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  failedAttempts: smallint('failed_attempts').notNull().default(0),
});

export const membershipRole = pgEnum('membership_role', ['owner', 'lawyer', 'assistant']);

/**
 * Which users belong to which firm, and what they may do.
 * `lawyer` may approve drafts; `assistant` may prepare but not approve.
 */
export const memberships = pgTable(
  'memberships',
  {
    id: primaryId(),
    orgId: orgIdColumn().references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    role: membershipRole('role').notNull().default('lawyer'),
    ...timestamps,
  },
  (t) => [
    unique('memberships_org_user_unique').on(t.orgId, t.userId),
    // One firm per person (20261006110000): resolve_membership has no way to
    // choose between two, so a second membership is a seat nobody can use.
    uniqueIndex('memberships_one_firm_per_user').on(t.userId),
  ],
);

export const organizationsRelations = relations(organizations, ({ many }) => ({
  memberships: many(memberships),
}));

export const usersRelations = relations(users, ({ many }) => ({
  memberships: many(memberships),
}));

export const membershipsRelations = relations(memberships, ({ one }) => ({
  organization: one(organizations, { fields: [memberships.orgId], references: [organizations.id] }),
  user: one(users, { fields: [memberships.userId], references: [users.id] }),
}));
