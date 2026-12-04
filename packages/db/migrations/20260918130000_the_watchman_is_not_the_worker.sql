-- Who watches the watchman.
--
-- On 2026-09-18 the system had been dead for eight days and nobody knew. Not
-- because the alarms were missing - they were written, tested and correct - but
-- because of what raises them: `push-operator-alerts` runs every two minutes,
-- enqueues a job, and the worker sends it. The worker was the dead thing. Every
-- alarm about the outage was queued behind the outage.
--
-- A monitor that shares a failure domain with the thing it monitors is not a
-- monitor. It is a second copy of the same bet.
--
-- The one component that provably kept running is the database: pg_cron fired
-- on schedule for all eight days, which is exactly how 58 messages piled up in
-- the queues. So the watchman goes where the evidence says the ground is solid.
-- pg_net posts straight to Telegram from inside Postgres - no worker, no queue,
-- no application process of any kind between the fact and the phone.
--
-- This does not replace the external check (HEALTHCHECK_PING_URL, checklist
-- 4.2): if the database itself goes, this goes with it, and something outside
-- has to notice that. It closes the failure this project actually had.

CREATE EXTENSION IF NOT EXISTS pg_net;

--------------------------------------------------------------------------------
-- Where the watchman's credentials live
--------------------------------------------------------------------------------
-- `app_settings` rather than Supabase Vault, for the reason the trial salt is
-- there too: the data layer has to be able to move to Turkey (CLAUDE.md), and
-- Vault is one provider's. The table is FORCE RLS with no policy at all, so
-- `mr_app` cannot read it - only the owner and SECURITY DEFINER functions can.

INSERT INTO app_settings (key, value)
VALUES ('watchdog_telegram_bot_token', ''), ('watchdog_telegram_chat_ids', '')
ON CONFLICT (key) DO NOTHING;

COMMENT ON TABLE app_settings IS
  'Kurulum düzeyi sabitler ve nöbetçinin kimlik bilgileri. Kiracı verisi DEĞİLDİR ve mr_app bu tabloyu göremez.';

--------------------------------------------------------------------------------
-- What counts as "the system is not working"
--------------------------------------------------------------------------------
-- Three questions, because the outage can wear three faces and only the first
-- was ever noticed by anything:
--
--   1. No worker has checked in.               The process is gone.
--   2. A queue has a message older than an hour. The process is up and stuck.
--   3. Nothing has been fetched all day.       Both look fine and nothing moves.
--
-- Each returns a sentence or nothing. A silent system is a working system.

CREATE OR REPLACE FUNCTION app.watchdog_findings()
RETURNS TABLE (finding text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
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
   WHERE f.last_hours IS NULL OR f.last_hours > 12;
$$;

COMMENT ON FUNCTION app.watchdog_findings() IS
  'Sistem çalışmıyorsa nedenini cümle cümle söyler; çalışıyorsa hiçbir satır döndürmez. İşçiye hiç bakmaz — işçinin kendisi arızanın konusu olabilir.';

REVOKE ALL ON FUNCTION app.watchdog_findings() FROM PUBLIC;

--------------------------------------------------------------------------------
-- Shouting, from inside the database
--------------------------------------------------------------------------------
-- The cooldown is the difference between a watchman and a nuisance. An outage
-- that lasts a week should produce a message every few hours, not one every ten
-- minutes - the second is indistinguishable from noise and gets muted, which is
-- how the next outage goes unnoticed for eight days.

CREATE TABLE IF NOT EXISTS watchdog_notices (
  id           bigserial PRIMARY KEY,
  sent_at      timestamptz NOT NULL DEFAULT now(),
  body_tr      text NOT NULL,
  delivered    boolean NOT NULL DEFAULT false,
  detail       text
);

ALTER TABLE watchdog_notices ENABLE ROW LEVEL SECURITY;
ALTER TABLE watchdog_notices FORCE ROW LEVEL SECURITY;
REVOKE ALL ON watchdog_notices FROM PUBLIC;

COMMENT ON TABLE watchdog_notices IS
  'Nöbetçinin gönderdiği uyarılar. Kişisel veri içermez; yalnızca sistemin çalışıp çalışmadığı.';

CREATE INDEX IF NOT EXISTS watchdog_notices_sent_idx ON watchdog_notices (sent_at DESC);

CREATE OR REPLACE FUNCTION app.watchdog_run(p_cooldown_minutes integer DEFAULT 180)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_findings text[];
  v_body     text;
  v_token    text;
  v_chats    text;
  v_chat     text;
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
         || 'Bu uyarı veritabanından gönderildi; işçi ayakta olmasa da gelir.';

  SELECT value INTO v_token FROM public.app_settings WHERE key = 'watchdog_telegram_bot_token';
  SELECT value INTO v_chats FROM public.app_settings WHERE key = 'watchdog_telegram_chat_ids';

  -- Recorded whether or not it can be sent. A watchman with no phone still
  -- keeps the log, and `ops:status` reads this table.
  INSERT INTO public.watchdog_notices (body_tr, delivered, detail)
  VALUES (v_body,
          coalesce(length(v_token), 0) > 0 AND coalesce(length(v_chats), 0) > 0,
          CASE WHEN coalesce(length(v_token), 0) = 0 OR coalesce(length(v_chats), 0) = 0
               THEN 'Telegram yapılandırılmamış: app_settings.watchdog_telegram_* boş.'
               ELSE NULL END);

  IF coalesce(length(v_token), 0) = 0 OR coalesce(length(v_chats), 0) = 0 THEN
    RETURN 'unconfigured';
  END IF;

  FOREACH v_chat IN ARRAY string_to_array(v_chats, ',')
  LOOP
    -- pg_net is asynchronous: the row goes into its queue and its own background
    -- worker sends it. That worker is part of the database, not of this project,
    -- which is the whole point - it is up whenever Postgres is.
    PERFORM net.http_post(
      url := 'https://api.telegram.org/bot' || v_token || '/sendMessage',
      body := jsonb_build_object('chat_id', trim(v_chat), 'text', v_body),
      headers := '{"Content-Type": "application/json"}'::jsonb
    );
  END LOOP;

  RETURN 'sent';
END;
$$;

COMMENT ON FUNCTION app.watchdog_run(integer) IS
  'Nöbetçi. Sistem çalışmıyorsa Telegram''a doğrudan veritabanından yazar; çalışıyorsa hiçbir şey yapmaz. Aynı arıza için en fazla 3 saatte bir konuşur.';

REVOKE ALL ON FUNCTION app.watchdog_run(integer) FROM PUBLIC;

--------------------------------------------------------------------------------
-- Every ten minutes, from the one thing that was still running
--------------------------------------------------------------------------------

SELECT cron.schedule(
  'watchdog', '*/10 * * * *',
  $cron$ SELECT app.watchdog_run(); $cron$
);

INSERT INTO retention_policies (dataset, retention_days, action, max_rows_per_run, rationale_tr)
VALUES ('watchdog_notices', 90, 'delete', 1000,
  'Nöbetçinin gönderdiği sistem uyarıları 90 gün. Kişisel veri içermez; kesintilerin geçmişini okumak için tutulur.')
ON CONFLICT (dataset) DO NOTHING;
