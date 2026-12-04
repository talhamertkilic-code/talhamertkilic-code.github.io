-- The trial-expiry job was written straight into the cron entry. That is the
-- one thing the scheduler is not allowed to do.
--
-- `delivery-guards.test.ts` asserts that every cron entry does nothing but
-- enqueue, for the reason migration 20260908120500 gives: logic inside a cron
-- expression cannot be tested, does not appear in a diff anyone reviews, and
-- fails without telling anybody. A one-line UPDATE feels harmless enough to be
-- the exception, which is exactly how a rule like that stops being one.
--
-- So the statement moves to a handler on the notify queue and the schedule goes
-- back to enqueueing. Worth saying what this job is *not* for: entitlements
-- already expire correctly without it, because org_has_entitlement checks the
-- period end rather than the status alone. This only keeps the stored status
-- honest for anyone reading the table - ops:status, and whatever admin screen
-- comes later.

SELECT cron.unschedule('expire-lapsed-trials');

SELECT cron.schedule(
  'expire-lapsed-trials', '25 * * * *',
  $cron$ SELECT app.enqueue_once('notify', jsonb_build_object('job', 'expire-trials')); $cron$
);
