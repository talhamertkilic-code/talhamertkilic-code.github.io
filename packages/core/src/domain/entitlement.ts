import { z } from 'zod';

/**
 * The limits a plan can impose. Pricing is deliberately undecided (design §10):
 * the *numbers* live in the database as rows, so when packages are priced we
 * insert data rather than change code.
 *
 * Adding a new limit means adding a key here and a row per plan - no migration.
 */
export const entitlementKeySchema = z.enum([
  /**
   * The package line. Off, a firm may not keep a client list, targeting does not
   * run, and nothing can be queued for sending; on, all three open together.
   *
   * One key rather than three, because a gate split across several switches ends
   * up half-open and nobody notices which half. It is also where the line
   * genuinely falls: everything Solo does is the firm reading its own mail, and
   * everything this unlocks makes the firm a data controller over somebody
   * else's personal data.
   */
  'client_delivery.enabled',

  'recipients.max',        // how many client addresses a firm may store
  'emails.daily',          // outbound client emails per calendar day
  'emails.monthly',
  'sources.max',           // how many of the 23 sources a firm may subscribe to
  'users.max',             // seats
  'summary_styles.allowed',// which of the eight styles are unlocked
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
 * The packages. Prices are still open; what each one *is* is not.
 *
 * Solo carries the whole product except sending to a firm's own clients: every
 * source, all eight styles, the source text, provenance, editing, approval and
 * the archive. A lawyer who only wants to know what changed this morning needs
 * nothing else, and the line is drawn where the legal obligation starts rather
 * than where the value does.
 */
export const PLAN_KEYS = ['solo', 'buro', 'partner'] as const;
export type PlanKey = (typeof PLAN_KEYS)[number];

/**
 * Superseded by the three packages above and deactivated in migration
 * 20260908120000. Kept as a constant only so old rows remain identifiable.
 */
export const PROVISIONAL_PLAN_KEY = 'provisional';

/**
 * Whether a firm may keep a client list, have drafts targeted, and send.
 *
 * This mirrors `app.org_has_entitlement` for display purposes only. The database
 * is the authority - triggers on `delivery_items` and a restrictive policy on
 * `recipients` enforce it - because a permission check that lives only in
 * application code is open the day somebody adds a second path to the table.
 */
export const CLIENT_DELIVERY_KEY = 'client_delivery.enabled' satisfies EntitlementKey;

/**
 * The packages a five-day trial may run on.
 *
 * Solo and Büro are bought from the price table; Partner is a conversation
 * (`plans.pricing_mode = 'contact'`), so there is nothing for a trial of it to
 * turn into. `app.sign_up` refuses anything else outright rather than quietly
 * opening a Solo firm for somebody who clicked Büro.
 */
export const TRIAL_PLANS = ['solo', 'buro'] as const;
export type TrialPlanKey = (typeof TRIAL_PLANS)[number];

export function isTrialPlanKey(value: unknown): value is TrialPlanKey {
  return typeof value === 'string' && (TRIAL_PLANS as readonly string[]).includes(value);
}
