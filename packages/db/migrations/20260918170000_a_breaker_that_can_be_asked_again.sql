-- A circuit breaker that lets one request through to find out.
--
-- kik.gov.tr answered 404 five times between 19:00 and 20:00 on 2026-09-18. The
-- breaker did exactly what it is for: it stopped asking, froze the domain for
-- twenty-four hours and raised a p2. By 23:20 the institution's endpoint was
-- answering 200 again - a maintenance window, an hour long.
--
-- And we would not have noticed until 17:08 the next day, because the rule that
-- closes the breaker is "the first successful request", and a frozen domain
-- cannot make one. The freeze feeds itself. An hour of the institution's
-- trouble costs us a day of theirs, and for a source read during business hours
-- that is a working day of publications missed.
--
-- So: half-open. After a short rest the breaker allows exactly one request, to
-- find out. It succeeds and everything resets; it fails and the rest starts
-- again, longer each time. The politeness is unchanged - one request per domain
-- at a time, the usual delay between them, the daily budget - and a single
-- probe every half hour is gentler than the schedule this source runs on
-- anyway.
--
-- The backoff is what keeps a genuinely dead endpoint from being asked all day:
-- 30 minutes, then an hour, then two, to a ceiling of six. A site that is down
-- for a week gets eight requests a day from us, not one every four minutes.

ALTER TABLE domain_leases
  ADD COLUMN circuit_probe_at timestamptz,
  ADD COLUMN circuit_probes integer NOT NULL DEFAULT 0;

COMMENT ON COLUMN domain_leases.circuit_probe_at IS
  'Devre açıkken tek bir deneme isteğine izin verilen an. Kurum toparlandıysa devreyi bu istek kapatır.';
COMMENT ON COLUMN domain_leases.circuit_probes IS
  'Bu donma sırasında kaç deneme yapıldı. Her başarısız deneme bir sonrakini geciktirir; ilk başarı sıfırlar.';

--------------------------------------------------------------------------------
-- How long to rest before asking again
--------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.circuit_probe_delay(p_probes integer)
RETURNS interval
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  -- 30 min, 1 h, 2 h, 4 h, 6 h, 6 h… A dead endpoint is asked eight times a day
  -- rather than once; a one-hour outage costs about half an hour.
  SELECT least(make_interval(mins => 30 * (2 ^ least(p_probes, 4))::int), interval '6 hours');
$$;

REVOKE ALL ON FUNCTION app.circuit_probe_delay(integer) FROM PUBLIC;

--------------------------------------------------------------------------------
-- The lease, which now has a third answer
--------------------------------------------------------------------------------
-- It used to be "yes" or "no". A frozen domain whose probe is due is a third
-- thing: yes, once, and we are watching what comes back.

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
$$;

--------------------------------------------------------------------------------
-- And a success closes it, wherever it came from
--------------------------------------------------------------------------------
-- `release_domain_lease` already reset `consecutive_failures` on success. It
-- did not clear the freeze, because until now nothing could succeed while
-- frozen. Now something can, and the whole point of letting it through is that
-- what comes back decides.

CREATE OR REPLACE FUNCTION app.release_domain_lease(
  p_domain   text,
  p_worker   text,
  p_ok       boolean,
  p_freeze   interval DEFAULT interval '24 hours',
  p_max_fail integer DEFAULT 5
) RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF p_ok THEN
    UPDATE public.domain_leases
       SET leased_by            = NULL,
           lease_expires_at     = NULL,
           consecutive_failures = 0,
           -- The institution answered. Whatever we thought was wrong is over.
           circuit_open_until   = NULL,
           circuit_probe_at     = NULL,
           circuit_probes       = 0,
           updated_at           = now()
     WHERE domain = p_domain;
    RETURN;
  END IF;

  UPDATE public.domain_leases
     SET leased_by            = NULL,
         lease_expires_at     = NULL,
         consecutive_failures = consecutive_failures + 1,
         circuit_open_until   = CASE
                                  WHEN consecutive_failures + 1 >= p_max_fail
                                  THEN now() + p_freeze
                                  ELSE circuit_open_until
                                END,
         updated_at           = now()
   WHERE domain = p_domain;
END;
$$;

COMMENT ON FUNCTION app.release_domain_lease(text, text, boolean, interval, integer) IS
  'Kiralamayı bırakır. Başarı devreyi kapatır ve deneme sayacını sıfırlar — donmuşken yapılan tek deneme de dahil. Başarısızlık sayacı artırır; eşiğe gelince domain donar.';
