-- Closes the findings raised by the Supabase security advisor after 0000-0002.
-- All six were real; two of them mattered a great deal.

--------------------------------------------------------------------------------
-- 1. Pin the search_path of the tenant-context function
--------------------------------------------------------------------------------
-- app.current_org_id() decides which rows every policy returns, so it is the most
-- security-sensitive function in the system. Without a fixed search_path, anyone
-- who can set search_path could shadow a referenced object and change what the
-- function resolves to. An empty path is safe here: current_setting and NULLIF
-- both live in pg_catalog, which is always searched.

CREATE OR REPLACE FUNCTION app.current_org_id() RETURNS uuid
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  SELECT NULLIF(current_setting('app.current_org_id', true), '')::uuid;
$$;

--------------------------------------------------------------------------------
-- 2. Close the PostgREST surface
--------------------------------------------------------------------------------
-- Supabase exposes the public schema over PostgREST, reachable with the anon key.
-- We never use PostgREST - the API talks plain Postgres as mr_app (CLAUDE.md,
-- portability rules) - so that surface is pure attack surface. Revoking it costs
-- us nothing and removes a whole class of exposure, including any table added
-- later that someone forgets to lock down.

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM anon, authenticated;
REVOKE USAGE ON SCHEMA public FROM anon, authenticated;

ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, authenticated;

--------------------------------------------------------------------------------
-- 3. Enable RLS on the global tables as well
--------------------------------------------------------------------------------
-- Defence in depth, on top of the revocations above. These tables hold no tenant
-- data, but "no tenant data" is not the same as "safe to publish": the source
-- catalogue exposes our crawl schedule and per-domain budgets, and the plan
-- tables expose commercial terms.
--
-- Policies are scoped TO mr_app, so the application still reads them while anon
-- and authenticated get nothing even if a future migration re-grants by accident.

ALTER TABLE sources                  ENABLE ROW LEVEL SECURITY;
ALTER TABLE plans                    ENABLE ROW LEVEL SECURITY;
ALTER TABLE plan_entitlements        ENABLE ROW LEVEL SECURITY;
ALTER TABLE retention_policies       ENABLE ROW LEVEL SECURITY;
ALTER TABLE processed_webhook_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY catalogue_read ON sources
  FOR SELECT TO mr_app USING (true);

CREATE POLICY catalogue_read ON plans
  FOR SELECT TO mr_app USING (true);

CREATE POLICY catalogue_read ON plan_entitlements
  FOR SELECT TO mr_app USING (true);

CREATE POLICY catalogue_read ON retention_policies
  FOR SELECT TO mr_app USING (true);

-- processed_webhook_events gets RLS and deliberately no policy: webhook handling
-- runs as the owner, and nothing else has any business reading payment events.
