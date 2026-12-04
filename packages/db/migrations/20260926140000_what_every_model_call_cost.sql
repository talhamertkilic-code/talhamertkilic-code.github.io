-- What every model call cost, and a fuse that is not a budget.
--
-- Two gaps, measured 2026-09-26 while working out what going live would cost.
--
-- 1. Cost was attributable only to a crawl pass. `crawl_runs.cost_usd` is
--    written once at the end of a pass, so "which source is expensive" could
--    only be answered by joining passes to sources and squinting - which did
--    work, and said BDDK costs $0.23 per new document against an average of
--    $0.0522, 13 times the mean. That is exactly the number a person should be
--    able to read rather than derive. `summaries.input_tokens` and
--    `output_tokens` existed and were 0 on all 245 rows, because the caller
--    passed zeros.
--
-- 2. Nothing stood in front of a runaway. The only budget in the system is
--    `sources.daily_request_budget`, which counts HTTP requests for politeness.
--    Money had no ceiling and no alarm: a parser bug that re-summarised every
--    document, or one 2,000-page bulletin, could spend hundreds of dollars
--    overnight and the first anybody would know of it is the invoice. The crawl
--    side has a circuit breaker; the spending side had nothing.
--
-- ## The fuse is not a throttle, and this distinction is the whole design
--
-- A ceiling that stops summarising when the month gets busy is worse than no
-- ceiling: the firm paying us stops receiving the thing it pays for, and it
-- stops for a reason that is our accounting rather than their service. So there
-- are two levels and they mean different things:
--
--   warn  an alarm, and nothing else. Work continues. This is "look at this".
--   stop  summarising refuses to start. This is "something is broken".
--
-- The stop level is therefore set where only a bug can reach it, not where the
-- budget is. Measured: the busiest real day cost $1.37 and the worst plausible
-- month is around $200. The daily stop is $60 - forty-four times the busiest
-- real day - and the monthly stop is $600, three times the worst plausible
-- month. A legitimate $200 month never touches it.
--
-- All four numbers are rows, not constants, so they can be moved without a
-- deploy once there is real customer traffic to set them from.
--
-- When the fuse does blow, nothing is lost: a pass that stops leaves its items
-- marked unread (`index_fingerprints.unread_items`), so the next pass after the
-- fuse is reset reads them from the beginning. That mechanism already exists for
-- exactly this shape of interruption.

CREATE TABLE ai_calls (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  called_at     timestamptz NOT NULL DEFAULT now(),
  /* Which step spent it. Cheap and expensive work must be separable. */
  kind          text NOT NULL,
  model         text NOT NULL,
  /* Both nullable: a classify call happens before the document row exists. */
  document_id   uuid REFERENCES documents(id) ON DELETE SET NULL,
  source_id     uuid REFERENCES sources(id) ON DELETE SET NULL,
  input_tokens       integer NOT NULL DEFAULT 0,
  output_tokens      integer NOT NULL DEFAULT 0,
  cache_read_tokens  integer NOT NULL DEFAULT 0,
  cache_write_tokens integer NOT NULL DEFAULT 0,
  /* Six decimal places: a classify call costs $0.0004 and rounding it to cents
     would record the cheap half of the pipeline as free. */
  cost_usd      numeric(12, 6) NOT NULL,

  CONSTRAINT ai_calls_kind_known
    CHECK (kind IN ('classify', 'summarise', 'translate', 'transcribe')),
  CONSTRAINT ai_calls_cost_sane CHECK (cost_usd >= 0 AND cost_usd < 1000)
);

COMMENT ON TABLE ai_calls IS
  'Her model çağrısının ne tuttuğu. Para toplamının tek doğru yeri burasıdır; summaries.input_tokens o satırı üreten çağrının kullanımıdır, satırın kendi payı değildir. Kişisel veri taşımaz — belge ve kaynak kimliği, jeton sayısı, tutar.';

-- The two questions asked of it: "what did today cost" and "which source is
-- expensive". Nothing else reads this table.
CREATE INDEX ai_calls_time_idx ON ai_calls (called_at DESC);
CREATE INDEX ai_calls_source_time_idx ON ai_calls (source_id, called_at DESC);
-- The foreign key's own index, so `db:audit` stays quiet and deleting a document
-- does not scan the ledger.
CREATE INDEX ai_calls_document_idx ON ai_calls (document_id);

