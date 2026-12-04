-- format('pgmq.a_%I', name) builds pgmq.a_"crawl", which is not an identifier.
--
-- %I quotes what it is given, so the prefix has to be part of the value rather
-- than part of the template: format('pgmq.%I', 'a_' || name) gives pgmq.a_crawl.
-- The previous version parsed fine and failed at execution with a message about
-- opening a table, which names neither the function nor the reason.
--
-- Archive tables are pgmq.a_<queue>, confirmed against the live database rather
-- than assumed from the extension's documentation.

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
      'DELETE FROM pgmq.%I WHERE ctid IN (
         SELECT ctid FROM pgmq.%I WHERE archived_at < now() - make_interval(days => $1) LIMIT $2
       )',
      'a_' || v_queue.queue_name, 'a_' || v_queue.queue_name
    ) USING p_days, greatest(p_cap - v_deleted, 0);

    GET DIAGNOSTICS v_batch = ROW_COUNT;
    v_deleted := v_deleted + v_batch;

    -- The cap is shared, so one busy queue cannot spend the whole budget and
    -- leave the others untouched night after night.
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
      'SELECT count(*)::int FROM pgmq.%I WHERE archived_at < now() - make_interval(days => $1)',
      'a_' || v_queue.queue_name
    ) INTO v_n USING p_days;
    v_total := v_total + v_n;
  END LOOP;

  RETURN v_total;
END;
$$;
