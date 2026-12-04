-- The crawl rhythm: catch every publication, and never earn a ban doing it.
--
-- Those two goals pull against each other, and everything here is the balance
-- between them. The politeness layer already had the important pieces - one
-- request in flight per domain, five seconds between them, a daily budget, a
-- circuit breaker, Retry-After. What it lacked was a way to notice that the
-- window it polls in has stopped being true, and a memory for hosts that have
-- already asked us to slow down.

--------------------------------------------------------------------------------
-- 1. Polling cadence, per source
--------------------------------------------------------------------------------

ALTER TABLE sources
  ADD COLUMN poll_interval_in_window_s  integer NOT NULL DEFAULT 900,
  ADD COLUMN poll_interval_off_window_s integer NOT NULL DEFAULT 14400,
  -- The off-window probe may never eat the budget the real window needs.
  ADD COLUMN off_window_budget_share    numeric(3,2) NOT NULL DEFAULT 0.40,
  -- Last time each tier ran, so cadence is a fact about the source rather than
  -- something a cron expression has to encode per institution.
  ADD COLUMN last_polled_in_window_at   timestamptz,
  ADD COLUMN last_polled_off_window_at  timestamptz,

  ADD CONSTRAINT sources_in_window_interval_sane
    CHECK (poll_interval_in_window_s BETWEEN 300 AND 86400),
  -- At least an hour between off-window probes, always. This is the number that
  -- keeps the probe a probe: at four hours it costs six requests a day against
  -- roughly twenty inside the window.
  ADD CONSTRAINT sources_off_window_interval_sane
    CHECK (poll_interval_off_window_s BETWEEN 3600 AND 86400),
  ADD CONSTRAINT sources_off_window_share_sane
    CHECK (off_window_budget_share BETWEEN 0 AND 0.5);

COMMENT ON COLUMN sources.poll_interval_off_window_s IS
  'Interval for the probe that keeps learned_window honest. Not round-the-clock crawling: a window is a guess, institutions publish outside it, and a window that fails to open produces no error to notice.';

--------------------------------------------------------------------------------
-- 2. Is this instant inside the source''s window?
--------------------------------------------------------------------------------
-- The same rule as isWithinWindow() in @mr/core, in SQL, because the scheduler
-- has to answer it for every source in one statement. Istanbul local time: that
-- is when these institutions work, and it is what the stored hours mean.

CREATE OR REPLACE FUNCTION app.is_within_window(p_windows jsonb, p_at timestamptz)
RETURNS boolean
LANGUAGE sql
-- STABLE, not IMMUTABLE: converting a timestamptz to a named zone depends on the
-- timezone database, and claiming otherwise lets the planner fold it away.
STABLE
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_windows IS NULL OR jsonb_array_length(p_windows) = 0 THEN true
    ELSE EXISTS (
      SELECT 1
      FROM jsonb_array_elements(p_windows) AS w
      CROSS JOIN LATERAL (
        SELECT
          EXTRACT(dow  FROM p_at AT TIME ZONE 'Europe/Istanbul')::int AS dow,
          EXTRACT(hour FROM p_at AT TIME ZONE 'Europe/Istanbul')::int AS hour
      ) AS local
      WHERE (
              jsonb_array_length(COALESCE(w -> 'daysOfWeek', '[]'::jsonb)) = 0
              OR local.dow IN (
                SELECT jsonb_array_elements_text(w -> 'daysOfWeek')::int
              )
            )
        AND CASE
              WHEN (w ->> 'startHour')::int <= (w ->> 'endHour')::int
                THEN local.hour BETWEEN (w ->> 'startHour')::int AND (w ->> 'endHour')::int
              -- A window may wrap past midnight, e.g. 22:00-02:00.
              ELSE local.hour >= (w ->> 'startHour')::int
                OR local.hour <= (w ->> 'endHour')::int
            END
    )
  END;
$$;

--------------------------------------------------------------------------------
-- 3. Which sources are due, and in which tier
--------------------------------------------------------------------------------

-- public.crawl_tier is created in the migration before this one; see the note there.

