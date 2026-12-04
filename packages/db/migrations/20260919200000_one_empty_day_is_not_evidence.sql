-- One empty day is not evidence.
--
-- 20260919190000 made silence mean "days we looked and found nothing", which is
-- right, and then treated a single such day as enough when a source has no
-- measurable rhythm yet. Measured the same afternoon: that flagged sgk and hmb,
-- both of which had published the day before and had nothing new today - which
-- is what most institutions do most weeks.
--
-- Three empty days of looking instead. The sources with a measured rhythm are
-- unaffected: they keep three times their own median gap, floored at two days
-- and capped at a fortnight.

CREATE OR REPLACE FUNCTION app.silent_sources(p_now timestamp with time zone DEFAULT now())
 RETURNS TABLE(source_id uuid, source_key text, name_tr text, quiet_days integer, typical_gap_days numeric, last_document_at timestamp with time zone)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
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
           -- No rhythm worth measuring yet. Three empty days of looking, and
           -- deliberately not one: measured the same afternoon, one empty day
           -- flagged sgk and hmb, both of which had published the day before
           -- and simply had nothing new. An alarm that fires on a normal quiet
           -- day is one nobody reads by the end of the month.
           ELSE 3
         END;
$function$;
