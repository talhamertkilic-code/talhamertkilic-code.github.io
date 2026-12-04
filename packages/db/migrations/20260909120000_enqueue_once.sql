-- Do not write a job the queue is already holding.
--
-- Measured on this database, with nothing consuming the queues: 72 in-window
-- crawl messages for one source, written five minutes apart between 03:00 and
-- 08:55, plus 52 off-window probes, plus eighteen copies each of silence-check
-- and pending-drafts. The cron jobs fire on a clock; app.due_sources only stops
-- returning a source once the worker records the poll. While no worker runs,
-- nothing records anything, and the backlog grows for as long as the outage.
--
-- The handler now refuses a message older than its polling interval, so none of
-- that backlog would have been crawled. But a queue that grows without bound
-- during an outage is still wrong: it buries the alert about the outage, it makes
-- the archive that retention sweeps grow for no reason, and it turns "how far
-- behind are we" - a number an operator needs - into a number about how long the
-- worker has been down instead.
--
-- One pending copy of a given job is enough, because that copy carries exactly
-- the instruction a second copy would.

CREATE OR REPLACE FUNCTION app.enqueue_once(p_queue text, p_payload jsonb, p_delay integer DEFAULT 0)
RETURNS bigint
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_pending boolean;
BEGIN
  -- format('pgmq.q_%I', ...) would quote only the suffix and produce
  -- pgmq.q_"crawl", which is not the table. The whole identifier is built first,
  -- then quoted - the same trap the queue archive sweep hit.
  EXECUTE format('SELECT EXISTS (SELECT 1 FROM pgmq.%I WHERE message = $1)', 'q_' || p_queue)
    INTO v_pending
    USING p_payload;

  -- Includes messages currently invisible to readers, i.e. being worked on. That
  -- is deliberate: the work is in flight, and if it fails the next scheduled tick
  -- writes the job again a few minutes later.
  IF v_pending THEN
    RETURN NULL;
  END IF;

  -- Through app.enqueue, never pgmq.send: the personal-data guard on the payload
  -- is a red line and must not have a second way around it.
  RETURN app.enqueue(p_queue, p_payload, p_delay);
END;
$$;

COMMENT ON FUNCTION app.enqueue_once(text, jsonb, integer) IS
  'Enqueue unless an identical payload is already unread on that queue. Returns NULL when skipped. For jobs a scheduler repeats on a clock; a genuinely new unit of work should use app.enqueue.';

REVOKE ALL ON FUNCTION app.enqueue_once(text, jsonb, integer) FROM PUBLIC;

--------------------------------------------------------------------------------
-- The scheduled jobs that repeat on a clock
--------------------------------------------------------------------------------
-- Only these. app.enqueue stays the entry point for work created in response to
-- something happening once - a draft approved, a document extracted - where two
-- identical payloads mean two real jobs.
--
-- The guard is by exact payload, which is what makes it safe for
-- crawl-due-sources: the payload names the source and the tier, so a pending
-- pass for one source never suppresses another, and an in-window pass never
-- suppresses a probe.
--
-- bundle-digests is deliberately NOT changed. It fires only in the firm's chosen
-- digest hour, so it cannot pile up - and if it ever did, suppressing today's
-- digest because yesterday's was still queued would drop a day of client mail
-- rather than delay it.

SELECT cron.alter_job(
  jobid,
  command := $cmd$
    SELECT app.enqueue_once('crawl', jsonb_build_object('sourceId', source_id, 'tier', tier::text))
    FROM app.due_sources();
  $cmd$
) FROM cron.job WHERE jobname = 'crawl-due-sources';

SELECT cron.alter_job(
  jobid,
  command := $cmd$SELECT app.enqueue_once('notify', jsonb_build_object('job', 'pending-drafts'));$cmd$
) FROM cron.job WHERE jobname = 'notify-pending-drafts';

SELECT cron.alter_job(
  jobid,
  command := $cmd$SELECT app.enqueue_once('notify', jsonb_build_object('job', 'silence-check'));$cmd$
) FROM cron.job WHERE jobname = 'silence-check';

SELECT cron.alter_job(
  jobid,
  command := $cmd$SELECT app.enqueue_once('notify', jsonb_build_object('job', 'dsr-deadlines'));$cmd$
) FROM cron.job WHERE jobname = 'dsr-deadlines';

SELECT cron.alter_job(
  jobid,
  command := $cmd$SELECT app.enqueue_once('crawl', jsonb_build_object('job', 'learn-windows'));$cmd$
) FROM cron.job WHERE jobname = 'learn-publication-windows';

SELECT cron.alter_job(
  jobid,
  command := $cmd$SELECT app.enqueue_once('retention', jsonb_build_object('job', 'nightly'));$cmd$
) FROM cron.job WHERE jobname = 'retention-sweep';
