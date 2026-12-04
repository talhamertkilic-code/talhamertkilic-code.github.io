-- A report every morning, whether or not anything is wrong.
--
-- The watchman only speaks when the system is broken, and that is correct for an
-- alarm - but it means a working system is indistinguishable from a silent one.
-- Eight days of nothing looked exactly like eight days of everything being fine,
-- and the person reading the channel had no way to tell which.
--
-- So: one message each morning saying what the robots did. Not an alarm - it is
-- the same message on a good day and a bad one, which is the point. A channel
-- that only ever carries bad news teaches you to dread it; a channel that says
-- "47 requests, 12 documents, everything read" teaches you what normal looks
-- like, and that is what makes the abnormal visible.
--
-- From the database, like the watchman and for the same reason: a report that
-- needs the worker cannot report that the worker is gone.

--------------------------------------------------------------------------------
-- One way out, so the watchman and the report do not each invent one
--------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.send_telegram(p_text text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_token text;
  v_chats text;
  v_chat  text;
BEGIN
  SELECT value INTO v_token FROM public.app_settings WHERE key = 'watchdog_telegram_bot_token';
  SELECT value INTO v_chats FROM public.app_settings WHERE key = 'watchdog_telegram_chat_ids';

  IF coalesce(length(v_token), 0) = 0 OR coalesce(length(v_chats), 0) = 0 THEN
    RETURN 'unconfigured';
  END IF;

  FOREACH v_chat IN ARRAY string_to_array(v_chats, ',')
  LOOP
    -- pg_net is asynchronous: the row goes to its queue and the extension's own
    -- background worker sends it. That worker is part of Postgres, so it is up
    -- whenever the database is - which is the whole reason this lives here.
    PERFORM net.http_post(
      url := 'https://api.telegram.org/bot' || v_token || '/sendMessage',
      body := jsonb_build_object('chat_id', trim(v_chat), 'text', p_text),
      headers := '{"Content-Type": "application/json"}'::jsonb
    );
  END LOOP;

  RETURN 'sent';
END;
$$;

REVOKE ALL ON FUNCTION app.send_telegram(text) FROM PUBLIC;

--------------------------------------------------------------------------------
-- What the robots did
--------------------------------------------------------------------------------
-- Written to be read on a lock screen over coffee: the verdict first, then the
-- numbers, then only the sources with something to say about them. A source
-- that was read and produced nothing is not listed - twenty-two green lines
-- every morning is a message nobody finishes.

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
  v_lines := v_lines || '';

  IF v_findings IS NOT NULL AND array_length(v_findings, 1) > 0 THEN
    v_lines := v_lines || array_to_string(v_findings, chr(10));
    v_lines := v_lines || '';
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
    v_lines := v_lines || '';
    v_lines := v_lines || ('⚠ Hata veren: ' || array_to_string(v_failing, ', '));
  END IF;

  IF v_quiet IS NOT NULL THEN
    v_lines := v_lines || '';
    -- The failure that looks like health: fetched on schedule, 200 every time,
    -- and nothing kept. A silently broken parser looks exactly like this.
    v_lines := v_lines || ('🤐 7 gündür belge üretmeyen: ' || array_to_string(v_quiet, ', '));
  END IF;

  IF v_never IS NOT NULL THEN
    v_lines := v_lines || '';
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

  v_lines := v_lines || '';
  v_lines := v_lines || 'Ayrıntı: /durum · /kaynaklar';

  RETURN array_to_string(v_lines, chr(10));
END;
$$;

COMMENT ON FUNCTION app.operations_digest() IS
  'Sabah raporu: robotlar ne yaptı. İyi günde de kötü günde de aynı biçimde gelir — yalnızca kötü haber taşıyan bir kanal, okunmayı bırakılan bir kanaldır.';

REVOKE ALL ON FUNCTION app.operations_digest() FROM PUBLIC;

--------------------------------------------------------------------------------
-- 08:00 in Istanbul, which is 05:00 UTC
--------------------------------------------------------------------------------

SELECT cron.schedule(
  'operations-digest', '0 5 * * *',
  $cron$ SELECT app.send_telegram(app.operations_digest()); $cron$
);
