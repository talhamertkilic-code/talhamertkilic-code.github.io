import { sql } from 'drizzle-orm';
import { timestamp, uuid } from 'drizzle-orm/pg-core';

/** Every table gets these. Timestamps are `timestamptz`, stored UTC. */
export const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
};

export const primaryId = () => uuid('id').primaryKey().default(sql`gen_random_uuid()`);

/**
 * The tenant key. Any table carrying this column is locked to one law firm by a
 * row-level security policy (see migrations/0001_rls.sql) - never by application
 * code alone.
 */
export const orgIdColumn = () => uuid('org_id').notNull();
