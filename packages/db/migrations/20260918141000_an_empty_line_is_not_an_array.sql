-- `v_lines || ''` is an array literal, not an empty line.
--
-- Postgres reads the right side of `text[] || ''` as another array and refuses:
-- "malformed array literal". The blank separators between sections looked like
-- the most ordinary lines in the function and were the only ones that could not
-- work. Caught by running the report rather than by reading it.

CREATE OR REPLACE FUNCTION app.operations_digest()
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_findings text[];
  v_lines    text[] := ARRAY[]::text[];
  v_row      record;
  v_attempts int;
  v_failures int;
  v_docs     int;
  v_summ     int;
  v_last     timestamptz;
  v_quiet    text[];
  v_failing  text[];
  v_never    text[];
BEGIN
  SELECT array_agg(finding) INTO v_findings FROM app.watchdog_findings();

  SELECT
    count(*) FILTER (WHERE true)::int,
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

  v_lines := v_lines || (
    CASE WHEN v_findings IS NULL OR array_length(v_findings, 1) = 0
         THEN '🟢 Mevzudar — günlük rapor'
         ELSE '🔴 Mevzudar — günlük rapor (SİSTEM ÇALIŞMIYOR)' END);
  v_lines := v_lines || ''::text;

  IF v_findings IS NOT NULL AND array_length(v_findings, 1) > 0 THEN
    v_lines := v_lines || array_to_string(v_findings, chr(10))::text;
    v_lines := v_lines || ''::text;
  END IF;

  v_lines := v_lines || ('Son 24 saat: ' || coalesce(v_attempts, 0)::text || ' istek'
    || CASE WHEN coalesce(v_failures, 0) > 0
            THEN ' (' || v_failures::text || ' hatalı)' ELSE ' (hatasız)' END
    || ', ' || coalesce(v_docs, 0)::text || ' belge, ' || coalesce(v_summ, 0)::text || ' özet');

  v_lines := v_lines || ('Son tarama: ' || coalesce(
    to_char(v_last AT TIME ZONE 'Europe/Istanbul', 'DD.MM HH24:MI'), 'hiç'));

  -- The three things worth naming, and nothing else.
  SELECT array_agg(s.key ORDER BY s.key) INTO v_failing
    FROM public.sources s
   WHERE s.status = 'active'
     AND EXISTS (SELECT 1 FROM public.fetch_attempts f
                  WHERE f.source_id = s.id
                    AND f.attempted_at > now() - interval '24 hours'
                    AND (f.http_status >= 400
                         OR (f.failure_kind IS NOT NULL AND f.failure_kind <> 'empty_parse')));

  SELECT array_agg(s.key ORDER BY s.key) INTO v_quiet
    FROM public.sources s
   WHERE s.status = 'active'
     AND EXISTS (SELECT 1 FROM public.fetch_attempts f WHERE f.source_id = s.id)
     AND NOT EXISTS (SELECT 1 FROM public.documents d
                      WHERE d.source_id = s.id AND d.created_at > now() - interval '7 days');

  SELECT array_agg(s.key ORDER BY s.key) INTO v_never
    FROM public.sources s
   WHERE s.status = 'active'
     AND NOT EXISTS (SELECT 1 FROM public.fetch_attempts f WHERE f.source_id = s.id);

  IF v_failing IS NOT NULL THEN
    v_lines := v_lines || ''::text;
    v_lines := v_lines || ('⚠ Hata veren: ' || array_to_string(v_failing, ', '));
  END IF;

  IF v_quiet IS NOT NULL THEN
    v_lines := v_lines || ''::text;
    -- The failure that looks like health: fetched on schedule, 200 every time,
    -- and nothing kept. A silently broken parser looks exactly like this.
    v_lines := v_lines || ('🤐 7 gündür belge üretmeyen: ' || array_to_string(v_quiet, ', '));
  END IF;

  IF v_never IS NOT NULL THEN
    v_lines := v_lines || ''::text;
    v_lines := v_lines || ('⚪ Hiç okunmamış: ' || array_to_string(v_never, ', '));
  END IF;

  -- Open alarms nobody has taken.
  FOR v_row IN
    SELECT severity::text AS severity, left(message_tr, 110) AS message_tr
      FROM public.operator_alerts
     WHERE status = 'open' AND acknowledged_at IS NULL
     ORDER BY severity, first_seen_at DESC LIMIT 5
  LOOP
    IF v_row.severity IS NOT NULL THEN
      v_lines := v_lines || ('• ' || upper(v_row.severity) || ' ' || v_row.message_tr);
    END IF;
  END LOOP;

  v_lines := v_lines || ''::text;
  v_lines := v_lines || 'Ayrıntı: /durum · /kaynaklar';

  RETURN array_to_string(v_lines, chr(10));
END;
$$;


REVOKE ALL ON FUNCTION app.operations_digest() FROM PUBLIC;
