import { z } from 'zod';

/**
 * The limits a plan can impose - and only the ones something enforces.
 *
 * The numbers live in the database as rows (`plan_entitlements`), and a CHECK
 * there admits exactly these three keys (20260921120000). Until then the list
 * also carried five keys nothing ever read - daily and monthly e-mails, a
 * source cap, a style set, notification channels - so a limit could be written
 * down, printed on the page and never applied. The rule now: a new limit is a
 * key here, a value in the CHECK, and the trigger or policy that enforces it,
 * in one change.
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

  /** Active clients a firm may hold: `app.enforce_recipient_limit`. */
  'recipients.max',
  /** Seats, pending invitations included: `app.enforce_seat_limit`. */
  'users.max',
]);
export type EntitlementKey = z.infer<typeof entitlementKeySchema>;

/**
 * A limit's value. A numeric `null` is unlimited, and is only ever said on
 * purpose (Partner): a key a plan does not have, or a firm with no live
 * subscription, is 0 - not granted (`app.org_entitlement_limit`).
 */
export const entitlementValueSchema = z.union([
  z.object({ kind: z.literal('numeric'), value: z.number().int().nonnegative().nullable() }),
  z.object({ kind: z.literal('boolean'), value: z.boolean() }),
]);
export type EntitlementValue = z.infer<typeof entitlementValueSchema>;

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
