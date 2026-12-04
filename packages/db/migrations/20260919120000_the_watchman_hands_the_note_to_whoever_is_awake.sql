-- The watchman writes the note; whoever is awake carries it.
--
-- Yesterday's watchman posted to Telegram from inside Postgres through pg_net,
-- so that an alarm about a dead worker would not sit in a queue behind the dead
-- worker. The reasoning still holds. The mechanism does not, and the reason is
-- worth writing down because it is not visible from the extension's docs.
--
-- pg_net on Supabase is owned by supabase_admin, and installing it grants
-- EXECUTE on every one of its functions to PUBLIC, plus USAGE on the schema and
-- full DML on net.http_request_queue and net._http_response. Measured
-- 2026-09-19: mr_app - the role the API runs as, in production - can call
-- net.http_post, and can SELECT from the request queue. The queue row holds the
-- URL, and for Telegram the URL is where the bot token lives. So the API role
-- could read the operations bot token out of a table, and could make arbitrary
-- outbound HTTP requests from inside the database.
--
-- None of it can be revoked. Those grants were made by supabase_admin, this
-- project connects as postgres, and postgres is not a member: every REVOKE is a
-- no-op with a warning. 20260919110000 contains four such lines. They changed
-- nothing. That migration is applied, so it stays as written and this comment
-- is the correction.
--
-- What can be done is to stop needing the extension. The notice already went
-- into watchdog_notices before it was sent - that table exists so a watchman
-- with no phone still keeps its log. It becomes the outbox, and delivery moves
-- to the two processes that already hold the bot token in their environment.
--
-- Both of them, deliberately. A note is claimed with FOR UPDATE SKIP LOCKED, so
-- whichever process reaches it first carries it and the other finds nothing.
-- The worker does it in the ordinary case; the API does it when the worker is
-- the thing that died - which is the case the watchman exists for. The two
-- processes fail independently, and that independence is what pg_net was bought
-- for in the first place.
--
-- The token also stops living in the database: app_settings no longer holds it.
-- One less credential in one less place.

--------------------------------------------------------------------------------
-- The log becomes an outbox
--------------------------------------------------------------------------------

ALTER TABLE watchdog_notices
  ADD COLUMN IF NOT EXISTS claimed_at   timestamptz,
  ADD COLUMN IF NOT EXISTS delivered_at timestamptz,
  ADD COLUMN IF NOT EXISTS attempts     integer NOT NULL DEFAULT 0;

COMMENT ON COLUMN watchdog_notices.claimed_at IS
  'Bir süreç bu notu taşımak üzere aldı. Boşsa sırada bekliyor; eskimişse süreç notu taşıyamadan öldü ve not yeniden alınabilir.';
COMMENT ON COLUMN watchdog_notices.delivered_at IS
  'Telegram''ın kabul ettiği an. delivered sütunu artık niyeti değil sonucu gösterir.';
COMMENT ON COLUMN watchdog_notices.attempts IS
  'Kaç kez taşınmaya çalışıldı. Tavana vuran not bırakılır: sonsuza dek denenen bir uyarı uyarı değil gürültüdür.';

-- Rows from the pg_net era recorded intent, not outcome. Treat them as done, or
-- the courier's first run would repeat every alarm ever raised.
UPDATE watchdog_notices SET delivered_at = sent_at WHERE delivered AND delivered_at IS NULL;

CREATE INDEX IF NOT EXISTS watchdog_notices_undelivered_idx
  ON watchdog_notices (id) WHERE NOT delivered;

--------------------------------------------------------------------------------
-- Writing a note
--------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.record_operator_note(p_body text)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id bigint;
BEGIN
  IF coalesce(length(btrim(p_body)), 0) = 0 THEN
    RETURN NULL;
  END IF;

  INSERT INTO public.watchdog_notices (body_tr, delivered)
  VALUES (p_body, false)
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

COMMENT ON FUNCTION app.record_operator_note(text) IS
  'Operatöre gidecek notu kuyruğa yazar. Göndermez: göndermek ayakta olan sürecin işidir.';

REVOKE ALL ON FUNCTION app.record_operator_note(text) FROM PUBLIC;

--------------------------------------------------------------------------------
-- Taking a note to carry
--------------------------------------------------------------------------------
-- SKIP LOCKED is what lets two processes run this loop without coordinating.
-- Two couriers, one note, no duplicate message on anybody's phone.

