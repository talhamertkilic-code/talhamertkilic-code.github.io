-- The firm is read once per query, not once per row.
--
-- Every tenant policy says `org_id = app.current_org_id()`. The function has a
-- SET search_path clause, which keeps PostgreSQL from inlining it, so wherever
-- the comparison is not an index condition it is a function call per row.
-- Measured 2026-10-06 as mr_app on `recipients`:
--
--   Index Cond: (org_id = app.current_org_id())                      once
--   Filter: app.org_has_entitlement(app.current_org_id(), '...')     per row
--
-- The second line is the one that costs: the restrictive policy on recipients
-- asks the entitlement - a read of subscriptions, plans and plan_entitlements -
-- for every client row the firm has. On a sequential scan the first line is
-- per row as well.
--
-- Wrapped in a scalar sub-select each becomes an InitPlan, evaluated once per
-- statement. The value cannot change within a statement (the setting is
-- transaction-local and the entitlement is the firm's, not the row's), so this
-- is the same rule, asked once. Raised by an outside review the same day; the
-- policies are otherwise unchanged - same names, same commands, same roles.

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'calendar_feeds', 'deadline_reminders', 'deliveries', 'delivery_items',
    'draft_recipients', 'draft_revisions', 'drafts', 'dsr_requests',
    'email_accounts', 'invitations', 'legal_acceptances', 'memberships',
    'notification_preferences', 'org_delivery_settings', 'org_sources',
    'partner_inquiries', 'recipients', 'relevance_rules', 'subscriptions',
    'suppression_list', 'watched_law_notices', 'watched_laws'
  ] LOOP
    EXECUTE format(
      'ALTER POLICY org_isolation ON public.%I
         USING (org_id = (SELECT app.current_org_id()))
         WITH CHECK (org_id = (SELECT app.current_org_id()))',
      t
    );
  END LOOP;
END;
$$;

ALTER POLICY org_isolation ON organizations
  USING (id = (SELECT app.current_org_id()))
  WITH CHECK (id = (SELECT app.current_org_id()));

ALTER POLICY org_isolation ON users
  USING (EXISTS (
    SELECT 1 FROM memberships m
     WHERE m.user_id = users.id AND m.org_id = (SELECT app.current_org_id())
  ));

ALTER POLICY recipients_require_delivery_package ON recipients
  USING (
    org_id = (SELECT app.current_org_id())
    AND (SELECT app.org_has_entitlement(app.current_org_id(), 'client_delivery.enabled'))
  )
  WITH CHECK (
    org_id = (SELECT app.current_org_id())
    AND (SELECT app.org_has_entitlement(app.current_org_id(), 'client_delivery.enabled'))
  );

ALTER POLICY audit_read ON audit_log
  USING (org_id = (SELECT app.current_org_id()));

ALTER POLICY audit_append ON audit_log
  WITH CHECK (org_id = (SELECT app.current_org_id()));

-- Every tenant policy is in the list above. A policy that still calls the
-- function bare is one this file missed, and the migration says so rather than
-- leaving it to be found by a profiler.
DO $$
DECLARE
  missed text;
BEGIN
  -- The two wrapped forms are taken out first; whatever call is left is bare.
  SELECT string_agg(p.tablename || '.' || p.policyname, ', ') INTO missed
    FROM pg_policies p
    CROSS JOIN LATERAL (VALUES (coalesce(p.qual, '')), (coalesce(p.with_check, ''))) AS e(expr)
   WHERE p.schemaname = 'public'
     AND regexp_replace(
           e.expr,
           'SELECT app\.(current_org_id\(\)|org_has_entitlement\(app\.current_org_id\(\))',
           '', 'g'
         ) ~ 'app\.current_org_id\(\)';
  IF missed IS NOT NULL THEN
    RAISE EXCEPTION 'Policies still reading the firm per row: %', missed;
  END IF;
END;
$$;
