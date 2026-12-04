-- The alert channel was never connected.
--
-- `packages/alerts` has existed for days: severity formatting written to be read
-- at 3am on a lock screen, a repeat schedule that widens over time, an
-- acknowledgement keyboard, broadcast on resolve, all of it under test. Nothing
-- in the worker or the API ever imported it. `app.raise_alert` wrote rows to
-- `operator_alerts` and no code ever read them.
--
-- So the thing whose job is to tell us everything else broke was itself
-- unconnected - and it would have failed in the quietest way there is, by
-- appearing to work: rows accumulate, the table looks healthy, and nobody is
-- ever told anything.
--
-- What was missing in the schema is the state the send decision needs.
-- `decideSend` asks how many times this alert has already gone out and when the
-- last one was; `channels_notified` records which chats got it but not when or
-- how often.

ALTER TABLE operator_alerts
  ADD COLUMN last_notified_at timestamptz,
  ADD COLUMN notification_count integer NOT NULL DEFAULT 0;

COMMENT ON COLUMN operator_alerts.last_notified_at IS
  'Bu alarmın en son ne zaman operatöre gönderildiği. Tekrar aralığı buradan hesaplanır; NULL = hiç gönderilmedi.';
COMMENT ON COLUMN operator_alerts.notification_count IS
  'Kaç kez gönderildiği. p1 tekrar aralığı zamanla genişler: ilk yarım saat 5 dakikada bir, sonra 10, sonra 30.';

-- The index the sender reads: open alerts, oldest first. Partial, because a
-- resolved alert is never a candidate and the table keeps them for a year.
CREATE INDEX operator_alerts_pending_notification_idx
  ON operator_alerts (severity, last_notified_at NULLS FIRST)
  WHERE resolved_at IS NULL;

--------------------------------------------------------------------------------
-- Recording a send
--------------------------------------------------------------------------------
-- One statement, so a crash between "sent" and "recorded" cannot repeat an alert
-- forever. The count and the timestamp move together with the channel list.

CREATE OR REPLACE FUNCTION app.record_alert_notified(
  p_alert_id uuid,
  p_channels text[]
) RETURNS void
LANGUAGE sql
SET search_path = ''
AS $$
  UPDATE public.operator_alerts
     SET last_notified_at = now(),
         notification_count = notification_count + 1,
         channels_notified = (
           SELECT array_agg(DISTINCT c)
           FROM unnest(coalesce(channels_notified, '{}') || coalesce(p_channels, '{}')) AS c
         ),
         updated_at = now()
   WHERE id = p_alert_id;
$$;

REVOKE ALL ON FUNCTION app.record_alert_notified(uuid, text[]) FROM PUBLIC;

--------------------------------------------------------------------------------
-- The tick
--------------------------------------------------------------------------------
-- Every two minutes. A p1 whose repeat interval is five minutes needs a tick
-- finer than the interval, or the first repeat lands ten minutes late - and the
-- first hour is when the publication window is usually still open and the problem
-- is still cheap to fix.
--
-- Through app.enqueue_once, like every other clock-driven job: a worker outage
-- must not leave a thousand identical alert jobs to run on recovery.

SELECT cron.schedule(
  'push-operator-alerts', '*/2 * * * *',
  $cron$ SELECT app.enqueue_once('notify', jsonb_build_object('job', 'operator-alerts')); $cron$
);