/*
 * The scheduler in one function.
 *
 * pg_cron calls this every five minutes and enqueues whatever comes back. It
 * carries no business knowledge of its own: which institution, which hours,
 * which budget all live in the `sources` row, so adding the 24th institution
 * stays an INSERT and never becomes a cron edit. Logic inside a cron expression
 * cannot be tested, cannot be versioned, and fails silently.
 *
 * The rules, in order:
 *
 *   - suspended or paused sources are never returned. `suspended` is the kill
 *     switch we promise institutions, and it must not be conditional on anything.
 *   - an open circuit means the domain is resting; do not queue work for it.
 *   - inside the publication window, poll at the in-window interval.
 *   - outside it, probe at the much slower off-window interval - but only if the
 *     domain has used less than its off-window share of the day's budget, and
 *     never during the quiet hours.
 *
 * Quiet hours (00:00-06:00 Istanbul) are skipped unless the source's own window
 * covers them. A lone request at three in the morning is the first thing a
 * sysadmin notices in a log, and being noticed is how a polite crawler becomes a
 * blocked one.
 */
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
      COALESCE(d.budget_date, CURRENT_DATE) AS budget_date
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
    -- The probe never competes with the window for budget. If today's requests
    -- have already reached the off-window share, the probe simply does not run.
    AND (
      budget_date < (p_now AT TIME ZONE 'Europe/Istanbul')::date
      OR requests_today < floor(daily_request_budget * off_window_budget_share)
    );
$$;

COMMENT ON FUNCTION app.due_sources(timestamptz) IS
  'Sources whose next poll is due, with the tier. All scheduling knowledge lives in the sources row; pg_cron only enqueues what this returns.';

-- Recorded by the crawl worker when it starts a pass, so the cadence above is
-- measured from real attempts rather than from whether one happened to succeed.
CREATE OR REPLACE FUNCTION app.mark_source_polled(p_source_id uuid, p_tier public.crawl_tier)
RETURNS void
LANGUAGE sql
SET search_path = ''
AS $$
  UPDATE public.sources
     SET last_polled_in_window_at =
           CASE WHEN p_tier = 'in_window' THEN now() ELSE last_polled_in_window_at END,
         last_polled_off_window_at =
           CASE WHEN p_tier = 'off_window' THEN now() ELSE last_polled_off_window_at END
   WHERE id = p_source_id;
$$;

--------------------------------------------------------------------------------
-- 4. Remembering that a host asked us to slow down
--------------------------------------------------------------------------------
-- Retry-After only defers the next request. A host that rate-limits us once has
-- told us something about the whole day, and treating it as a one-off is how a
-- crawler keeps rediscovering the same limit until somebody blocks it outright.

ALTER TABLE domain_leases
  ADD COLUMN delay_multiplier numeric(4,2) NOT NULL DEFAULT 1.0,
  ADD CONSTRAINT domain_leases_multiplier_sane
    CHECK (delay_multiplier BETWEEN 1.0 AND 8.0);

COMMENT ON COLUMN domain_leases.delay_multiplier IS
  'Doubles on every rate limit, resets with the daily budget. Spreads one 429 across the rest of the day instead of forgetting it after one request.';

-- The lease now applies the multiplier, so a chastened domain is approached more
-- slowly by every worker without any of them having to know why.
CREATE OR REPLACE FUNCTION app.acquire_domain_lease(
  p_domain      text,
  p_worker      text,
  p_min_delay   interval,
  p_budget      integer,
  p_lease_ttl   interval DEFAULT interval '2 minutes'
) RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_today date := (now() AT TIME ZONE 'Europe/Istanbul')::date;
  v_claimed boolean := false;
