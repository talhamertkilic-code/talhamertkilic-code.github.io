-- No requests between 00:00 and 06:00 Istanbul - enforced where requests are
-- made, not only where they are scheduled.
--
-- The /bot page, which every request points institutions to, says: "gece
-- 00:00-06:00 arası hiç istek yapmayız". CLAUDE.md's politeness contract says
-- the same. Measured 2026-09-19: 45 requests in those hours over ten days -
-- bddk, epdk, tuik, the Gazette, kik and others - on the nights the worker was
-- draining a backlog or retrying.
--
-- The rule existed, in app.due_sources, which decides what to put on the queue.
-- Nothing checked it at the moment of the request. A message queued at 23:55 and
-- read at 00:40 fetched at 00:40; so did a retry, a backlog drained by a worker
-- restarted at one in the morning, and a half-open circuit probe (20260918170000)
-- whose half hour happened to end at three.
--
-- Every request holds a domain lease first - index, item, PDF, browser render,
-- POST, probe - so the lease refuses. The only request made before the lease is
-- robots.txt, and the pipeline asks app.is_quiet_hour before that too. A refused
-- lease is "not yet", so queued work simply waits for six o'clock.

CREATE OR REPLACE FUNCTION app.is_quiet_hour(p_at timestamptz DEFAULT now())
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT EXTRACT(hour FROM p_at AT TIME ZONE 'Europe/Istanbul') < 6;
$$;

COMMENT ON FUNCTION app.is_quiet_hour(timestamptz) IS
  'İstanbul saatiyle 00:00-06:00 arası mı? Bu saatlerde hiçbir kuruma istek yapılmaz; /bot sayfasında kurumlara verilen söz.';

REVOKE ALL ON FUNCTION app.is_quiet_hour(timestamptz) FROM PUBLIC;

-- The lease itself: the live definition, with the guard added after BEGIN.

CREATE OR REPLACE FUNCTION app.acquire_domain_lease(p_domain text, p_worker text, p_min_delay interval, p_budget integer, p_lease_ttl interval DEFAULT '00:02:00'::interval)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  v_today date := (now() AT TIME ZONE 'Europe/Istanbul')::date;
  v_claimed boolean := false;
BEGIN
  -- Nothing between 00:00 and 06:00 Istanbul, whatever asks. due_sources has
  -- never scheduled a crawl in those hours, but scheduling is not the request:
  -- a message queued at 23:55 and read at 00:40, a retry, a backlog drained by a
  -- worker that came back at one in the morning, a half-open probe that fell due
  -- at three - 45 requests in ten days, measured 2026-09-19, against a page that
  -- tells every institution we make none. The lease is what every request has
  -- to hold, so the rule lives here.
  IF app.is_quiet_hour(now()) THEN
    RETURN false;
  END IF;

  INSERT INTO public.domain_leases (domain) VALUES (p_domain)
  ON CONFLICT (domain) DO NOTHING;

  -- A new day forgives: the multiplier decays back to 1.0 with the budget, so a
  -- single bad afternoon does not slow a source down forever.
  UPDATE public.domain_leases
     SET delay_multiplier = 1.0
   WHERE domain = p_domain AND budget_date < v_today AND delay_multiplier > 1.0;

  -- The first time a freeze is seen, decide when to knock again.
  UPDATE public.domain_leases
     SET circuit_probe_at = now() + app.circuit_probe_delay(circuit_probes)
   WHERE domain = p_domain
     AND circuit_open_until IS NOT NULL
     AND circuit_open_until > now()
     AND circuit_probe_at IS NULL;

  WITH candidate AS (
    SELECT domain FROM public.domain_leases
    WHERE domain = p_domain
      AND (leased_by IS NULL OR lease_expires_at < now())
      AND next_allowed_at <= now()
      AND (budget_date < v_today OR requests_today < p_budget)
      AND (
        -- Not frozen at all.
        circuit_open_until IS NULL OR circuit_open_until < now()
        -- Or frozen, and the one probe is due. Counted against the daily budget
        -- like any other request, because it is one.
        OR (circuit_probe_at IS NOT NULL AND circuit_probe_at <= now())
      )
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.domain_leases d
     SET leased_by        = p_worker,
         leased_at        = now(),
         lease_expires_at = now() + p_lease_ttl,
         requests_today   = CASE WHEN d.budget_date < v_today THEN 1 ELSE d.requests_today + 1 END,
         budget_date      = v_today,
         next_allowed_at  = now() + (p_min_delay * d.delay_multiplier),
         -- A probe taken is a probe spent: the next one is further away, and it
         -- is cleared here so a second worker cannot take the same one.
         circuit_probes   = CASE
                              WHEN d.circuit_open_until IS NOT NULL AND d.circuit_open_until > now()
                              THEN d.circuit_probes + 1 ELSE d.circuit_probes END,
         circuit_probe_at = CASE
                              WHEN d.circuit_open_until IS NOT NULL AND d.circuit_open_until > now()
                              THEN now() + app.circuit_probe_delay(d.circuit_probes + 1)
                              ELSE d.circuit_probe_at END
    FROM candidate c
   WHERE d.domain = c.domain
  RETURNING true INTO v_claimed;

  RETURN coalesce(v_claimed, false);
END;
$function$;
