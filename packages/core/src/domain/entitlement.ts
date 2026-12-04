import { z } from 'zod';

/**
 * The limits a plan can impose. Pricing is deliberately undecided (design §10):
 * the *numbers* live in the database as rows, so when packages are priced we
 * insert data rather than change code.
 *
 * Adding a new limit means adding a key here and a row per plan - no migration.
 */
export const entitlementKeySchema = z.enum([
  'recipients.max',        // how many client addresses a firm may store
  'emails.daily',          // outbound client emails per calendar day
  'emails.monthly',
  'sources.max',           // how many of the 23 sources a firm may subscribe to
  'users.max',             // seats
  'summary_styles.allowed',// which of the eight styles are unlocked
  'auto_send.enabled',     // the optional confidence-threshold auto-send
  'notification_channels', // e.g. whatsapp/sms only above a certain tier
]);
export type EntitlementKey = z.infer<typeof entitlementKeySchema>;

/**
 * A limit's value. `null` means unlimited - the deliberate encoding for "not yet
 * decided", so nothing is artificially blocked while pricing is open.
 */
export const entitlementValueSchema = z.union([
  z.object({ kind: z.literal('numeric'), value: z.number().int().nonnegative().nullable() }),
  z.object({ kind: z.literal('boolean'), value: z.boolean() }),
  z.object({ kind: z.literal('set'), value: z.array(z.string()).nullable() }),
]);
export type EntitlementValue = z.infer<typeof entitlementValueSchema>;

export const UNLIMITED = null;

/** Is `used` still within `limit`? An unlimited (null) limit always passes. */
export function withinNumericLimit(used: number, limit: number | null): boolean {
  return limit === null || used < limit;
}

/** Is `candidate` permitted by a set limit? An unlimited (null) set allows all. */
export function withinSetLimit(candidate: string, allowed: readonly string[] | null): boolean {
  return allowed === null || allowed.includes(candidate);
}

/**
 * Until packages are priced, every firm runs on this plan: generous, so product
 * work is never blocked by a number nobody has chosen yet.
 */
export const PROVISIONAL_PLAN_KEY = 'provisional';
