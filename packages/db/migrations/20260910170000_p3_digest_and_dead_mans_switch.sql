-- Two alerting legs that were described everywhere and built nowhere.
--
-- p3 had no delivery path at all. `decideSend` refuses to push one - it is
-- explicitly not worth interrupting anyone for - and nothing collected them
-- either, so every p3 was computed, written here, and delivered to nobody. Two
-- real producers were feeding it: the retention sweep hitting its cap, and the
-- alert packages/fetcher raises when a source falls back to a degraded route,
-- whose own comment says we still need to know today. `ALERT_DIGEST_EMAIL` named
-- the missing channel in .env.example for days without any code reading it.
--
-- The digest goes over Telegram rather than email, which is why that variable
-- disappears rather than getting filled in. Mail from us is deliberately off
-- (the available relay moved personal data abroad), Telegram is already the
-- chosen operator channel, and an alerting path that depends on our own mail
-- server is one that goes quiet exactly when the mail server is the problem.

-- 06:00 UTC, i.e. 09:00 in Istanbul: the start of a working day, and far from
-- the 03:20/03:40 maintenance window whose results it most often reports.
SELECT cron.schedule(
  'alert-digest', '0 6 * * *',
  $cron$ SELECT app.enqueue_once('notify', jsonb_build_object('job', 'alert-digest')); $cron$
);

--------------------------------------------------------------------------------
-- p3 closures are not news
--------------------------------------------------------------------------------
-- The resolution broadcast exists so an operator who was told about a problem
-- also hears it ended. A p3 was never pushed to anybody - it appeared in a
-- digest - so announcing its closure would interrupt for the end of something
-- that was explicitly not worth interrupting for at the start.
--
-- Recording the digest send still matters, so `record_alert_notified` runs for
-- p3 as it does for everything else; the table should say what went out. This
-- excludes p3 here instead, where the interruption would happen.

CREATE OR REPLACE FUNCTION app.claim_resolved_alerts(p_limit integer DEFAULT 20)
RETURNS TABLE (
  alert_id          uuid,
  alert_message_tr  text,
  closed_by         text,
  duration_minutes  integer
)
LANGUAGE sql
SET search_path = ''
AS $$
  UPDATE public.operator_alerts a
     SET resolution_announced_at = now(),
         updated_at = now()
   WHERE a.id IN (
     SELECT c.id
       FROM public.operator_alerts c
      WHERE c.resolved_at IS NOT NULL
        AND c.resolution_announced_at IS NULL
        AND c.notification_count > 0
        AND c.severity <> 'p3'
      ORDER BY c.resolved_at
      LIMIT p_limit
      FOR UPDATE SKIP LOCKED
   )
  RETURNING
    a.id,
    a.message_tr,
    COALESCE(a.acknowledged_by, 'sistem'),
    GREATEST(0, floor(EXTRACT(epoch FROM a.resolved_at - a.first_seen_at) / 60))::int;
$$;

REVOKE ALL ON FUNCTION app.claim_resolved_alerts(integer) FROM PUBLIC;
