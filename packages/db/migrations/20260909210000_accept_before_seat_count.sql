-- A pending invitation held its seat while the person was accepting it.
--
-- `app.seats_in_use` counts members plus outstanding invitations, which is the
-- honest reading for issuing a link: an owner should be told the firm is full
-- when they invite, not have the eleventh person discover it by clicking.
--
-- But acceptance marked the invitation accepted *after* inserting the
-- membership, so for the duration of that insert the same person occupied two
-- seats: one as a pending invitation, one as a new member. The seat trigger saw
-- the total exceed the limit and refused.
--
-- Measured, and it is not a corner case. A firm on the six-seat Büro plan with
-- one owner who invites five colleagues fills the count exactly - and then
-- nobody can accept. The product would have looked like it worked right up to
-- the moment a real firm used it as intended.
--
-- The fix is ordering, not arithmetic: mark the invitation accepted first, so
-- the seat it held is released before the membership takes one. Both statements
-- are in the same transaction, so no other session ever sees the gap - and a
-- failure anywhere below rolls the acceptance back with it.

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

  -- Before the membership, deliberately. See the note at the top: the invitation
  -- and the membership are the same seat, and holding both at once is what made
  -- a full-but-legitimate firm unable to let anybody in.
  UPDATE public.invitations
     SET accepted_at = now(), accepted_user_id = v_user_id, updated_at = now()
   WHERE id = v_invite.id;

  -- Already a member: accepting twice is a double-clicked link, not a second
  -- membership. The role is left as it stands rather than overwritten, because
  -- an invitation issued last month must not quietly demote somebody who has
  -- since been promoted.
  INSERT INTO public.memberships (org_id, user_id, role)
  VALUES (v_invite.org_id, v_user_id, v_invite.role)
  ON CONFLICT (org_id, user_id) DO NOTHING;

  RETURN QUERY
    SELECT m.org_id, m.user_id, m.role
    FROM public.memberships m
    WHERE m.org_id = v_invite.org_id AND m.user_id = v_user_id;
END;
$$;
