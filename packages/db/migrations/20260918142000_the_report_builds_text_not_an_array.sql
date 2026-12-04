-- The report builds text, not an array.
--
-- `text[] || 'bir cümle'` asks Postgres to read that sentence as an array
-- literal, and it refuses: "malformed array literal". Casting each append fixed
-- the first one and the next line had the same bug, which is the signal that the
-- shape was wrong rather than the line. A text accumulator and one newline
-- helper removes the whole class.
--
-- Worth the third migration in an hour: every line of this function is a line
-- somebody reads at 8am, and a report that throws is a report that silently
-- never arrives.

CREATE OR REPLACE FUNCTION app.operations_digest()
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_out      text := '';
  v_findings text;
  v_row      record;
  v_attempts int;
  v_failures int;
  v_docs     int;
  v_summ     int;
  v_last     timestamptz;
  v_quiet    text;
  v_failing  text;
  v_never    text;
BEGIN
  SELECT string_agg(finding, chr(10)) INTO v_findings FROM app.watchdog_findings();

  SELECT
    count(*)::int,
    count(*) FILTER (WHERE http_status >= 400
                        OR (failure_kind IS NOT NULL AND failure_kind <> 'empty_parse'))::int,
    max(attempted_at)
    INTO v_attempts, v_failures, v_last
    FROM public.fetch_attempts
   WHERE attempted_at > now() - interval '24 hours';

  SELECT count(*)::int INTO v_docs
    FROM public.documents WHERE created_at > now() - interval '24 hours';
  SELECT count(*)::int INTO v_summ
    FROM public.summaries WHERE created_at > now() - interval '24 hours';

  v_out := CASE WHEN v_findings IS NULL
                THEN '🟢 Mevzudar — günlük rapor'
                ELSE '🔴 Mevzudar — günlük rapor (SİSTEM ÇALIŞMIYOR)' END;

  IF v_findings IS NOT NULL THEN
    v_out := v_out || chr(10) || chr(10) || v_findings;
  END IF;

  v_out := v_out || chr(10) || chr(10)
        || 'Son 24 saat: ' || coalesce(v_attempts, 0)::text || ' istek'
        || CASE WHEN coalesce(v_failures, 0) > 0
                THEN ' (' || v_failures::text || ' hatalı)' ELSE ' (hatasız)' END
        || ', ' || coalesce(v_docs, 0)::text || ' belge, ' || coalesce(v_summ, 0)::text || ' özet'
        || chr(10)
        || 'Son tarama: ' || coalesce(
             to_char(v_last AT TIME ZONE 'Europe/Istanbul', 'DD.MM HH24:MI'), 'hiç');

  -- The three things worth naming, and nothing else. Twenty-two green lines
  -- every morning is a message nobody finishes.
  SELECT string_agg(s.key, ', ' ORDER BY s.key) INTO v_failing
    FROM public.sources s
   WHERE s.status = 'active'
     AND EXISTS (SELECT 1 FROM public.fetch_attempts f
                  WHERE f.source_id = s.id
                    AND f.attempted_at > now() - interval '24 hours'
                    AND (f.http_status >= 400
                         OR (f.failure_kind IS NOT NULL AND f.failure_kind <> 'empty_parse')));

  SELECT string_agg(s.key, ', ' ORDER BY s.key) INTO v_quiet
    FROM public.sources s
   WHERE s.status = 'active'
     AND EXISTS (SELECT 1 FROM public.fetch_attempts f WHERE f.source_id = s.id)
     AND NOT EXISTS (SELECT 1 FROM public.documents d
                      WHERE d.source_id = s.id AND d.created_at > now() - interval '7 days');

  SELECT string_agg(s.key, ', ' ORDER BY s.key) INTO v_never
    FROM public.sources s
   WHERE s.status = 'active'
     AND NOT EXISTS (SELECT 1 FROM public.fetch_attempts f WHERE f.source_id = s.id);

  IF v_failing IS NOT NULL THEN
    v_out := v_out || chr(10) || chr(10) || '⚠ Hata veren: ' || v_failing;
  END IF;

  IF v_quiet IS NOT NULL THEN
    -- The failure that looks like health: fetched on schedule, 200 every time,
    -- and nothing kept. A silently broken parser looks exactly like this from
    -- the outside, and nothing else in the system would call it a fault.
    v_out := v_out || chr(10) || chr(10) || '🤐 7 gündür belge üretmeyen: ' || v_quiet;
  END IF;

  IF v_never IS NOT NULL THEN
    v_out := v_out || chr(10) || chr(10) || '⚪ Hiç okunmamış: ' || v_never;
  END IF;

  FOR v_row IN
    SELECT severity::text AS severity, left(message_tr, 110) AS message_tr
      FROM public.operator_alerts
     WHERE status = 'open' AND acknowledged_at IS NULL
     ORDER BY severity, first_seen_at DESC LIMIT 5
  LOOP
    v_out := v_out || chr(10) || '• ' || upper(v_row.severity) || ' ' || v_row.message_tr;
  END LOOP;

  v_out := v_out || chr(10) || chr(10) || 'Ayrıntı: /durum · /kaynaklar';

  RETURN v_out;
END;
$$;

REVOKE ALL ON FUNCTION app.operations_digest() FROM PUBLIC;
