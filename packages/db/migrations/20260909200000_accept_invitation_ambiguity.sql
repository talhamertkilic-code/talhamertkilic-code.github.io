-- `app.accept_invitation` could not insert a membership.
--
--   column reference "org_id" is ambiguous
--   It could refer to either a PL/pgSQL variable or a table column.
--
-- `RETURNS TABLE (org_id uuid, user_id uuid, role ...)` declares those names as
-- variables inside the function body, so `ON CONFLICT (org_id, user_id)` no
-- longer refers unambiguously to the table's columns. The function created
-- cleanly and failed on the first real acceptance.
--
-- Renaming the output columns would fix it and change the result shape every
-- caller reads. `#variable_conflict use_column` is the narrower answer: it says
-- that where a name could be either, the column wins - which is what every line
-- in this body means. The variables are all `v_`-prefixed or qualified through
-- `v_invite.`, so nothing else in here is affected.
--
-- Worth recording next to the two other plpgsql traps in CLAUDE.md: an empty
-- search_path covering the signature, and CREATE TYPE not being usable later in
-- the same file. All three applied cleanly and failed at runtime.

CREATE OR REPLACE FUNCTION app.accept_invitation(
  p_token_hash   text,
  p_auth_subject text,
  p_email        text,
  p_full_name    text DEFAULT NULL
) RETURNS TABLE (org_id uuid, user_id uuid, role public.membership_role)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_invite  record;
  v_user_id uuid;
BEGIN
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

  -- The binding that makes a leaked link worthless. Case-insensitive because
  -- mail addresses are, and an owner typing "Ayse@" for a colleague who signs in
  -- as "ayse@" is a typo rather than a different person.
  IF lower(v_invite.email) <> lower(p_email) THEN
    RAISE EXCEPTION 'invitation is for another address'
      USING ERRCODE = 'invalid_authorization_specification';
  END IF;

  INSERT INTO public.users (auth_subject, email, full_name)
  VALUES (p_auth_subject, p_email, p_full_name)
  ON CONFLICT (auth_subject) DO UPDATE
    SET email = excluded.email,
        full_name = coalesce(excluded.full_name, public.users.full_name),
        updated_at = now()
  RETURNING id INTO v_user_id;

  -- Already a member: accepting twice is a double-clicked link, not a second
  -- membership. The role is left as it stands rather than overwritten, because
  -- an invitation issued last month must not quietly demote somebody who has
  -- since been promoted.
  INSERT INTO public.memberships (org_id, user_id, role)
  VALUES (v_invite.org_id, v_user_id, v_invite.role)
  ON CONFLICT (org_id, user_id) DO NOTHING;

  UPDATE public.invitations
     SET accepted_at = now(), accepted_user_id = v_user_id, updated_at = now()
   WHERE id = v_invite.id;

  RETURN QUERY
    SELECT m.org_id, m.user_id, m.role
    FROM public.memberships m
    WHERE m.org_id = v_invite.org_id AND m.user_id = v_user_id;
END;
$$;
