-- An approved letter does not sit in a drawer.
--
-- Two ways a client's email can stop without anybody hearing about it. Both
-- found reading the weekly rhythm (2026-09-19), and both are worse on that
-- rhythm than on the daily one, because a week of silence from a firm that
-- writes weekly looks exactly like a quiet week.
--
--   1. Bundling writes the delivery row and then enqueues the send. Between
--      those two statements the worker can stop - a restart, a deploy, the
--      power - and what is left is a delivery nobody will ever send: its items
--      are already marked `bundled`, so the next bundling pass does not pick
--      them up either. Nothing failed, so nothing is retried and nothing is
--      alerted; the client simply never hears about work their lawyer approved.
--
--      `app.requeue_unsent_deliveries` writes the missing message. Sending is
--      still decided by `app.claim_delivery_for_sending`, so a second message
--      for a delivery already in flight loses the claim rather than sending a
--      second copy, and `app.enqueue_once` will not write a message for a
--      delivery whose message is already in the queue.
--
--   2. Nothing watches for approved letters that have not left. The watchman
--      checks the workers, the queues and the crawler - all of them ours -
--      while the thing the product promises is the letter. So two findings:
--      approved items still waiting long after the firm's own rhythm, and a
--      send claimed but never finished.
--
--      The first counts only firms with a mailbox connected. A firm that
--      approves work before connecting one is mid-onboarding, not broken, and
--      an operator trained to ignore this note is worse than no note at all.

--------------------------------------------------------------------------------
-- 1. The missing message
--------------------------------------------------------------------------------

CREATE FUNCTION app.requeue_unsent_deliveries(
  p_older interval DEFAULT interval '15 minutes',
  p_limit integer DEFAULT 200
)
RETURNS integer
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_count integer := 0;
  v_row   record;
