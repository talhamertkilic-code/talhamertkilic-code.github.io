import { boolean, index, integer, jsonb, pgEnum, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { orgIdColumn, primaryId, timestamps } from './_shared.js';
import { organizations } from './tenancy.js';

/**
 * Pricing is not decided yet (design §10). The shape below is built so that
 * deciding it is a data change: insert a plan, insert its entitlement rows.
 */
export const pricingMode = pgEnum('pricing_mode', [
  'unpriced', // we have not decided a price yet
  'fixed',    // monthly_price_minor applies
  'contact',  // deliberately quote-only: "fiyat için bize ulaşın"
]);

export const plans = pgTable('plans', {
  id: primaryId(),
  key: text('key').notNull().unique(),
  nameTr: text('name_tr').notNull(),
  /**
   * A null price used to mean two different things - "not decided yet" and
   * "deliberately not published" - and the Partner package is the second. The
   * distinction lives here so that a screen can tell a blank price from a
   * "contact us" without guessing.
   */
  pricingMode: pricingMode('pricing_mode').notNull().default('unpriced'),
  /** Kuruş, never a float. Null unless pricing_mode is 'fixed'. */
  monthlyPriceMinor: integer('monthly_price_minor'),
  currency: text('currency').notNull().default('TRY'),
  /**
   * The payment provider's plan reference, filled once the plan exists there
   * too. Provider-neutral on purpose: the choice (PayTR, iyzico, or another) is
   * deferred until after go-live, and `processed_webhook_events.provider` is
   * where that choice is recorded per event.
   */
  providerPricingPlanCode: text('provider_pricing_plan_code'),
  isActive: boolean('is_active').notNull().default(true),
  ...timestamps,
});

/**
 * One limit of one plan. `value` is a tagged union (see EntitlementKey /
 * EntitlementValue in @mr/core); a numeric null means unlimited, said on
 * purpose. `key` is limited by a CHECK to the keys something enforces
 * (20260921120000): a limit that can be written down but is never applied is
 * how a package ends up promising what the system does not do.
 */
export const planEntitlements = pgTable(
  'plan_entitlements',
  {
    id: primaryId(),
    planId: uuid('plan_id').notNull().references(() => plans.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    value: jsonb('value').$type<Record<string, unknown>>().notNull(),
    ...timestamps,
  },
  (t) => [unique('plan_entitlements_plan_key_unique').on(t.planId, t.key)],
);

export const subscriptionStatus = pgEnum('subscription_status', [
  'trialing', 'active', 'past_due', 'cancelled', 'expired',
]);

export const subscriptions = pgTable(
  'subscriptions',
  {
    id: primaryId(),
    orgId: orgIdColumn().references(() => organizations.id, { onDelete: 'cascade' }),
    planId: uuid('plan_id').notNull().references(() => plans.id),
    status: subscriptionStatus('status').notNull().default('trialing'),
    /** Same neutrality as `plans.providerPricingPlanCode`, and the same reason. */
    providerSubscriptionCode: text('provider_subscription_code'),
    currentPeriodStart: timestamp('current_period_start', { withTimezone: true }),
    currentPeriodEnd: timestamp('current_period_end', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [index('subscriptions_org_idx').on(t.orgId, t.status)],
);

/**
 * Payment providers redeliver webhooks. Inserting the event id here is what
 * makes handling idempotent: a duplicate insert conflicts and the handler
 * stops. `provider` is free text rather than an enum for the same reason the
 * two columns above are provider-neutral: no provider is chosen yet.
 */
export const processedWebhookEvents = pgTable('processed_webhook_events', {
  id: primaryId(),
  provider: text('provider').notNull(),
  eventId: text('event_id').notNull(),
  processedAt: timestamp('processed_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [unique('processed_webhook_events_provider_event_unique').on(t.provider, t.eventId)]);
