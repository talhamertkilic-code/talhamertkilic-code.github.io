import { relations } from 'drizzle-orm';
import { index, pgEnum, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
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
   * When the firm lost client delivery, by dropping to Solo or lapsing.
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
  ...timestamps,
});

/**
 * A person who logs in. Identity itself lives in the auth provider; this row is
 * the local projection, deliberately thin.
 */
export const users = pgTable('users', {
  id: primaryId(),
  /** Subject claim from the auth provider, behind our own AuthProvider interface. */
  authSubject: text('auth_subject').notNull().unique(),
  email: text('email').notNull(),
  ...timestamps,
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
    index('memberships_user_idx').on(t.userId),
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
