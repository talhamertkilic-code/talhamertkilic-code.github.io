-- Silence is the days we looked and found nothing - not the days we were away.
--
-- The detector compared wall-clock time since a source's last output against
-- three times its own measured rhythm. Two things were wrong with that, and the
-- second one has already happened.
--
-- The rhythm was measured between rows. mevzuat.gov.tr writes eight rows in one
-- second, so the gaps between them describe our writing, not their publishing:
-- the ninetieth percentile came to seven minutes and only the one-day floor in
-- the formula kept the alarm sane. Measured now, per source and collapsed to
-- publication days, the same source's rhythm is a day.
--
-- The silence was wall-clock. Between the 10th and the 18th of September the
-- worker was down and every source on the list looked mute; the weekend does
-- the same thing to sources whose window is Monday to Friday, and so does the
-- nightly quiet between midnight and six. None of that is the institution
-- going quiet - it is us not looking. So silence is now counted in days on
-- which we actually fetched the source and it gave us nothing new, which is
-- also the sentence an operator can act on: "we have been looking for three
-- days and there is nothing there."
--
-- The rhythm uses the median rather than the ninetieth percentile, because one
-- outage-shaped hole in the history moves a p90 and barely moves a median. With
-- fewer than five publication days there is no rhythm worth measuring, and
-- every source that has produced ten outputs in this window publishes often
-- enough that one empty day of looking is worth saying out loud.

CREATE OR REPLACE FUNCTION app.silent_sources(p_now timestamptz DEFAULT now())
RETURNS TABLE (
  source_id uuid,
  source_key text,
  name_tr text,
  quiet_days integer,
  typical_gap_days numeric,
  last_document_at timestamptz
)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  WITH output AS (
    SELECT doc.source_id, doc.observed_at
      FROM public.documents doc
     WHERE doc.observed_at > p_now - interval '180 days'
    UNION ALL
    SELECT lu.source_id, lu.observed_at
      FROM public.legislation_updates lu
     WHERE lu.observed_at > p_now - interval '180 days'
  ),
  -- One publication day is one observation, however many rows landed in it.
  published_on AS (
    SELECT DISTINCT o.source_id, (o.observed_at AT TIME ZONE 'Europe/Istanbul')::date AS day
      FROM output o
  ),
  day_gaps AS (
    SELECT p.source_id,
           (p.day - lag(p.day) OVER (PARTITION BY p.source_id ORDER BY p.day))::numeric AS gap_days
      FROM published_on p
  ),
  -- Days we asked and were answered. robots.txt is not asking after the news,
  -- and a failed request says nothing about whether the institution published.
  looked_on AS (
    SELECT DISTINCT fa.source_id, (fa.attempted_at AT TIME ZONE 'Europe/Istanbul')::date AS day
      FROM public.fetch_attempts fa
     WHERE fa.attempted_at > p_now - interval '180 days'
       AND fa.url NOT LIKE '%/robots.txt'
       AND NOT app.attempt_is_failure(fa.url, fa.http_status, fa.failure_kind::text)
  ),
  history AS (
    SELECT s.id, s.key, s.name_tr,
           (SELECT max(o.observed_at) FROM output o WHERE o.source_id = s.id) AS last_output_at,
           (SELECT count(*) FROM output o WHERE o.source_id = s.id) AS output_count,
           (SELECT count(*) FROM published_on p WHERE p.source_id = s.id) AS publication_days,
           (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY g.gap_days)
              FROM day_gaps g WHERE g.source_id = s.id AND g.gap_days IS NOT NULL) AS typical_gap_days
      FROM public.sources s
     WHERE s.status = 'active'
  ),
  quiet AS (
    SELECT h.id, count(*)::int AS quiet_days
      FROM history h
      JOIN looked_on l ON l.source_id = h.id
     WHERE h.last_output_at IS NOT NULL
       AND l.day > (h.last_output_at AT TIME ZONE 'Europe/Istanbul')::date
     GROUP BY h.id
  )
  SELECT h.id, h.key, h.name_tr,
         coalesce(q.quiet_days, 0),
         h.typical_gap_days,
         h.last_output_at
    FROM history h
    LEFT JOIN quiet q ON q.id = h.id
   WHERE h.output_count >= 10
     AND h.last_output_at IS NOT NULL
     AND coalesce(q.quiet_days, 0) >= CASE
           WHEN h.publication_days >= 5 AND h.typical_gap_days IS NOT NULL
             -- Three times its own rhythm, never sooner than two empty days and
             -- never later than a fortnight: a monthly publisher should not be
             -- unwatched for a quarter because its rhythm says so.
             THEN least(greatest(ceil(h.typical_gap_days * 3), 2), 14)
           ELSE 1
         END;
$$;

COMMENT ON FUNCTION app.silent_sources(timestamptz) IS
  'Baktığımız hâlde yeni bir şey vermeyen kaynaklar. Sessizlik, bizim istek attığımız günlerle ölçülür: hafta sonu, gece ve bizim kesintilerimiz kurumun sessizliği değildir. Ritim, satırlar arası değil yayın günleri arası boşluğun medyanıdır.';