BEGIN
  INSERT INTO public.domain_leases (domain) VALUES (p_domain)
  ON CONFLICT (domain) DO NOTHING;

  -- A new day forgives: the multiplier decays back to 1.0 with the budget, so a
  -- single bad afternoon does not slow a source down forever.
  UPDATE public.domain_leases
     SET delay_multiplier = 1.0
   WHERE domain = p_domain AND budget_date < v_today AND delay_multiplier > 1.0;

  WITH candidate AS (
    SELECT domain FROM public.domain_leases
    WHERE domain = p_domain
      AND (leased_by IS NULL OR lease_expires_at < now())
      AND next_allowed_at <= now()
      AND (circuit_open_until IS NULL OR circuit_open_until < now())
      AND (budget_date < v_today OR requests_today < p_budget)
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.domain_leases d
     SET leased_by        = p_worker,
         leased_at        = now(),
         lease_expires_at = now() + p_lease_ttl,
         requests_today   = CASE WHEN d.budget_date < v_today THEN 1 ELSE d.requests_today + 1 END,
         budget_date      = v_today,
         next_allowed_at  = now() + (p_min_delay * d.delay_multiplier)
    FROM candidate c
   WHERE d.domain = c.domain
  RETURNING true INTO v_claimed;

  RETURN coalesce(v_claimed, false);
END;
$$;

-- The new signature takes one more argument, and Postgres would treat that as a
-- second overload rather than a replacement - leaving every three-argument call
-- ambiguous, which fails at runtime rather than here.
DROP FUNCTION IF EXISTS app.release_domain_lease(text, boolean, interval, integer, interval);

CREATE OR REPLACE FUNCTION app.release_domain_lease(
  p_domain          text,
  p_succeeded       boolean,
  p_retry_after     interval DEFAULT NULL,
  p_failure_limit   integer DEFAULT 5,
  p_circuit_pause   interval DEFAULT interval '24 hours',
  -- Set when the host explicitly asked us to slow down (429/503). Distinct from
  -- an ordinary failure: a timeout says the route is unwell, a 429 says we are
  -- the problem, and only the second should change how we behave for the day.
  p_rate_limited    boolean DEFAULT false
) RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  UPDATE public.domain_leases
     SET leased_by            = NULL,
         leased_at            = NULL,
         lease_expires_at     = NULL,
         consecutive_failures = CASE WHEN p_succeeded THEN 0 ELSE consecutive_failures + 1 END,
         next_allowed_at      = greatest(next_allowed_at, now() + coalesce(p_retry_after, interval '0')),
         delay_multiplier     = CASE
           WHEN p_rate_limited THEN least(8.0, delay_multiplier * 2)
           ELSE delay_multiplier
         END,
         circuit_open_until   = CASE
           WHEN NOT p_succeeded AND consecutive_failures + 1 >= p_failure_limit
             THEN now() + p_circuit_pause
           WHEN p_succeeded THEN NULL
           ELSE circuit_open_until
         END
   WHERE domain = p_domain;
END;
$$;

--------------------------------------------------------------------------------
-- 5. The domain budget is the domain''s, not the source''s
--------------------------------------------------------------------------------
-- acquire_domain_lease is handed a budget by its caller, and the caller knew
-- only about one source. Two sources sharing a domain therefore shared a bucket
-- while each believed it had a full allowance, quietly doubling the ceiling for
-- exactly the hosts we have the most reason to be careful with.

CREATE OR REPLACE FUNCTION app.domain_daily_budget(p_domain text)
RETURNS integer
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT COALESCE(MIN(daily_request_budget), 10)
  FROM public.sources
  WHERE domain = p_domain AND status = 'active';
$$;

COMMENT ON FUNCTION app.domain_daily_budget(text) IS
  'The strictest budget among active sources on a domain. Politeness is a property of the host, not of our reason for visiting it.';

--------------------------------------------------------------------------------
-- 6. Scheduled jobs
--------------------------------------------------------------------------------
-- Every entry does one thing: enqueue. No logic lives in a cron expression,
-- because logic there cannot be tested, cannot be reviewed in a diff, and fails
-- without telling anyone.

SELECT cron.schedule(
  'crawl-due-sources', '*/5 * * * *',
  $cron$
    SELECT app.enqueue('crawl', jsonb_build_object('sourceId', source_id, 'tier', tier::text))
    FROM app.due_sources();
  $cron$
);

-- Hourly rather than at a fixed time: digest_hour_local is a per-firm setting,
-- so the job asks which firms have reached their hour in Istanbul terms.
SELECT cron.schedule(
  'bundle-digests', '5 * * * *',
  $cron$
    SELECT app.enqueue('deliver', jsonb_build_object('bundleForOrgId', org_id))
    FROM org_delivery_settings
    WHERE digest_hour_local = EXTRACT(hour FROM now() AT TIME ZONE 'Europe/Istanbul')::int;
  $cron$
);

SELECT cron.schedule(
  'learn-publication-windows', '20 3 * * *',
  $cron$ SELECT app.enqueue('crawl', jsonb_build_object('job', 'learn-windows')); $cron$
);

SELECT cron.schedule(
  'silence-check', '10 * * * *',
  $cron$ SELECT app.enqueue('notify', jsonb_build_object('job', 'silence-check')); $cron$
);

SELECT cron.schedule(
  'retention-sweep', '40 3 * * *',
  $cron$ SELECT app.enqueue('retention', jsonb_build_object('job', 'nightly')); $cron$
);

GRANT EXECUTE ON FUNCTION app.is_within_window(jsonb, timestamptz) TO mr_app;
GRANT EXECUTE ON FUNCTION app.domain_daily_budget(text) TO mr_app;
