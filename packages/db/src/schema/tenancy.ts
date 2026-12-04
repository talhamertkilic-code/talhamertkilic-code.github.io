import { relations } from 'drizzle-orm';
import { index, pgEnum, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { orgIdColumn, primaryId, timestamps } from './_shared.js';

/** A law firm. The tenant boundary of the whole system. */
export const organizations = pgTable('organizations', {
  id: primaryId(),
  name: text('name').notNull(),
  /** URL-safe handle, also used for the Mode 3 sending subdomain. */
  slug: text('slug').notNull().unique(),
  /**
   * The firm signs a data-processing agreement at onboarding: they are the data
   * controller, we are the processor (design §11). Null means not yet signed,
   * and an unsigned firm cannot add recipients.
   */
  dpaAcceptedAt: timestamp('dpa_accepted_at', { withTimezone: true }),
  dpaAcceptedByUserId: uuid('dpa_accepted_by_user_id'),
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
  fullName: text('full_name'),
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
