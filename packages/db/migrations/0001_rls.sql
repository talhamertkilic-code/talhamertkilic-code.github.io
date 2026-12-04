-- Row-level security: tenant isolation enforced by Postgres, never by application
-- code alone. See CLAUDE.md ("Mimari Değişmezler") and
-- docs/compliance/kvkk-veri-guvenligi-programi.md §2.1.2.
--
-- drizzle-kit manages table shape; policies live here, hand-written.

--------------------------------------------------------------------------------
-- 1. Application role
--------------------------------------------------------------------------------
-- The API connects as mr_app. It is deliberately NOT the table owner, because a
-- table owner bypasses RLS by default. Workers that must cross tenants (the
-- crawler, the summariser) use the owner connection and never accept a tenant id
-- from user input.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mr_app') THEN
    CREATE ROLE mr_app NOLOGIN;
  END IF;
END
$$;

--------------------------------------------------------------------------------
-- 2. Tenant context
--------------------------------------------------------------------------------
-- The API sets `app.current_org_id` once per request, inside the transaction, from
-- the verified JWT. Never from a query parameter, a header, or a request body.

CREATE SCHEMA IF NOT EXISTS app;
GRANT USAGE ON SCHEMA app TO mr_app;

CREATE OR REPLACE FUNCTION app.current_org_id() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.current_org_id', true), '')::uuid;
$$;

-- No tenant context means no rows. Failing closed matters: a forgotten
-- `set_config` must return nothing, not everything.
COMMENT ON FUNCTION app.current_org_id() IS
  'Tenant in scope for this transaction. NULL when unset, which every policy treats as "no access".';

--------------------------------------------------------------------------------
-- 3. Enable and force RLS
--------------------------------------------------------------------------------
-- FORCE also applies policies to the table owner, so an accidental owner
-- connection in the API path cannot quietly read across tenants.

ALTER TABLE organizations     ENABLE ROW LEVEL SECURITY;
ALTER TABLE memberships       ENABLE ROW LEVEL SECURITY;
ALTER TABLE users             ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_log         ENABLE ROW LEVEL SECURITY;
ALTER TABLE dsr_requests      ENABLE ROW LEVEL SECURITY;
ALTER TABLE subscriptions     ENABLE ROW LEVEL SECURITY;
ALTER TABLE usage_counters    ENABLE ROW LEVEL SECURITY;
ALTER TABLE org_sources       ENABLE ROW LEVEL SECURITY;
ALTER TABLE recipients        ENABLE ROW LEVEL SECURITY;
ALTER TABLE suppression_list  ENABLE ROW LEVEL SECURITY;

ALTER TABLE memberships       FORCE ROW LEVEL SECURITY;
ALTER TABLE audit_log         FORCE ROW LEVEL SECURITY;
ALTER TABLE dsr_requests      FORCE ROW LEVEL SECURITY;
ALTER TABLE subscriptions     FORCE ROW LEVEL SECURITY;
ALTER TABLE usage_counters    FORCE ROW LEVEL SECURITY;
ALTER TABLE org_sources       FORCE ROW LEVEL SECURITY;
ALTER TABLE recipients        FORCE ROW LEVEL SECURITY;
ALTER TABLE suppression_list  FORCE ROW LEVEL SECURITY;

--------------------------------------------------------------------------------
-- 4. Policies on tenant-scoped tables
--------------------------------------------------------------------------------

CREATE POLICY org_isolation ON organizations
  USING (id = app.current_org_id())
  WITH CHECK (id = app.current_org_id());

CREATE POLICY org_isolation ON memberships
  USING (org_id = app.current_org_id())
  WITH CHECK (org_id = app.current_org_id());

CREATE POLICY org_isolation ON dsr_requests
  USING (org_id = app.current_org_id())
  WITH CHECK (org_id = app.current_org_id());

CREATE POLICY org_isolation ON subscriptions
  USING (org_id = app.current_org_id())
  WITH CHECK (org_id = app.current_org_id());

CREATE POLICY org_isolation ON usage_counters
  USING (org_id = app.current_org_id())
  WITH CHECK (org_id = app.current_org_id());

CREATE POLICY org_isolation ON org_sources
  USING (org_id = app.current_org_id())
  WITH CHECK (org_id = app.current_org_id());

CREATE POLICY org_isolation ON recipients
  USING (org_id = app.current_org_id())
  WITH CHECK (org_id = app.current_org_id());

CREATE POLICY org_isolation ON suppression_list
  USING (org_id = app.current_org_id())
  WITH CHECK (org_id = app.current_org_id());

-- A user row is visible only to someone sharing the tenant in scope.
CREATE POLICY org_isolation ON users
  USING (
    EXISTS (
      SELECT 1 FROM memberships m
      WHERE m.user_id = users.id AND m.org_id = app.current_org_id()
    )
  );

-- The audit log is append-only for the application: it may insert and read its
-- own tenant's entries, but never update or delete them. An audit trail that the
-- application can rewrite is not an audit trail
-- (docs/compliance/kvkk-veri-guvenligi-programi.md §1.4.4).
CREATE POLICY audit_read ON audit_log
  FOR SELECT USING (org_id = app.current_org_id());

CREATE POLICY audit_append ON audit_log
  FOR INSERT WITH CHECK (org_id = app.current_org_id());

--------------------------------------------------------------------------------
-- 5. Grants
--------------------------------------------------------------------------------

GRANT SELECT, INSERT, UPDATE, DELETE ON
  organizations, memberships, dsr_requests, subscriptions, usage_counters,
  org_sources, recipients, suppression_list
TO mr_app;

-- Audit log: insert and read only. No UPDATE, no DELETE - retention deletion runs
-- as the owner, from the scheduled job.
GRANT SELECT, INSERT ON audit_log TO mr_app;

GRANT SELECT ON users TO mr_app;

-- Global catalogues: readable by every tenant, writable by none of them.
GRANT SELECT ON sources, plans, plan_entitlements, retention_policies TO mr_app;

-- processed_webhook_events is service-only and is deliberately granted to nobody:
-- webhook handling runs as the owner.

--------------------------------------------------------------------------------
-- 6. Defaults for tables added later
--------------------------------------------------------------------------------
-- A new tenant-scoped table must repeat the ENABLE/FORCE/POLICY block above.
-- The isolation regression test (packages/db/src/rls.test.ts) fails if any table
-- carrying org_id is missing a policy, so this cannot be forgotten silently.