CREATE OR REPLACE FUNCTION app.claim_operator_notes(
  p_limit        integer  DEFAULT 10,
  p_stale_after  interval DEFAULT interval '5 minutes',
  p_max_attempts integer  DEFAULT 10
)
RETURNS TABLE (id bigint, body_tr text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RETURN QUERY
  WITH candidate AS (
    SELECT n.id
      FROM public.watchdog_notices n
     WHERE NOT n.delivered
       AND n.attempts < p_max_attempts
       -- Either nobody holds it, or whoever held it never came back. A process
       -- killed mid-send must not take the alarm to the grave with it.
       AND (n.claimed_at IS NULL OR n.claimed_at < now() - p_stale_after)
     ORDER BY n.id
     LIMIT p_limit
     FOR UPDATE SKIP LOCKED
  )
  UPDATE public.watchdog_notices n
     SET claimed_at = now(),
         attempts   = n.attempts + 1
    FROM candidate c
   WHERE n.id = c.id
  RETURNING n.id, n.body_tr;
END;
$$;

COMMENT ON FUNCTION app.claim_operator_notes(integer, interval, integer) IS
  'Taşınacak notları alır ve üzerlerine ad yazar. İki süreç aynı anda çağırsa bile aynı not iki kez gitmez (SKIP LOCKED).';

REVOKE ALL ON FUNCTION app.claim_operator_notes(integer, interval, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.claim_operator_notes(integer, interval, integer) TO mr_app;

CREATE OR REPLACE FUNCTION app.settle_operator_note(
  p_id     bigint,
  p_ok     boolean,
  p_detail text DEFAULT NULL
)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  UPDATE public.watchdog_notices
     SET delivered    = p_ok,
         delivered_at = CASE WHEN p_ok THEN now() END,
         -- A failed note is released at once rather than waiting out the stale
         -- window; the attempt ceiling is what stops it spinning.
         claimed_at   = CASE WHEN p_ok THEN claimed_at END,
         detail       = p_detail
   WHERE id = p_id;
$$;

COMMENT ON FUNCTION app.settle_operator_note(bigint, boolean, text) IS
  'Notun akıbetini yazar. Başarısızsa not serbest kalır ve bir sonraki turda yeniden denenir.';

REVOKE ALL ON FUNCTION app.settle_operator_note(bigint, boolean, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.settle_operator_note(bigint, boolean, text) TO mr_app;

--------------------------------------------------------------------------------
-- The watchman, with the sending taken out
--------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.watchdog_run(p_cooldown_minutes integer DEFAULT 180)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_findings text[];
  v_body     text;
  v_last     timestamptz;
BEGIN
  SELECT array_agg(finding) INTO v_findings FROM app.watchdog_findings();

  -- Nothing wrong. This is the answer almost every time, and it says nothing.
  IF v_findings IS NULL OR array_length(v_findings, 1) = 0 THEN
    RETURN 'ok';
  END IF;

  SELECT max(sent_at) INTO v_last FROM public.watchdog_notices;
  IF v_last IS NOT NULL AND v_last > now() - make_interval(mins => p_cooldown_minutes) THEN
    RETURN 'cooldown';
  END IF;

  v_body := 'Mevzudar: sistem çalışmıyor.' || chr(10) || chr(10)
         || array_to_string(v_findings, chr(10))
         || chr(10) || chr(10)
         || 'Bu uyarıyı nöbetçi yazdı; işçi ayakta olmasa da API taşır.';

  -- The note is the deliverable. Nothing here waits on the worker, on a queue
  -- or on a network call, which is the whole reason the watchman lives in SQL.
  PERFORM app.record_operator_note(v_body);

  RETURN 'recorded';
END;
$$;

COMMENT ON FUNCTION app.watchdog_run(integer) IS
  'Nöbetçi. Sistem çalışmıyorsa notu kuyruğa yazar; bu kuyruk işçinin değildir, o yüzden işçi ölse de not yazılır. Aynı arıza için en fazla 3 saatte bir konuşur.';

REVOKE ALL ON FUNCTION app.watchdog_run(integer) FROM PUBLIC;

--------------------------------------------------------------------------------
-- The morning report goes the same way
--------------------------------------------------------------------------------

SELECT cron.unschedule('operations-digest');

SELECT cron.schedule(
  'operations-digest', '0 5 * * *',
  $cron$ SELECT app.record_operator_note(app.operations_digest()); $cron$
);

DROP FUNCTION IF EXISTS app.send_telegram(text);

--------------------------------------------------------------------------------
-- And the extension
--------------------------------------------------------------------------------
-- Nothing in SQL sends any more, so nothing in SQL needs a bot token. The two
-- app_settings rows that held one (20260918130000 creates them empty; an
-- operator fills them in) are now dead weight, and a dead credential is still a
-- credential.
--
-- Deleting them is not done here on purpose. On a fresh database those rows are
-- empty and there would be nothing to delete; on a running one they hold a real
-- token that an operator typed, and a migration is the wrong thing to be
-- quietly removing it. It is a runbook step instead, with a person behind it:
--
--   DELETE FROM app_settings
--    WHERE key IN ('watchdog_telegram_bot_token', 'watchdog_telegram_chat_ids');
--
-- The same token belongs in TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_IDS, which is
-- where both processes already read it from. Check that before deleting.

DROP EXTENSION IF EXISTS pg_net;
