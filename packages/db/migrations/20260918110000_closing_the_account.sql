-- Closing the account.
--
-- The panel's Hesabım page has said "hesabınızı ve verilerinizi hemen
-- kapatabilirsiniz" for as long as it has existed, and there was nothing behind
-- it. That is a promise with no mechanism, and under KVKK m.7 it is also a duty
-- with no mechanism: a person who asks for their data to be erased is entitled
-- to it, and a firm that closes is entitled to take its work with it.
--
-- Two different things wear the same button, so they are two different paths.
-- A member who is not the owner *leaves*: their membership goes and the firm
-- carries on without them. The owner *closes the firm*, and everything it holds
-- goes with it.
--
-- What does not go, and why. This is the part worth arguing, because "delete
-- everything" and "keep what the law requires" are the same sentence read from
-- two ends:
--
--   audit_log     KVKK accountability. Three years, and the closure is itself
--                 one of the entries. An account that could erase the record of
--                 its own actions is an account that could erase the record of
--                 anything.
--   deliveries    ETK proof. The burden of showing that a commercial message
--                 was consented to is the *firm's*, for three years, and it is
--                 discharged with these rows. They reference recipients, which
--                 is why a recipient is erased in place rather than deleted -
--                 the row survives, the person does not (app.erase_recipient).
--   trial_claims  A salted hash of a normalised mailbox, and permanent by
--                 design: the trial is once per mailbox *including* after the
--                 account is deleted, which is the whole reason it outlives it.
--   subscriptions Billing history. No personal data - a plan, a status and two
--                 dates.
--   memberships   Who was in this firm. Kept, but pointing at users whose
--                 identity has been erased, so it says "somebody was here"
--                 rather than who.
--
-- Everything else the firm holds is erased or deleted, and the organisation row
-- stays with `closed_at` set rather than being deleted, because deleting it
-- cascades into audit_log and deliveries - measured, not assumed - and would
-- destroy exactly the two things that have to survive.
--
-- There is no grace period and no undo. A firm that asks to be closed is closed
-- in that transaction, and the identity that could sign back in is gone in the
-- same one. The API asks for a typed confirmation instead.

ALTER TABLE organizations
  ADD COLUMN closed_at timestamptz;

COMMENT ON COLUMN organizations.closed_at IS
  'Büro kapatıldığında dolar. Satır silinmez: silinmesi audit_log ve deliveries kayıtlarını de beraberinde götürür, oysa saklanması gereken tam olarak o ikisidir.';

--------------------------------------------------------------------------------
-- A closed firm is not a firm anybody can sign in to
--------------------------------------------------------------------------------
-- The identities are erased as part of closing, so nothing should resolve here
-- anyway. This is the second lock: `app.resolve_membership` is the one call
-- every authenticated request makes, and a closed firm answers it the way a
-- deleted one would - with nothing.

CREATE OR REPLACE FUNCTION app.resolve_membership(p_auth_subject text)
RETURNS TABLE (
  user_id             uuid,
  org_id              uuid,
  role                public.membership_role,
  email               text,
  plan_key            text,
  subscription_status text,
  period_end          timestamptz,
  subscription_live   boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT u.id, m.org_id, m.role, u.email,
         coalesce(p.key, 'solo'),
         coalesce(s.status::text, 'expired'),
         s.current_period_end,
         app.subscription_is_live(m.org_id)
  FROM public.users u
  JOIN public.memberships m ON m.user_id = u.id
  JOIN public.organizations o ON o.id = m.org_id AND o.closed_at IS NULL
  LEFT JOIN public.subscriptions s ON s.org_id = m.org_id
  LEFT JOIN public.plans p ON p.id = s.plan_id
  WHERE u.auth_subject = p_auth_subject
  ORDER BY m.created_at
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION app.resolve_membership(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.resolve_membership(text) TO mr_app;

--------------------------------------------------------------------------------
-- Erasing one person's identity
--------------------------------------------------------------------------------
-- Random replacement rather than a hash, for the same reason app.erase_recipient
-- uses one: a hash of an address is still derived from the address, and
-- somebody holding a list of addresses can walk it.
--
-- `auth_subject` goes too, and that is the part that matters operationally: it
-- is what a bearer token resolves through, so replacing it is what makes
-- signing back in impossible rather than merely unhelpful.

CREATE OR REPLACE FUNCTION app.erase_user(p_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tag text := encode(public.gen_random_bytes(16), 'hex');
BEGIN
  UPDATE public.users
     SET email = 'kapatildi-' || v_tag || '@erased.invalid',
         auth_subject = 'kapatildi-' || v_tag,
         updated_at = now()
   WHERE id = p_user_id
     AND email NOT LIKE '%@erased.invalid';
  RETURN FOUND;
END;
$$;

COMMENT ON FUNCTION app.erase_user(uuid) IS
  'Kişinin kimliğini yerinde siler: adres ve auth_subject rastgele bir değere döner, satır kalır. Geri alınamaz; aynı kişi yeniden kaydolursa yeni bir kullanıcıdır.';

REVOKE ALL ON FUNCTION app.erase_user(uuid) FROM PUBLIC;

--------------------------------------------------------------------------------
-- Closing
--------------------------------------------------------------------------------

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
          CASE WHEN v_role = 'owner' THEN 'account.closed' ELSE 'membership.left' END,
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

COMMENT ON FUNCTION app.close_account(uuid) IS
  'Hesabı kapatır. Sahip değilse yalnızca bürodan ayrılır; sahipse büronun tuttuğu her şey silinir ya da anonimleştirilir. Kalanlar: denetim kaydı (KVKK hesap verebilirlik, 3 yıl), gönderim kanıtı (ETK, 3 yıl), abonelik geçmişi ve deneme hakkı özeti. Geri alınamaz.';

REVOKE ALL ON FUNCTION app.close_account(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.close_account(uuid) TO mr_app;
