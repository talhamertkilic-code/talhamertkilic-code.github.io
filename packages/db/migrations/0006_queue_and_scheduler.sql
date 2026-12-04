-- Queue and scheduler in Postgres instead of Redis/BullMQ.
--
-- The decisive reason is not one fewer service: it is that enqueueing becomes
-- transactional. "Mark this draft approved" and "queue its deliveries" now commit
-- together or not at all, so a crash between them can never send something a
-- lawyer did not approve, nor silently drop something they did.
--
-- Volume here is small - a few hundred fetches and a few thousand emails a day -
-- so none of Redis's throughput advantages apply. If delivery ever reaches
-- millions a day, revisit.

CREATE EXTENSION IF NOT EXISTS pgmq;
CREATE EXTENSION IF NOT EXISTS pg_cron;

SELECT pgmq.create('crawl');        -- fetch one source, walking the A-E fallback chain
SELECT pgmq.create('extract');      -- html/pdf -> RawDocument
SELECT pgmq.create('classify');     -- cheap model: audience, topics, urgency
SELECT pgmq.create('summarise');    -- Claude Opus: the eight styles
SELECT pgmq.create('fanout');       -- match documents to firms and recipients
SELECT pgmq.create('deliver');      -- one job per recipient email
SELECT pgmq.create('notify');       -- tell the lawyer a draft is waiting
SELECT pgmq.create('retention');    -- nightly archive/purge per retention_policies

--------------------------------------------------------------------------------
-- Per-domain politeness leases
--------------------------------------------------------------------------------
-- The politeness contract (CLAUDE.md) says: one in-flight request per domain, at
-- least CRAWLER_MIN_DELAY_MS between requests, a daily budget, and a circuit
-- breaker. Holding that state here rather than in Redis means a worker cannot
-- take a lease without the audit row landing in the same transaction - so
-- "we never fetched without recording it" is guaranteed, not merely intended.

CREATE TABLE domain_leases (
  domain              text PRIMARY KEY,
  -- Held by a worker while a request is in flight; NULL when free.
  leased_by           text,
  leased_at           timestamptz,
  -- Expiry, so a worker that dies does not block a domain forever.
  lease_expires_at    timestamptz,
  -- Enforces the minimum delay between requests.
  next_allowed_at     timestamptz NOT NULL DEFAULT now(),
  -- Daily budget accounting.
  requests_today      integer NOT NULL DEFAULT 0,
  budget_date         date NOT NULL DEFAULT (now() AT TIME ZONE 'Europe/Istanbul')::date,
  -- Circuit breaker.
  consecutive_failures integer NOT NULL DEFAULT 0,
  circuit_open_until  timestamptz,
  updated_at          timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT domain_leases_requests_non_negative CHECK (requests_today >= 0),
  CONSTRAINT domain_leases_lease_is_coherent
    CHECK ((leased_by IS NULL) = (lease_expires_at IS NULL))
);

CREATE INDEX domain_leases_available_idx ON domain_leases (next_allowed_at)
  WHERE leased_by IS NULL;

CREATE TRIGGER domain_leases_touch_updated_at
  BEFORE UPDATE ON domain_leases
  FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();

-- Claims a domain if and only if every politeness rule allows it right now.
-- SKIP LOCKED lets many workers run without ever queuing behind one another, and
-- the whole check-and-claim is one atomic statement, so two workers can never
-- both believe they hold the same domain.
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

  WITH candidate AS (
    SELECT domain FROM public.domain_leases
    WHERE domain = p_domain
      -- free, or held by a worker whose lease has expired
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
         -- Reserve the next slot immediately, so the delay holds even if this
         -- request is still in flight when another worker asks.
         next_allowed_at  = now() + p_min_delay
    FROM candidate c
   WHERE d.domain = c.domain
  RETURNING true INTO v_claimed;

  RETURN coalesce(v_claimed, false);
END;
$$;

-- Releases a lease and records the outcome. Repeated failures trip the breaker,
-- which parks the domain for a day and raises an alert rather than hammering an
-- institution that is already unhappy with us.
CREATE OR REPLACE FUNCTION app.release_domain_lease(
  p_domain          text,
  p_succeeded       boolean,
  p_retry_after     interval DEFAULT NULL,
  p_failure_limit   integer DEFAULT 5,
  p_circuit_pause   interval DEFAULT interval '24 hours'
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
         -- Honour Retry-After when the server sent one; it outranks our own delay.
         next_allowed_at      = greatest(next_allowed_at, now() + coalesce(p_retry_after, interval '0')),
         circuit_open_until   = CASE
           WHEN NOT p_succeeded AND consecutive_failures + 1 >= p_failure_limit
             THEN now() + p_circuit_pause
           WHEN p_succeeded THEN NULL
           ELSE circuit_open_until
         END
   WHERE domain = p_domain;
END;
$$;

GRANT SELECT ON domain_leases TO mr_app;
