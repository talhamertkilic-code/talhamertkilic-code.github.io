-- The closing entry names its action as the enum it is.
--
-- `CASE WHEN ... THEN 'account.closed' ELSE 'membership.left' END` is text, and
-- `audit_log.action` is `audit_action`. Postgres will cast a bare literal into
-- an enum column and will not cast the result of a CASE, so the insert failed
-- at the first close - caught by the live test that closes a firm rather than
-- by anything that reads the migration.

CREATE OR REPLACE FUNCTION app.close_account(p_user_id uuid)
RETURNS TABLE (outcome text, erased_recipients integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_org       uuid := app.current_org_id();
  v_role      public.membership_role;
  v_recipient record;
  v_erased    integer := 0;
BEGIN
  IF v_org IS NULL THEN
    RAISE EXCEPTION 'close_account needs a tenant context (see withTenant).'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT m.role INTO v_role
    FROM public.memberships m
   WHERE m.org_id = v_org AND m.user_id = p_user_id;

  IF v_role IS NULL THEN
    RAISE EXCEPTION 'Bu kişi bu büronun üyesi değil.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- The record of the closing is written before the closing, because the actor
  -- is about to stop being anybody.
  INSERT INTO public.audit_log (org_id, actor_user_id, action, subject_type, subject_id, metadata)
  VALUES (v_org, p_user_id,
          (CASE WHEN v_role = 'owner' THEN 'account.closed' ELSE 'membership.left' END)::public.audit_action,
          'organizations', v_org,
          jsonb_build_object('role', v_role::text));

  ------------------------------------------------------------------------------
  -- Somebody who is not the owner simply leaves.
  ------------------------------------------------------------------------------
  IF v_role <> 'owner' THEN
    DELETE FROM public.memberships m WHERE m.org_id = v_org AND m.user_id = p_user_id;

    -- Their identity goes only if this was their last firm; a lawyer who works
    -- with two firms and leaves one is not asking to disappear.
    IF NOT EXISTS (SELECT 1 FROM public.memberships m WHERE m.user_id = p_user_id) THEN
      PERFORM app.erase_user(p_user_id);
    END IF;

    RETURN QUERY SELECT 'left'::text, 0;
    RETURN;
  END IF;

  ------------------------------------------------------------------------------
  -- The owner closes the firm.
  ------------------------------------------------------------------------------

  -- Clients first: erased in place, so the ETK delivery records still reference
  -- a row while the person in it is gone.
  FOR v_recipient IN
    SELECT r.id FROM public.recipients r
     WHERE r.org_id = v_org AND r.email NOT LIKE '%@erased.invalid'
  LOOP
    IF app.erase_recipient(v_recipient.id) THEN
      v_erased := v_erased + 1;
    END IF;
  END LOOP;

  -- The mailbox key. Revoking is what drops it: app.forget_revoked_mailbox_key
  -- empties the column on the way through.
  UPDATE public.email_accounts
     SET revoked_at = now(), last_error = 'Büro kapatıldı.'
   WHERE org_id = v_org AND revoked_at IS NULL;

  -- The firm's own work. A draft that was never approved is nobody's evidence,
  -- so the row goes; one that was sent keeps its row for the delivery record
  -- and loses its text, exactly as the retention archive does.
  DELETE FROM public.drafts d
   WHERE d.org_id = v_org
     AND d.status::text NOT IN ('approved', 'queued', 'sent');

  UPDATE public.drafts d
     SET body_tr = NULL, body_en = NULL, body_de = NULL, lifecycle = 'archived'
   WHERE d.org_id = v_org AND d.body_tr IS NOT NULL;

  -- Everything else the firm set up. None of it is evidence of anything.
  DELETE FROM public.calendar_feeds      WHERE org_id = v_org;
  DELETE FROM public.watched_laws        WHERE org_id = v_org;
  DELETE FROM public.relevance_rules     WHERE org_id = v_org;
  DELETE FROM public.org_sources         WHERE org_id = v_org;
  DELETE FROM public.notification_preferences WHERE org_id = v_org;
  DELETE FROM public.org_delivery_settings    WHERE org_id = v_org;
  DELETE FROM public.oauth_states        WHERE org_id = v_org;
  DELETE FROM public.invitations         WHERE org_id = v_org;
  DELETE FROM public.deadline_reminders  WHERE org_id = v_org;
  DELETE FROM public.suppression_list    WHERE org_id = v_org;

  -- No live subscription, and none that could become live.
  UPDATE public.subscriptions
     SET status = 'cancelled', updated_at = now()
   WHERE org_id = v_org;

  -- Every identity that has no other firm to belong to.
  PERFORM app.erase_user(m.user_id)
     FROM public.memberships m
    WHERE m.org_id = v_org
      AND NOT EXISTS (
        SELECT 1 FROM public.memberships other
         WHERE other.user_id = m.user_id AND other.org_id <> v_org
      );

  UPDATE public.organizations
     SET closed_at = now(), dpa_accepted_at = NULL, dpa_accepted_by_user_id = NULL, updated_at = now()
   WHERE id = v_org;

  RETURN QUERY SELECT 'closed'::text, v_erased;
END;
$$;

REVOKE ALL ON FUNCTION app.close_account(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.close_account(uuid) TO mr_app;
