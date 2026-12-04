-- One person, one firm.
--
-- The schema allowed a person in several firms, and nothing else did:
--
--   app.resolve_membership takes the oldest membership (ORDER BY created_at
--   LIMIT 1), and there is no way to choose another - so a second firm's seat is
--   taken by somebody who can never act in it.
--
--   notification_preferences is unique on user_id alone, so the second firm
--   never gets a row for them either.
--
-- And the invitation path produced exactly that state every time. POST /kayit
-- with an invitation token called app.register first - which founds a firm,
-- makes the person its owner and claims a trial on their name - and only then
-- app.accept_invitation. The invited colleague signed in to an empty firm of
-- their own, the inviting firm lost a seat, and the response said "joined".
-- An outside review (2026-10-06) reported the half-built multi-firm state and
-- recommended this rule for the MVP; tracing the cause found the invitation
-- path above. No live row has two memberships, so the rule can be a constraint.
--
-- Three parts:
--
--   1. A unique index on memberships(user_id), replacing the plain one. Whatever
--      path writes a second membership, the table refuses it.
--
--   2. app.accept_invitation refuses somebody who already belongs to a firm,
--      before it spends the invitation - a clear sentence rather than the
--      index's unique_violation.
--
--   3. app.register_by_invitation: a person and their membership in the
--      inviting firm, in one statement, and nothing else - no firm, no trial
--      claim, no subscription. A bad token undoes the whole registration, so a
--      failed invitation never leaves behind an account that founded a firm.
--
-- Reversible when switching firms is built: drop the index, and resolve_membership
-- learns to be told which firm.

--------------------------------------------------------------------------------
-- 1. The constraint
--------------------------------------------------------------------------------

CREATE UNIQUE INDEX memberships_one_firm_per_user ON memberships (user_id);
DROP INDEX memberships_user_idx;

--------------------------------------------------------------------------------
-- 2. An invitation is for somebody who is not in a firm yet
--------------------------------------------------------------------------------
-- The live definition (pg_get_functiondef, 2026-10-06) with the refusal added
-- after the invitation is found valid and before it is marked accepted, and the
-- ON CONFLICT dropped: the refusal is what stands in for it now. The return type
-- is schema-qualified - the catalogue prints it bare, and under an empty
-- search_path the bare name does not resolve (CLAUDE.md, migration traps).

CREATE OR REPLACE FUNCTION app.accept_invitation(p_token_hash text, p_user_id uuid)
 RETURNS TABLE(org_id uuid, user_id uuid, role public.membership_role)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
DECLARE
  v_invite record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_user_id) THEN
    RAISE EXCEPTION 'unknown user' USING ERRCODE = 'no_data_found';
  END IF;

  SELECT * INTO v_invite
  FROM public.invitations i
  WHERE i.token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'invitation not found' USING ERRCODE = 'no_data_found';
  END IF;

  IF v_invite.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'invitation revoked' USING ERRCODE = 'invalid_authorization_specification';
  END IF;

  IF v_invite.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'invitation already accepted' USING ERRCODE = 'invalid_authorization_specification';
  END IF;

  IF v_invite.expires_at <= now() THEN
    RAISE EXCEPTION 'invitation expired' USING ERRCODE = 'invalid_authorization_specification';
  END IF;

  -- One firm per person (memberships_one_firm_per_user). Refused before the
  -- invitation is spent, so the firm's link still works for the right account.
  IF EXISTS (SELECT 1 FROM public.memberships m WHERE m.user_id = p_user_id) THEN
    RAISE EXCEPTION 'user already belongs to a firm' USING ERRCODE = 'unique_violation';
  END IF;

  -- Before the membership: the invitation and the membership are the same seat
  -- (20260909210000), and holding both at once refused a full-but-legitimate firm.
  UPDATE public.invitations
     SET accepted_at = now(), accepted_user_id = p_user_id, updated_at = now()
   WHERE id = v_invite.id;

  INSERT INTO public.memberships (org_id, user_id, role)
  VALUES (v_invite.org_id, p_user_id, v_invite.role);

  RETURN QUERY
    SELECT m.org_id, m.user_id, m.role
    FROM public.memberships m
    WHERE m.org_id = v_invite.org_id AND m.user_id = p_user_id;
END;
$function$;

--------------------------------------------------------------------------------
-- 3. Registering into a firm rather than founding one
--------------------------------------------------------------------------------
-- The name and password checks are app.register's, word for word; what differs
-- is everything after the user row. Granted like app.register, which the
-- first-day test (app-role.live.test.ts) runs as mr_app.

CREATE FUNCTION app.register_by_invitation(
  p_username           text,
  p_password_hash      text,
  p_recovery_code_hash text,
  p_token_hash         text
)
RETURNS TABLE (user_id uuid, org_id uuid, org_slug text, role public.membership_role, plan_key text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_user   uuid;
  v_name   text := app.normalise_username(p_username);
  v_joined record;
BEGIN
  IF v_name !~ '^[a-z0-9][a-z0-9._-]{1,30}[a-z0-9]$' THEN
    RAISE EXCEPTION 'Giriş adı 3-32 karakter olmalı; harf, rakam, nokta, tire ve alt çizgi kullanılabilir.'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  IF app.username_is_reserved(v_name) THEN
    RAISE EXCEPTION 'Bu giriş adı ayrılmış.' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  IF p_password_hash IS NULL OR p_password_hash NOT LIKE 'scrypt$%' THEN
    RAISE EXCEPTION 'register needs a scrypt hash, not a password'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  IF EXISTS (SELECT 1 FROM public.users u WHERE u.username = v_name) THEN
    RAISE EXCEPTION 'Bu giriş adı kullanılıyor.' USING ERRCODE = 'unique_violation';
  END IF;

  INSERT INTO public.users (username, password_hash, recovery_code_hash, recovery_code_set_at)
  VALUES (v_name, p_password_hash, p_recovery_code_hash,
          CASE WHEN p_recovery_code_hash IS NULL THEN NULL ELSE now() END)
  RETURNING id INTO v_user;

  -- Every refusal of the invitation is raised, and a raise undoes the user row
  -- above with it: no account is left behind by a link that did not work.
  SELECT * INTO v_joined FROM app.accept_invitation(p_token_hash, v_user);

  INSERT INTO public.audit_log (org_id, actor_user_id, action, subject_type, subject_id, metadata)
  VALUES (v_joined.org_id, v_user, 'auth.registered', 'users', v_user,
          jsonb_build_object('viaInvitation', true, 'role', v_joined.role::text));

  RETURN QUERY
    SELECT v_user, o.id, o.slug, v_joined.role, coalesce(p.key, 'solo')
      FROM public.organizations o
      LEFT JOIN public.subscriptions s ON s.org_id = o.id
      LEFT JOIN public.plans p ON p.id = s.plan_id
     WHERE o.id = v_joined.org_id;
END;
$$;

COMMENT ON FUNCTION app.register_by_invitation(text, text, text, text) IS
  'Davetle kayıt: kişi ve davet eden bürodaki üyeliği tek işlemde. Büro kurmaz, deneme hakkı kullanmaz; davet geçersizse hesap da oluşmaz.';

REVOKE ALL ON FUNCTION app.register_by_invitation(text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.register_by_invitation(text, text, text, text) TO mr_app;
