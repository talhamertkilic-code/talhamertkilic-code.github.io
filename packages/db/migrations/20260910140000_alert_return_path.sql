-- The button was a lie.
--
-- Every alert we push carries "✅ Üstlendim", and until now nothing on our side
-- read button presses: `parseAckCallback` and `acknowledgementBroadcast` were
-- written and tested and called by nobody, and no code path ever wrote
-- `acknowledged_at`. So a p1 repeated every five minutes forever, the button did
-- nothing when pressed, and the only way to stop it was to mute the chat - which
-- packages/alerts itself names as the failure worse than having no alerts at all.
-- We had built the thing that trains an operator to ignore us.
--
-- The same gap runs the other way. `resolveAlert` closes an alert when a silent
-- source starts publishing again, and nobody is told. An operator who got twelve
-- messages about Resmî Gazete and then nothing cannot tell "fixed" from "the
-- alerting died too", so the ending has to be sent as deliberately as the start.

--------------------------------------------------------------------------------
-- 1. Taking an alert
--------------------------------------------------------------------------------
-- Returns whether this call was the one that did it. Alerts go to several
-- phones, so two operators can press within the same second; only the first
-- should produce a "X üstlendi" broadcast, and the second should be told it is
-- already taken rather than silently ignored.
--
-- The output columns are named apart from the table's own (`alert_message_tr`,
-- not `message_tr`) because a SQL function's OUT parameters are substituted into
-- its body, and a name shared with a column there is an ambiguity error at
-- creation time rather than a runtime surprise.

CREATE OR REPLACE FUNCTION app.acknowledge_alert(
  p_alert_id uuid,
  p_by       text
) RETURNS TABLE (did_acknowledge boolean, alert_message_tr text)
LANGUAGE sql
SET search_path = ''
AS $$
  WITH taken AS (
    UPDATE public.operator_alerts
       SET acknowledged_at = now(),
           acknowledged_by = p_by,
           status          = 'acknowledged',
           updated_at      = now()
     WHERE id = p_alert_id
       AND acknowledged_at IS NULL
       AND resolved_at IS NULL
    RETURNING message_tr
  )
  SELECT true, taken.message_tr FROM taken
  UNION ALL
  -- Already taken, or already resolved. The row is still returned so the presser
  -- gets told which, instead of a button that does nothing twice.
  SELECT false, a.message_tr
    FROM public.operator_alerts a
   WHERE a.id = p_alert_id
     AND NOT EXISTS (SELECT 1 FROM taken);
$$;

COMMENT ON FUNCTION app.acknowledge_alert(uuid, text) IS
  'Bir alarmı üstlen. Tekrar bildirimleri durur. did_acknowledge=false ise alarm zaten üstlenilmiş ya da kapanmıştır.';

REVOKE ALL ON FUNCTION app.acknowledge_alert(uuid, text) FROM PUBLIC;

--------------------------------------------------------------------------------
-- 2. Closing the loop
--------------------------------------------------------------------------------
-- Which resolved alerts still owe somebody an ending.

ALTER TABLE operator_alerts ADD COLUMN resolution_announced_at timestamptz;

COMMENT ON COLUMN operator_alerts.resolution_announced_at IS
  'Kapanışın operatöre bildirildiği an. NULL ve resolved_at dolu ise bildirim borcu var demektir.';

-- `notification_count > 0` is the whole condition that makes this quiet. The
-- silence check calls resolveAlert for every healthy source on every pass, so
-- most closures are of alerts that were never sent to anyone; announcing those
-- would be a stream of good news about problems nobody had heard of.
--
-- Claims and returns in one statement: the row is marked announced before the
-- message goes out, so a crash between the two loses one closing notice rather
-- than repeating it every two minutes until someone mutes the chat. For the end
-- of an alert that is the right way to fail - the alert itself is the part that
-- must never be lost, and it repeats until acknowledged.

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
      ORDER BY c.resolved_at
      LIMIT p_limit
      FOR UPDATE SKIP LOCKED
   )
  RETURNING
    a.id,
    a.message_tr,
    -- Most of these close themselves; saying so is more honest than naming a
    -- person who did nothing.
    COALESCE(a.acknowledged_by, 'sistem'),
    GREATEST(0, floor(EXTRACT(epoch FROM a.resolved_at - a.first_seen_at) / 60))::int;
$$;

COMMENT ON FUNCTION app.claim_resolved_alerts(integer) IS
  'Kapanışı henüz duyurulmamış, daha önce gönderilmiş alarmlar. Duyuru borcunu tek ifadede üstlenir.';

REVOKE ALL ON FUNCTION app.claim_resolved_alerts(integer) FROM PUBLIC;

CREATE INDEX operator_alerts_unannounced_resolution_idx
  ON operator_alerts (resolved_at)
  WHERE resolved_at IS NOT NULL AND resolution_announced_at IS NULL;

--------------------------------------------------------------------------------
-- 3. A NOT NULL trap in record_alert_notified
--------------------------------------------------------------------------------
-- `array_agg` over an empty set returns NULL, and `channels_notified` is NOT
-- NULL. Called with an empty channel list on an alert that has never been sent,
-- the function violated its own table's constraint. Today's only caller checks
-- first, which is exactly why this would have waited for a second caller written
-- by someone who reasonably assumed a database function defends itself.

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
         channels_notified = coalesce(
           (
             SELECT array_agg(DISTINCT c)
             FROM unnest(coalesce(channels_notified, '{}') || coalesce(p_channels, '{}')) AS c
           ),
           '{}'
         ),
         updated_at = now()
   WHERE id = p_alert_id;
$$;

REVOKE ALL ON FUNCTION app.record_alert_notified(uuid, text[]) FROM PUBLIC;