-- Not a tenant table and deliberately not readable by the API: what the product
-- spends is not a firm's business, and `mr_app` having no grant here means a
-- route cannot leak it however it is later written. The worker writes it on the
-- owner connection and the operations panel reads it there too (apps/api uses
-- `db.owner` for /operasyon).
REVOKE ALL ON ai_calls FROM PUBLIC;

INSERT INTO retention_policies (dataset, retention_days, action, rationale_tr, max_rows_per_run) VALUES
  ('ai_calls', 400, 'delete',
   'Model çağrısı gider kaydı. Kişisel veri yok; bir yıl sonra yalnızca muhasebe merakı kalır ve günlük toplamlar zaten crawl_runs''ta duruyor. Süpürülmezse cron.job_run_details''in yaptığını yapar: veritabanının en büyük tablosu olur.',
   20000)
ON CONFLICT (dataset) DO UPDATE
  SET retention_days = excluded.retention_days,
      action = excluded.action,
      rationale_tr = excluded.rationale_tr,
      max_rows_per_run = excluded.max_rows_per_run;

--------------------------------------------------------------------------------
-- The four numbers
--------------------------------------------------------------------------------
-- Rows rather than constants: the right values are the ones real traffic shows,
-- and changing them must not need a deploy. See the note at the top for why the
-- stop levels are where they are.

INSERT INTO app_settings (key, value) VALUES
  ('ai_spend_warn_daily_usd',    '10'),
  ('ai_spend_stop_daily_usd',    '60'),
  ('ai_spend_warn_monthly_usd',  '150'),
  ('ai_spend_stop_monthly_usd',  '600')
ON CONFLICT (key) DO NOTHING;

--------------------------------------------------------------------------------
-- Where the money stands
--------------------------------------------------------------------------------
-- One function, one round trip, because the worker asks this before every
-- document and a second query per item would cost more than it saves.
--
-- The month is the calendar month in Istanbul, not a rolling thirty days: the
-- number a person compares against an invoice is the one their month has.

CREATE OR REPLACE FUNCTION app.ai_spend_state()
RETURNS TABLE (
  today_usd        numeric,
  month_usd        numeric,
  warn_daily_usd   numeric,
  stop_daily_usd   numeric,
  warn_monthly_usd numeric,
  stop_monthly_usd numeric,
  verdict          text
)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  WITH limits AS (
    SELECT
      max(CASE WHEN key = 'ai_spend_warn_daily_usd'   THEN value::numeric END) AS warn_daily,
      max(CASE WHEN key = 'ai_spend_stop_daily_usd'   THEN value::numeric END) AS stop_daily,
      max(CASE WHEN key = 'ai_spend_warn_monthly_usd' THEN value::numeric END) AS warn_monthly,
      max(CASE WHEN key = 'ai_spend_stop_monthly_usd' THEN value::numeric END) AS stop_monthly
      FROM public.app_settings
     WHERE key IN ('ai_spend_warn_daily_usd', 'ai_spend_stop_daily_usd',
                   'ai_spend_warn_monthly_usd', 'ai_spend_stop_monthly_usd')
  ),
  spent AS (
    SELECT
      coalesce(sum(c.cost_usd) FILTER (
        WHERE (c.called_at AT TIME ZONE 'Europe/Istanbul')::date
            = (now() AT TIME ZONE 'Europe/Istanbul')::date
      ), 0) AS today,
      coalesce(sum(c.cost_usd) FILTER (
        WHERE date_trunc('month', c.called_at AT TIME ZONE 'Europe/Istanbul')
            = date_trunc('month', now() AT TIME ZONE 'Europe/Istanbul')
      ), 0) AS month
      FROM public.ai_calls c
     -- Bounded so the sum reads an index range rather than the whole ledger.
     WHERE c.called_at > now() - interval '40 days'
  )
  SELECT
    spent.today, spent.month,
    limits.warn_daily, limits.stop_daily, limits.warn_monthly, limits.stop_monthly,
    CASE
      WHEN limits.stop_daily   IS NOT NULL AND spent.today >= limits.stop_daily   THEN 'stop'
      WHEN limits.stop_monthly IS NOT NULL AND spent.month >= limits.stop_monthly THEN 'stop'
      WHEN limits.warn_daily   IS NOT NULL AND spent.today >= limits.warn_daily   THEN 'warn'
      WHEN limits.warn_monthly IS NOT NULL AND spent.month >= limits.warn_monthly THEN 'warn'
      ELSE 'ok'
    END
    FROM spent CROSS JOIN limits;
