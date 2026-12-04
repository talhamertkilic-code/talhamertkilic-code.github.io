-- The scheduler kept queueing work the politeness layer would refuse.
--
-- app.due_sources checked the daily budget for the off-window probe and not for
-- the in-window poll, so once a domain's budget was spent the cron kept
-- enqueueing every five minutes and every job died on a refused lease. Measured
-- today: resmigazete.gov.tr at 21 requests against a budget of 10, a queue depth
-- of 27, and four politeness_refused in a single worker pass.
--
-- Nothing was harmed - the lease held, which is what it is for, and the
-- institution saw no extra traffic. But a queue that fills with work that cannot
-- succeed hides real backlog behind noise, and each refused job burns four lease
-- attempts with a five-second sleep between them before giving up.
--
-- The budget belongs in both tiers for the same reason it exists at all: if we
-- have already used today's allowance for a domain, there is nothing to schedule.

CREATE OR REPLACE FUNCTION app.due_sources(p_now timestamptz DEFAULT now())
RETURNS TABLE (source_id uuid, tier public.crawl_tier)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  WITH candidate AS (
    SELECT
      s.id,
      s.domain,
      s.daily_request_budget,
      s.off_window_budget_share,
      s.poll_interval_in_window_s,
      s.poll_interval_off_window_s,
      s.last_polled_in_window_at,
      s.last_polled_off_window_at,
      app.is_within_window(
        COALESCE(s.learned_window, s.schedule_seed), p_now
      ) AS in_window,
      EXTRACT(hour FROM p_now AT TIME ZONE 'Europe/Istanbul')::int AS local_hour
    FROM public.sources s
    WHERE s.status = 'active'
  ),
  with_domain AS (
    SELECT
      c.*,
      COALESCE(d.requests_today, 0) AS requests_today,
      d.circuit_open_until,
      COALESCE(d.budget_date, CURRENT_DATE) AS budget_date,
      -- The domain's own budget, not this source's: two sources sharing a host
      -- share the allowance, and the lease enforces the stricter of the two.
      app.domain_daily_budget(c.domain) AS domain_budget,
      (p_now AT TIME ZONE 'Europe/Istanbul')::date AS local_today
    FROM candidate c
    LEFT JOIN public.domain_leases d ON d.domain = c.domain
  )
  SELECT id, 'in_window'::public.crawl_tier
  FROM with_domain
  WHERE in_window
    AND (circuit_open_until IS NULL OR circuit_open_until < p_now)
    AND (
      last_polled_in_window_at IS NULL
      OR last_polled_in_window_at < p_now - make_interval(secs => poll_interval_in_window_s)
    )
    -- Do not queue what the lease will refuse. The counter resets with the
    -- Istanbul day, so a spent budget stops scheduling until tomorrow.
    AND (budget_date < local_today OR requests_today < domain_budget)

  UNION ALL

  SELECT id, 'off_window'::public.crawl_tier
  FROM with_domain
  WHERE NOT in_window
    AND (circuit_open_until IS NULL OR circuit_open_until < p_now)
    AND local_hour >= 6
    AND (
      last_polled_off_window_at IS NULL
      OR last_polled_off_window_at < p_now - make_interval(secs => poll_interval_off_window_s)
    )
    -- The probe never competes with the window for budget, and never exceeds the
    -- domain's total either.
    AND (
      budget_date < local_today
      OR (
        requests_today < floor(domain_budget * off_window_budget_share)
        AND requests_today < domain_budget
      )
    );
$$;

COMMENT ON FUNCTION app.due_sources(timestamptz) IS
  'Sources whose next poll is due, with the tier. Respects the domain budget in both tiers: queueing work the politeness lease will refuse only hides real backlog behind noise.';

-- Drain what the previous version queued. Every one of these names a source
-- whose budget is spent; the handler would take each, fail four lease attempts
-- with a five-second sleep between them, and give up.
DO $$
DECLARE
  v_msg record;
BEGIN
  FOR v_msg IN SELECT msg_id FROM pgmq.read('crawl', 1, 1000) LOOP
    PERFORM pgmq.archive('crawl', v_msg.msg_id);
  END LOOP;
END
$$;
