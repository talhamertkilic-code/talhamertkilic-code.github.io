-- What the API may change, decided by the database.
--
-- A probe on 2026-09-19 asked, as mr_app inside a tenant, what an assistant
-- could do that the API would not let them. The answers, before this file:
--
--   close_account(<the owner's id>)          the firm was closed
--   accept_dpa(<org>, <the owner's id>)      the DPA was accepted "by the owner"
--   erase_recipient(<any id, any firm>)      no tenant check at all; dsr.ts
--                                            checks first, the function never did
--   insert into invitations (..., 'lawyer')  a second account, accepted through
--                                            app.accept_invitation, became a
--                                            lawyer - an approver
--
-- and, as anybody with the role, no matter who:
--
--   update subscriptions set status = 'active', current_period_end = '2099-01-01'
--   update organizations set dpa_accepted_at = now()
--   delete from suppression_list             a client who said stop, un-said
--   delete from usage_counters / org_sources
--
-- Two different kinds of fix, and the difference matters.
--
-- The GUCs this project uses - app.current_org_id, app.current_user_id - are
-- set by whoever holds the connection. Against a caller running SQL of their
-- own choosing as mr_app, a check that reads them proves nothing: they would
-- set them to whatever passes. What protects against that caller is privilege.
-- So the billing and KVKK state that the API never writes is taken away from
-- the role entirely. Traced before revoking: every SQL function that writes
-- these five tables is SECURITY DEFINER (sign_up, choose_trial_plan,
-- close_account, accept_dpa, sync_client_delivery_freeze), so none of them
-- notices; the only TypeScript writers run on the worker's owner connection
-- (backfill.ts for organizations, honourUnsubscribe for suppression_list).
--
-- The rest is the other threat: a route that forgets its role check, a caller
-- that passes the wrong id. There the session is honest and the checks hold,
-- and they are what CLAUDE.md asks for - a permission in the application is
-- bypassed the day a second path to the table opens. Those checks read
-- app.current_user_id, which withTenant now sets, and they fail closed.

--------------------------------------------------------------------------------
-- Billing and KVKK state: read by the API, written by nobody on its behalf
--------------------------------------------------------------------------------

REVOKE INSERT, UPDATE, DELETE ON subscriptions    FROM mr_app;
REVOKE INSERT, UPDATE, DELETE ON organizations    FROM mr_app;
REVOKE INSERT, UPDATE, DELETE ON suppression_list FROM mr_app;
REVOKE INSERT, UPDATE, DELETE ON usage_counters   FROM mr_app;
REVOKE INSERT, UPDATE, DELETE ON org_sources      FROM mr_app;

--------------------------------------------------------------------------------
-- Was this called from a request?
--------------------------------------------------------------------------------
-- Inside a SECURITY DEFINER function current_user is always the owner, so it
-- cannot answer this. Measured 2026-09-19: the API's own connection shows
-- session_user = mr_app; a test that does SET ROLE mr_app shows the owner as
-- session_user but role = mr_app. Either one means a request.

CREATE OR REPLACE FUNCTION app.called_by_app()
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT session_user = 'mr_app'
      OR coalesce(current_setting('role', true), '') = 'mr_app';
$$;

COMMENT ON FUNCTION app.called_by_app() IS
  'Bu çağrı bir HTTP isteğinden mi geliyor? SECURITY DEFINER fonksiyonların içinde current_user her zaman sahiptir; bu fonksiyon asıl bağlantıya bakar.';

REVOKE ALL ON FUNCTION app.called_by_app() FROM PUBLIC;

--------------------------------------------------------------------------------
-- Invitations are membership, one step removed
--------------------------------------------------------------------------------
-- 20260919130000 put the owner check on memberships. app.accept_invitation is
-- SECURITY DEFINER and turns any invitation row into a membership, so the
-- invitation row is where that check has to be as well - otherwise the rule is
-- one table away from its own bypass. The CHECK on invitations already keeps
-- 'owner' out; this keeps anybody but an owner from issuing one at all.

CREATE TRIGGER invitations_actor_must_administer
  BEFORE INSERT OR UPDATE OR DELETE ON invitations
  FOR EACH ROW EXECUTE FUNCTION app.assert_actor_may_write('owner', 'davet yönetimi');

--------------------------------------------------------------------------------
-- Three SECURITY DEFINER functions that believed the id they were given
--------------------------------------------------------------------------------
-- Each definition below is the live one, taken from the catalogue with its
-- guard added after BEGIN. Nothing else in the bodies changes.

CREATE OR REPLACE FUNCTION app.close_account(p_user_id uuid)
 RETURNS TABLE(outcome text, erased_recipients integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_org       uuid := app.current_org_id();
  v_role      public.membership_role;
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
$function$;

CREATE OR REPLACE FUNCTION app.accept_dpa(p_org_id uuid, p_user_id uuid)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_at timestamptz;
BEGIN
  -- The owner check below asks whether p_user_id is an owner, and an assistant
  -- can name the owner. Tried 2026-09-19: the contract was accepted on the
  -- owner's behalf by somebody who is not the owner. So the signer must also be
  -- whoever is asking, in the firm they are asking about.
  IF app.called_by_app()
     AND (p_user_id IS DISTINCT FROM app.current_user_id()
          OR p_org_id IS DISTINCT FROM app.current_org_id()) THEN
    RAISE EXCEPTION 'Veri İşleyen Sözleşmesini büro sahibi yalnızca kendi adına kabul edebilir.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- The owner alone. Accepting this is signing a contract on the firm's behalf,
  -- which is not something a lawyer or an assistant does incidentally.
  IF NOT EXISTS (
    SELECT 1 FROM public.memberships m
    WHERE m.org_id = p_org_id AND m.user_id = p_user_id AND m.role = 'owner'
  ) THEN
    RAISE EXCEPTION 'Veri İşleyen Sözleşmesini yalnızca büro sahibi kabul edebilir.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  UPDATE public.organizations
     SET dpa_accepted_at = COALESCE(dpa_accepted_at, now()),
         dpa_accepted_by_user_id = COALESCE(dpa_accepted_by_user_id, p_user_id)
   WHERE id = p_org_id
  RETURNING dpa_accepted_at INTO v_at;

  INSERT INTO public.audit_log (org_id, actor_user_id, action, subject_type, subject_id, metadata)
  VALUES (p_org_id, p_user_id, 'org.dpa_accepted', 'organizations', p_org_id,
          jsonb_build_object('acceptedAt', v_at));

  RETURN v_at;
END;
$function$;

CREATE OR REPLACE FUNCTION app.erase_recipient(p_recipient_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_token  text;
  v_erased integer;
  v_role   public.membership_role;
BEGIN
  -- The tenant, checked here and not only by the caller. dsr.ts confirms
  -- ownership before calling and says why; a check that lives in one caller is
  -- the check the next caller forgets, and this function is SECURITY DEFINER,
  -- so RLS is not there to catch it. The worker's retention sweep sets no
  -- tenant - it crosses firms by design, as the owner - so neither check below
  -- applies to it.
  IF app.current_org_id() IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.recipients r
     WHERE r.id = p_recipient_id AND r.org_id = app.current_org_id()
  ) THEN
    RAISE EXCEPTION 'Bu kayıt bu büroya ait değil.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- From a request, erasing somebody's personal data is a lawyer's or the
  -- owner's decision - the same rule as APPROVER_ROLES on the KVKK route.
  IF app.called_by_app() THEN
    IF app.current_org_id() IS NULL THEN
      RAISE EXCEPTION 'erase_recipient needs a tenant context (see withTenant).'
        USING ERRCODE = 'insufficient_privilege';
    END IF;

    SELECT m.role INTO v_role
      FROM public.memberships m
     WHERE m.org_id = app.current_org_id() AND m.user_id = app.current_user_id();

    IF v_role IS NULL OR v_role NOT IN ('owner', 'lawyer') THEN
      RAISE EXCEPTION 'Kişisel veriyi yalnızca avukat ya da büro sahibi silebilir.'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;

  v_token := replace(gen_random_uuid()::text, '-', '');

  UPDATE public.recipients
     SET email = 'silindi-' || v_token || '@erased.invalid',
         topic_interests = '{}',
         sectors = '{}',
         licenses = '{}',
         language = 'tr',
         -- Kept: consent_source and consent_at are facts about the consent, not
         -- about the person, and ETK requires the firm to be able to evidence them.
         consent_evidence = NULL,
         unsubscribe_token = 'erased-' || v_token,
         deleted_at = COALESCE(deleted_at, now()),
         updated_at = now()
   WHERE id = p_recipient_id
     AND email NOT LIKE 'silindi-%@erased.invalid';

  GET DIAGNOSTICS v_erased = ROW_COUNT;
  RETURN v_erased > 0;
END;
$function$;