$$;

COMMENT ON FUNCTION app.ai_spend_state() IS
  'Bugün ve bu ay (İstanbul takvimi) ne harcandı, eşikler ne, ve karar: ok / warn / stop. warn yalnızca alarm üretir, iş durmaz; stop bir hatanın ulaşabileceği seviyedir.';

REVOKE ALL ON FUNCTION app.ai_spend_state() FROM PUBLIC;

--------------------------------------------------------------------------------
-- Recording one call
--------------------------------------------------------------------------------
-- Returns the state after the write, so the caller learns "you have just crossed
-- a line" in the same round trip that records why.

CREATE OR REPLACE FUNCTION app.record_ai_call(
  p_kind               text,
  p_model              text,
  p_cost_usd           numeric,
  p_document_id        uuid DEFAULT NULL,
  p_source_id          uuid DEFAULT NULL,
  p_input_tokens       integer DEFAULT 0,
  p_output_tokens      integer DEFAULT 0,
  p_cache_read_tokens  integer DEFAULT 0,
  p_cache_write_tokens integer DEFAULT 0
)
RETURNS TABLE (
  today_usd numeric,
  month_usd numeric,
  verdict   text
)
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.ai_calls (
    kind, model, document_id, source_id,
    input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd
  ) VALUES (
    p_kind, p_model, p_document_id, p_source_id,
    greatest(coalesce(p_input_tokens, 0), 0),
    greatest(coalesce(p_output_tokens, 0), 0),
    greatest(coalesce(p_cache_read_tokens, 0), 0),
    greatest(coalesce(p_cache_write_tokens, 0), 0),
    coalesce(p_cost_usd, 0)
  );

  RETURN QUERY
    SELECT s.today_usd, s.month_usd, s.verdict FROM app.ai_spend_state() s;
END;
$$;

COMMENT ON FUNCTION app.record_ai_call(text, text, numeric, uuid, uuid, integer, integer, integer, integer) IS
  'Bir model çağrısını gider kaydına yazar ve yazdıktan sonraki durumu döndürür. Çağıran, harcamayı kaydettiği turda sınırı aştığını da öğrenir.';

REVOKE ALL ON FUNCTION app.record_ai_call(text, text, numeric, uuid, uuid, integer, integer, integer, integer) FROM PUBLIC;

--------------------------------------------------------------------------------
-- Which source is expensive
--------------------------------------------------------------------------------
-- The question the ledger was added to answer, written down once so the panel and
-- the operator ask it the same way.

CREATE OR REPLACE FUNCTION app.ai_spend_by_source(p_days integer DEFAULT 30)
RETURNS TABLE (
  source_key    text,
  calls         bigint,
  documents     bigint,
  usd           numeric,
  usd_per_document numeric
)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT
    coalesce(s.key, '(kaynaksız)'),
    count(*),
    count(DISTINCT c.document_id),
    round(sum(c.cost_usd), 4),
    round(sum(c.cost_usd) / nullif(count(DISTINCT c.document_id), 0), 5)
    FROM public.ai_calls c
    LEFT JOIN public.sources s ON s.id = c.source_id
   WHERE c.called_at > now() - make_interval(days => p_days)
   GROUP BY 1
   ORDER BY 4 DESC;
$$;

COMMENT ON FUNCTION app.ai_spend_by_source(integer) IS
  'Kaynak başına model harcaması ve belge başına birim maliyet. BDDK''nın ortalamanın 13 katına mal olduğu bu sorunun cevabıydı ve elle join''lenerek bulunmuştu.';

REVOKE ALL ON FUNCTION app.ai_spend_by_source(integer) FROM PUBLIC;
