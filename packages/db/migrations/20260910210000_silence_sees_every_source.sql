-- One of the two working sources was invisible to the silence detector.
--
-- app.silent_sources measures a source's health from `documents`. The Resmî
-- Gazete pass writes there. The mevzuat.gov.tr pass does not - its output is a
-- list of instrument names with no text, so it lands in `legislation_updates` -
-- and the detector's `document_count >= 10` floor meant it never even became a
-- candidate. If that parser broke, nothing would have said so. Ever.
--
-- That is the exact failure the detector exists for. A broken parser does not
-- throw: it returns nothing, the pipeline runs happily, and the first person to
-- notice is a client asking why they were not told about a regulation their
-- competitor knew about. Building the one guard against it and leaving half the
-- sources outside its reach is worse than not having it, because the board looks
-- green.
--
-- The fix is to measure output rather than a particular table. Both tables carry
-- `observed_at` with the same meaning, so the union is the whole change; the
-- thresholds, the percentile and the ten-observation floor are untouched.
--
-- Deliberately not applied to app.publication_observations. That one learns the
-- hours an institution publishes at, and it uses published_at precisely so the
-- crawler does not learn its own polling schedule. legislation_updates has no
-- publication time - only the date an instrument was updated - so feeding it in
-- would teach the window learner exactly the circularity that function was
-- written to avoid. mevzuat.gov.tr keeps its seeded window.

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
  WITH output AS (
    -- Everything a source has produced, whichever table it lands in.
    SELECT doc.id, doc.source_id, doc.observed_at
      FROM public.documents doc
     WHERE doc.observed_at > p_now - interval '180 days'
    UNION ALL
    SELECT lu.id, lu.source_id, lu.observed_at
      FROM public.legislation_updates lu
     WHERE lu.observed_at > p_now - interval '180 days'
  ),
  spaced AS (
    SELECT
      o.id,
      o.source_id,
      o.observed_at,
      lag(o.observed_at) OVER (PARTITION BY o.source_id ORDER BY o.observed_at)
        AS prev_observed_at
    FROM output o
  ),
  history AS (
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
    LEFT JOIN spaced d ON d.source_id = s.id AND d.prev_observed_at IS NOT NULL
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
  'Kendi normal aralığının üç katından uzun süredir susan kaynaklar. Çıktı hangi tabloya düşerse düşsün sayılır: documents ve legislation_updates birlikte. Bozuk bir ayrıştırıcı hata vermez, boş döner.';

GRANT EXECUTE ON FUNCTION app.silent_sources(timestamptz) TO mr_app;

CREATE INDEX IF NOT EXISTS legislation_updates_source_observed_idx
  ON legislation_updates (source_id, observed_at);
