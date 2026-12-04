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
  /** iyzico pricing-plan reference, filled once the plan exists there too. */
  iyzicoPricingPlanCode: text('iyzico_pricing_plan_code'),
  isActive: boolean('is_active').notNull().default(true),
  ...timestamps,
});

/**
 * One limit of one plan. `value` is a tagged union (see EntitlementKey /
 * EntitlementValue in @mr/core); a numeric value of null means unlimited, which
 * is how "not yet decided" is encoded.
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
    iyzicoSubscriptionCode: text('iyzico_subscription_code'),
    currentPeriodStart: timestamp('current_period_start', { withTimezone: true }),
    currentPeriodEnd: timestamp('current_period_end', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [index('subscriptions_org_idx').on(t.orgId, t.status)],
);

/**
 * Usage measured against entitlements. `period` is the bucket key: `2026-09-08`
 * for daily limits, `2026-09` for monthly, `all` for lifetime counts such as the
 * number of stored recipients.
 */
export const usageCounters = pgTable(
  'usage_counters',
  {
    id: primaryId(),
    orgId: orgIdColumn().references(() => organizations.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    period: text('period').notNull(),
    value: integer('value').notNull().default(0),
    ...timestamps,
  },
  (t) => [unique('usage_counters_org_key_period_unique').on(t.orgId, t.key, t.period)],
);

/**
 * iyzico redelivers webhooks. Inserting the event id here is what makes handling
 * idempotent: a duplicate insert conflicts and the handler stops.
 */
export const processedWebhookEvents = pgTable('processed_webhook_events', {
  id: primaryId(),
  provider: text('provider').notNull(),
  eventId: text('event_id').notNull(),
  processedAt: timestamp('processed_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [unique('processed_webhook_events_provider_event_unique').on(t.provider, t.eventId)]);
