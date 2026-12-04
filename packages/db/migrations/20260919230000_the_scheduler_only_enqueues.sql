-- The scheduler only enqueues.
--
-- The sweep added minutes ago (20260919220000) put the whole job behind one
-- function call in the cron expression: `SELECT app.requeue_unsent_deliveries();`.
-- The guard suite refused it, and it was right to. Every other schedule in this
-- system names the rows in a function and enqueues them in the cron body, so
-- that what the scheduler does is visible in the schedule itself - the rule
-- exists because logic inside a cron expression cannot be unit tested and does
-- not show up in a diff anybody reviews.
--
-- Same sweep, same behaviour, house shape: `app.unsent_deliveries` answers with
-- the deliveries whose send message was never written, and the schedule writes
-- them. `app.enqueue_once` still refuses a second message for a delivery whose
-- message is already in the queue.

DROP FUNCTION app.requeue_unsent_deliveries(interval, integer);

-- Deliveries left without a send message: bundling wrote the row and the worker
-- stopped before it wrote the message. Their items are already `bundled`, so no
-- later bundling pass sees them either.
CREATE FUNCTION app.unsent_deliveries(
  p_older interval DEFAULT interval '15 minutes',
  p_limit integer DEFAULT 200
)
RETURNS TABLE (id uuid, org_id uuid)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT d.id, d.org_id
    FROM public.deliveries d
   WHERE d.status = 'pending'
     AND d.queued_at < now() - p_older
   ORDER BY d.queued_at
   LIMIT p_limit;
$$;

COMMENT ON FUNCTION app.unsent_deliveries(interval, integer) IS
  'Kuyruğa yazılamadan kalmış gönderimler: satırı yazıldı ama mesajı yazılamadan işçi durdu. Onaylanmış müvekkil e-postası sessizce beklemesin diye onar dakikada bir yeniden kuyruğa konur.';

REVOKE ALL ON FUNCTION app.unsent_deliveries(interval, integer) FROM PUBLIC;

SELECT cron.unschedule('requeue-unsent-deliveries');

SELECT cron.schedule(
  'requeue-unsent-deliveries', '*/10 * * * *',
  $cron$
    SELECT app.enqueue_once('deliver', jsonb_build_object('orgId', org_id::text, 'deliveryId', id::text))
      FROM app.unsent_deliveries();
  $cron$
);
