-- The payment provider is not decided yet, so its name does not belong in the schema.
--
-- `0000_initial.sql` named two columns after iyzico specifically -
-- `plans.iyzico_pricing_plan_code` and `subscriptions.iyzico_subscription_code` -
-- from a moment when iyzico looked like the obvious choice. It was never more
-- than a name: no route, no worker job and no webhook handler has ever read or
-- written either column (grepped the whole repo, checked the live rows - both
-- are null on every one of the three plans and seventeen subscriptions that
-- exist today), and the go-live checklist has always carried both candidates -
-- "Ödeme (PayTR / iyzico)" - with the decision deferred until after the product
-- is seen working live.
--
-- The user asked directly (2026-09-27) whether the system was built around
-- iyzico and would need fixing if the choice becomes PayTR. The honest answer
-- was that a payment integration was never built at all - what existed was this
-- one provider's name sitting on two columns nothing used - and that is worth
-- fixing regardless of which provider is chosen later, because a schema that
-- names a vendor is a schema whose next reader assumes a decision was made.
--
-- `processed_webhook_events.provider` already got this right on 2026-09-08: a
-- free-text column, so today's webhook sender can be PayTR, iyzico, or the one
-- after that without a migration. These two columns now match it.

ALTER TABLE plans RENAME COLUMN iyzico_pricing_plan_code TO provider_pricing_plan_code;
ALTER TABLE subscriptions RENAME COLUMN iyzico_subscription_code TO provider_subscription_code;

COMMENT ON COLUMN plans.provider_pricing_plan_code IS
  'Ödeme sağlayıcısındaki plan referansı. Sağlayıcı henüz seçilmedi (PayTR ya da iyzico); seçildiğinde o sağlayıcının kodu buraya yazılır. processed_webhook_events.provider ile aynı satırda hangi sağlayıcı olduğu ayrıca durur.';

COMMENT ON COLUMN subscriptions.provider_subscription_code IS
  'Ödeme sağlayıcısındaki abonelik referansı. Sağlayıcı henüz seçilmedi; bkz. plans.provider_pricing_plan_code.';
