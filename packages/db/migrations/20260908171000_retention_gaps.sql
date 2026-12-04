-- The three policies the sweep reported as having no code behind them.
--
-- The gap detector earned its place on its first run. Each of these is a
-- different kind of wrong, and the honest fix differs for each.

--------------------------------------------------------------------------------
-- 1. pgmq_archive - a real dataset with no sweep. Implemented.
--------------------------------------------------------------------------------
-- pgmq archives processed messages rather than deleting them, which is why the
-- queue may only ever carry identifiers (red line #9): anything personal written
-- into a message outlives the row it came from. The archive still has to be
-- swept, or it grows without limit and sits outside the retention policy that
-- claims to cover it.
--
-- The table names are per queue (pgmq.a_<queue>), so this loops rather than
-- naming them - a queue added later is swept without anyone remembering to.

CREATE OR REPLACE FUNCTION app.purge_queue_archives(p_days integer, p_cap integer DEFAULT 20000)
RETURNS integer
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_queue   record;
  v_deleted integer := 0;
  v_batch   integer;
BEGIN
  FOR v_queue IN SELECT queue_name FROM pgmq.list_queues() LOOP
    EXECUTE format(
      'DELETE FROM pgmq.a_%I WHERE ctid IN (
         SELECT ctid FROM pgmq.a_%I WHERE archived_at < now() - make_interval(days => $1) LIMIT $2
       )',
      v_queue.queue_name, v_queue.queue_name
    ) USING p_days, p_cap - v_deleted;

    GET DIAGNOSTICS v_batch = ROW_COUNT;
    v_deleted := v_deleted + v_batch;

    -- The cap is shared across queues, so one busy queue cannot spend the whole
    -- budget and leave the others untouched night after night.
    EXIT WHEN v_deleted >= p_cap;
  END LOOP;

  RETURN v_deleted;
END;
$$;

CREATE OR REPLACE FUNCTION app.count_queue_archives(p_days integer)
RETURNS integer
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
  v_queue record;
  v_total integer := 0;
  v_n     integer;
BEGIN
  FOR v_queue IN SELECT queue_name FROM pgmq.list_queues() LOOP
    EXECUTE format(
      'SELECT count(*)::int FROM pgmq.a_%I WHERE archived_at < now() - make_interval(days => $1)',
      v_queue.queue_name
    ) INTO v_n USING p_days;
    v_total := v_total + v_n;
  END LOOP;

  RETURN v_total;
END;
$$;

--------------------------------------------------------------------------------
-- 2. recipients - superseded by a precise rule. Removed.
--------------------------------------------------------------------------------
-- 'recipients' said 180 days without saying 180 days from what, and a period
-- with no clock is not enforceable. `recipient_personal_data` replaces it and
-- names the two clocks that actually exist: the firm losing client delivery, and
-- the client opting out. Leaving both rows would mean two policies for one
-- dataset, and the sweep would report the vague one as unimplemented forever.

DELETE FROM retention_policies WHERE dataset = 'recipients';

--------------------------------------------------------------------------------
-- 3. security_logs - a policy for a table that does not exist. Removed.
--------------------------------------------------------------------------------
-- Seeded with the others in migration 0002, describing a retention period for
-- security logs the system has never written. That is the failure mode this
-- sweep exists to end, in its purest form: a compliance document listing a
-- control that is not there, and nothing to notice the difference.
--
-- Removed rather than faked. Security event logging is worth having - failed
-- authentications, tenant-scope violations, revoked grants - and when it is
-- built it arrives with its own policy row and its own sweep, in one commit.
-- A row promising to expire rows nobody writes is worse than no row: it makes
-- an audit report a control that does not exist.

DELETE FROM retention_policies WHERE dataset = 'security_logs';
