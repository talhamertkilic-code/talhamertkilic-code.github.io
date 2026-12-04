-- One of two owners leaves; only the last one closes the firm (2026-09-22).
--
-- Measured, in a rolled-back transaction as mr_app: owner A promotes a lawyer
-- to owner (PATCH /uyeler/:id, rol=owner - allowed, and the Team page speaks
-- of "the last owner"). Owner B then closes *their own* account. close_account saw
-- role = 'owner' and closed the firm: A, who founded it, erased; the assistant
-- erased; every client erased; the subscription cancelled. B asked to leave.
--
-- The panel's account dialog already treats an owner who is not the last one
-- as somebody who merely leaves; the database did something else. Now an owner with another owner
-- beside them leaves exactly as a lawyer or an assistant does (membership
-- gone, identity erased only if this was their last firm, audit
-- 'membership.left'). The last owner closes the firm as before: the right to
-- erasure (KVKK m.7) cannot depend on first finding a successor.
--
-- Body taken from 20260919150000; only the owner branch changes.

CREATE OR REPLACE FUNCTION app.close_account(p_user_id uuid)
 RETURNS TABLE(outcome text, erased_recipients integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_org       uuid := app.current_org_id();
  v_role      public.membership_role;
  v_leaves    boolean;
  v_recipient record;
  v_erased    integer := 0;
BEGIN
  -- Only as yourself. The id is a parameter because the worker has no session
  -- to read one from; a request does, and a request naming somebody else is an
  -- assistant closing the owner's firm - tried 2026-09-19, and the firm closed.
  IF app.called_by_app() AND p_user_id IS DISTINCT FROM app.current_user_id() THEN
    RAISE EXCEPTION 'Hesabı yalnızca kişinin kendisi kapatabilir ya da ondan ayrılabilir.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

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

  -- An owner with another owner beside them leaves; only the last one closes
  -- the firm. Decided under a lock on the firm's owners, so two owners closing
  -- at the same moment cannot each see the other and both walk out of a firm
  -- that then has nobody: the second waits, sees it is now the last, and closes.
  IF v_role = 'owner' THEN
    PERFORM 1 FROM public.memberships m WHERE m.org_id = v_org AND m.role = 'owner' FOR UPDATE;
  END IF;
  v_leaves := v_role <> 'owner' OR EXISTS (
    SELECT 1 FROM public.memberships m
     WHERE m.org_id = v_org AND m.role = 'owner' AND m.user_id <> p_user_id
  );

  -- The record of the closing is written before the closing, because the actor
  -- is about to stop being anybody.
  INSERT INTO public.audit_log (org_id, actor_user_id, action, subject_type, subject_id, metadata)
  VALUES (v_org, p_user_id,
          (CASE WHEN v_leaves THEN 'membership.left' ELSE 'account.closed' END)::public.audit_action,
          'organizations', v_org,
          jsonb_build_object('role', v_role::text));

  ------------------------------------------------------------------------------
  -- Somebody who is not the last owner simply leaves.
  ------------------------------------------------------------------------------
  IF v_leaves THEN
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
  -- The last owner closes the firm.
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
$function$;