BEGIN
  FOR v_row IN
    SELECT d.id, d.org_id
      FROM public.deliveries d
     WHERE d.status = 'pending'
       AND d.queued_at < now() - p_older
     ORDER BY d.queued_at
     LIMIT p_limit
  LOOP
    -- Ids only, through the guard, like every other enqueue (red line #9).
    IF app.enqueue_once(
         'deliver',
         jsonb_build_object('orgId', v_row.org_id::text, 'deliveryId', v_row.id::text)
       ) IS NOT NULL THEN
      v_count := v_count + 1;
    END IF;
  END LOOP;
  RETURN v_count;
END;
$$;

COMMENT ON FUNCTION app.requeue_unsent_deliveries(interval, integer) IS
  'Kuyruğa yazılamadan kalmış gönderimleri yeniden kuyruğa koyar. Onaylanmış bir müvekkil e-postasının sessizce beklemesini engeller; kuyrukta mesajı olan gönderim ikinci kez yazılmaz.';

REVOKE ALL ON FUNCTION app.requeue_unsent_deliveries(interval, integer) FROM PUBLIC;

SELECT cron.schedule(
  'requeue-unsent-deliveries', '*/10 * * * *',
  $cron$ SELECT app.requeue_unsent_deliveries(); $cron$
);

--------------------------------------------------------------------------------
-- 2. The watchman hears about the letter too
--------------------------------------------------------------------------------
-- Body generated from pg_get_functiondef; findings 1-3 are unchanged.

CREATE OR REPLACE FUNCTION app.watchdog_findings()
 RETURNS TABLE(finding text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  -- 1. The workers.
  SELECT 'İşçi ' || h.role || ' ' ||
         CASE WHEN age_minutes < 120 THEN age_minutes::text || ' dakikadır'
              ELSE (age_minutes / 60)::text || ' saattir' END ||
         ' haber vermiyor.'
    FROM (
      SELECT role, (extract(epoch FROM now() - max(last_seen_at)) / 60)::int AS age_minutes
        FROM public.worker_heartbeats GROUP BY role
    ) h
   WHERE h.age_minutes > 20

  UNION ALL

  -- 2. The queues. pgmq keeps the enqueue time, so a message nobody has taken
  --    is measurable without the worker's cooperation.
  SELECT 'Kuyruk ' || q.queue_name || ': ' || q.waiting::text || ' mesaj bekliyor, ' ||
         'en eskisi ' ||
         CASE WHEN q.oldest_minutes < 120 THEN q.oldest_minutes::text || ' dakika'
              ELSE (q.oldest_minutes / 60)::text || ' saat' END || ' önce girdi.'
    FROM (
      SELECT m.queue_name,
             count(*)::int AS waiting,
             (extract(epoch FROM now() - min(m.enqueued_at)) / 60)::int AS oldest_minutes
        FROM (
          SELECT 'crawl'::text     AS queue_name, enqueued_at FROM pgmq.q_crawl
          UNION ALL SELECT 'classify',  enqueued_at FROM pgmq.q_classify
          UNION ALL SELECT 'extract',   enqueued_at FROM pgmq.q_extract
          UNION ALL SELECT 'summarise', enqueued_at FROM pgmq.q_summarise
          UNION ALL SELECT 'fanout',    enqueued_at FROM pgmq.q_fanout
          UNION ALL SELECT 'deliver',   enqueued_at FROM pgmq.q_deliver
          UNION ALL SELECT 'notify',    enqueued_at FROM pgmq.q_notify
          UNION ALL SELECT 'retention', enqueued_at FROM pgmq.q_retention
        ) m
       GROUP BY m.queue_name
      HAVING (extract(epoch FROM now() - min(m.enqueued_at)) / 60)::int > 60
    ) q

  UNION ALL

  -- 3. Nothing fetched. Not a per-source silence check - that one exists and is
  --    good - but the whole crawler producing nothing at all, which is what an
  --    outage looks like from the outside.
  SELECT 'Hiçbir kaynaktan ' ||
         CASE WHEN last_hours IS NULL THEN 'hiç istek yapılmamış'
              ELSE last_hours::text || ' saattir istek yapılmadı' END || '.'
    FROM (
      SELECT (extract(epoch FROM now() - max(attempted_at)) / 3600)::int AS last_hours
        FROM public.fetch_attempts
    ) f
   WHERE f.last_hours IS NULL OR f.last_hours > 12

  UNION ALL

  -- 4. Approved client letters that have not left, at firms that have a mailbox
  --    connected. Measured against each firm's own rhythm: an evening digest is
  --    late after a day and a half, a weekly compilation after eight days.
  SELECT 'Onaylanmış müvekkil e-postası gitmiyor: ' || w.items::text || ' kalem, ' ||
         w.firms::text || ' büroda, en eskisi ' ||
         CASE WHEN w.oldest_hours < 48 THEN w.oldest_hours::text || ' saattir'
              ELSE (w.oldest_hours / 24)::text || ' gündür' END || ' bekliyor.'
    FROM (
      SELECT count(*)::int AS items,
             count(DISTINCT di.org_id)::int AS firms,
             (extract(epoch FROM now() - min(di.created_at)) / 3600)::int AS oldest_hours
        FROM public.delivery_items di
        LEFT JOIN public.org_delivery_settings s ON s.org_id = di.org_id
       WHERE di.status = 'pending'
         AND di.created_at < now() - CASE
               WHEN coalesce(s.digest_cadence, 'daily') = 'weekly' THEN interval '8 days'
               ELSE interval '36 hours' END
         AND EXISTS (
           SELECT 1 FROM public.email_accounts ea
            WHERE ea.org_id = di.org_id AND ea.revoked_at IS NULL
         )
    ) w
   WHERE w.items > 0

  UNION ALL

  -- 5. A send claimed and never finished. Another message may take it back after
  --    ten minutes (app.claim_delivery_for_sending), so an hour in this state
  --    means no message is coming.
  SELECT 'Gönderim yarıda kalmış: ' || d.stuck::text || ' e-posta "gönderiliyor" ' ||
         'durumunda, en eskisi ' || (d.oldest_minutes / 60)::text || ' saattir.'
    FROM (
      SELECT count(*)::int AS stuck,
             (extract(epoch FROM now() - min(claimed_at)) / 60)::int AS oldest_minutes
        FROM public.deliveries
       WHERE status = 'sending' AND claimed_at < now() - interval '1 hour'
    ) d
   WHERE d.stuck > 0;
$function$;
