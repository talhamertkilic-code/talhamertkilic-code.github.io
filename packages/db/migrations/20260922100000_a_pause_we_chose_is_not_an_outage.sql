-- A pause we chose is not an outage (2026-09-22).
--
-- While PAID_WORK_PAUSED is set the crawl handler takes every job and fetches
-- nothing, on purpose: crawling calls a model, and nothing that costs money runs
-- before launch. Twelve hours later the watchman's third question - "nothing
-- fetched" - fires, and from then on every night: 23:32 on 2026-09-21 was a P1
-- to the operators' phone about a decision they had made themselves. An alarm
-- that is known to be wrong every night is the alarm that gets muted, and the
-- night it is right it is muted too.
--
-- The watchman cannot read the worker's environment, but the worker says whether
-- paid work is paused with every heartbeat (worker_heartbeats.detail,
-- 20260921130000). So the third finding stays quiet when that is what the
-- workers say - and only when every worker alive right now says it:
--
--   - A pause reported by a worker that has since gone silent says nothing about
--     now. That worker is finding 1; if it comes back without the pause and
--     still fetches nothing, this finding has to speak again.
--   - No live worker at all means no pause is known, and the finding stands.
--   - Two live workers that disagree (a restart with a changed setting) means
--     one of them is supposed to be fetching, and the finding stands.
--
-- Findings 1, 2, 4 and 5 are unchanged. Body taken from 20260919220000.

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
  --    outage looks like from the outside. Unless every live worker says paid
  --    work is paused: then fetching nothing is the decision, not the fault.
  --    bool_and over no rows is NULL, so no live worker means no known pause.
  SELECT 'Hiçbir kaynaktan ' ||
         CASE WHEN last_hours IS NULL THEN 'hiç istek yapılmamış'
              ELSE last_hours::text || ' saattir istek yapılmadı' END || '.'
    FROM (
      SELECT (extract(epoch FROM now() - max(attempted_at)) / 3600)::int AS last_hours
        FROM public.fetch_attempts
    ) f
   WHERE (f.last_hours IS NULL OR f.last_hours > 12)
     AND NOT coalesce((
       SELECT bool_and(hb.detail @> '{"paidWorkPaused": true}'::jsonb)
         FROM public.worker_heartbeats hb
        WHERE hb.last_seen_at > now() - interval '20 minutes'
          AND hb.detail <> '{}'::jsonb
     ), false)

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

COMMENT ON FUNCTION app.watchdog_findings() IS
  'Sistem çalışmıyorsa nedenini cümle cümle söyler; çalışıyorsa hiçbir satır döndürmez. İşçinin sözüne tek bir yerde bakar: şu an canlı olan her işçi veri çekiminin bilerek durdurulduğunu söylüyorsa "hiç istek yok" arıza sayılmaz. Susmuş bir işçinin sözü geçmez.';
