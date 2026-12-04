-- app.raise_alert, which the worker calls and which no migration creates.
--
-- It does exist in the current database - somebody created it by hand while the
-- operator-alerting work was being done - and that is precisely the problem: a
-- fresh deployment builds its schema from these files, so it would come up
-- without the function, and the difference would stay invisible until the first
-- poison message.
--
-- The consequence there is worse than a missing function. Dead-lettering runs
-- inside a transaction that archives the message and raises the alert together,
-- so an undefined function aborts both: the message is never parked, it is
-- retried forever, and the alert that would have said so is never sent. The one
-- path built to make failure loud would itself have failed silently.
--
-- The signature is recreated rather than adopted, because the hand-made one
-- names its last parameter `p_runway` where the schema comment and the rest of
-- the codebase say `runway_minutes`, and CREATE OR REPLACE cannot rename a
-- parameter. Dropping first is safe: the only caller passes arguments
-- positionally.
DROP FUNCTION IF EXISTS app.raise_alert(text, public.alert_severity, text, uuid, integer);

--------------------------------------------------------------------------------
-- 1. Raising an alert
--------------------------------------------------------------------------------
-- The deduplication is the whole point of the table (see schema/ops.ts): a broken
-- parser fails on every pass, and fifty notifications for one problem is how an
-- alert channel gets muted - after which nothing works and nobody knows.

CREATE OR REPLACE FUNCTION app.raise_alert(
  p_dedupe_key      text,
  p_severity        public.alert_severity,
  p_message_tr      text,
  p_source_id       uuid DEFAULT NULL,
  p_runway_minutes  integer DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_id uuid;
BEGIN
  -- The partial unique index (dedupe_key WHERE status <> 'resolved') makes this
  -- an upsert onto the one open alert for this problem. A resolved alert stays as
  -- history and a recurrence opens a new row, which is right: a problem that
  -- comes back after being fixed is news again.
  INSERT INTO public.operator_alerts
    (dedupe_key, severity, message_tr, source_id, runway_minutes)
  VALUES
    (p_dedupe_key, p_severity, p_message_tr, p_source_id, p_runway_minutes)
  ON CONFLICT (dedupe_key) WHERE status <> 'resolved'
  DO UPDATE SET
    last_seen_at     = now(),
    occurrence_count = public.operator_alerts.occurrence_count + 1,
    -- A repeat may be more urgent than the first sighting; it is never less.
    severity         = LEAST(public.operator_alerts.severity, excluded.severity),
    message_tr       = excluded.message_tr,
    runway_minutes   = COALESCE(excluded.runway_minutes, public.operator_alerts.runway_minutes)
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

COMMENT ON FUNCTION app.raise_alert(text, public.alert_severity, text, uuid, integer) IS
  'Open an operator alert, or bump the existing open one. Deduplication is the point: fifty messages for one broken parser is how an alert channel gets muted.';

--------------------------------------------------------------------------------
-- 2. Which sources have gone quiet
--------------------------------------------------------------------------------
-- A broken parser does not raise an error. It returns nothing, the pipeline runs
-- happily, and the first person to notice is a client asking why they were not
-- told about a regulation their competitor knew about. Silence is therefore a
-- first-class signal and has to be measured deliberately.

CREATE OR REPLACE FUNCTION app.silent_sources(p_now timestamptz DEFAULT now())
RETURNS TABLE (
  source_id       uuid,
  source_key      text,
  name_tr         text,
  quiet_days      integer,
  typical_gap_days numeric,
  last_document_at timestamptz
)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  WITH history AS (
    SELECT
      s.id,
      s.key,
      s.name_tr,
      max(d.observed_at) AS last_document_at,
      count(d.id)        AS document_count,
      -- How long this source normally goes between publications, measured rather
      -- than assumed. A weekly bulletin and a daily gazette cannot share a
      -- threshold: a fixed "48 hours" would page every weekend for the first and
      -- stay silent for a week of breakage on the second.
      percentile_cont(0.9) WITHIN GROUP (
        ORDER BY EXTRACT(epoch FROM d.observed_at - d.prev_observed_at) / 86400.0
      ) AS typical_gap_days
    FROM public.sources s
    LEFT JOIN (
      SELECT
        doc.id,
        doc.source_id,
        doc.observed_at,
        lag(doc.observed_at) OVER (PARTITION BY doc.source_id ORDER BY doc.observed_at)
          AS prev_observed_at
      FROM public.documents doc
      WHERE doc.observed_at > p_now - interval '180 days'
    ) d ON d.source_id = s.id AND d.prev_observed_at IS NOT NULL
    WHERE s.status = 'active'
    GROUP BY s.id, s.key, s.name_tr
  )
  SELECT
    id,
    key,
    name_tr,
    EXTRACT(days FROM p_now - last_document_at)::int AS quiet_days,
    typical_gap_days,
    last_document_at
  FROM history
  WHERE
    -- Below this there is no baseline to compare against, and guessing would
    -- produce exactly the false alarms that get an alert channel muted.
    document_count >= 10
    AND typical_gap_days IS NOT NULL
    AND last_document_at IS NOT NULL
    -- Three times the normal gap, and never less than a day: quiet for triple the
    -- usual interval is a claim about this source's own rhythm rather than about
    -- the calendar, so it holds for a daily gazette and a monthly bulletin alike.
    AND p_now - last_document_at >
        make_interval(secs => greatest(typical_gap_days * 3, 1.0) * 86400);
$$;

COMMENT ON FUNCTION app.silent_sources(timestamptz) IS
  'Sources quiet for more than three times their own typical gap. A broken parser returns nothing rather than failing, so silence is measured rather than waited for.';

GRANT EXECUTE ON FUNCTION app.silent_sources(timestamptz) TO mr_app;

--------------------------------------------------------------------------------
-- 3. Publication observations, for the window learner
--------------------------------------------------------------------------------
-- Publication time, not our observation time. `observed_at` is when the crawler
-- happened to look, so learning from it would teach the crawler its own polling
-- schedule - a loop that narrows onto whatever it already does and never
-- discovers the hours it is currently missing.
--
-- Falls back to observed_at only where an institution states no publication time,
-- because a window learned from nothing at all is worse than the seed.

CREATE OR REPLACE FUNCTION app.publication_observations(
  p_source_id uuid,
  p_days      integer DEFAULT 90
) RETURNS TABLE (observed_at timestamptz)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT COALESCE(d.published_at, d.observed_at)
  FROM public.documents d
  WHERE d.source_id = p_source_id
    AND COALESCE(d.published_at, d.observed_at) > now() - make_interval(days => p_days)
  ORDER BY 1;
$$;

GRANT EXECUTE ON FUNCTION app.publication_observations(uuid, integer) TO mr_app;
