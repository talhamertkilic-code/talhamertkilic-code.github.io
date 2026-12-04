-- A firm with more than one person in it.
--
-- The role split already existed and could not be used: an assistant may read,
-- edit and adjust a recipient list, and only a lawyer or the owner may approve.
-- Signup creates exactly one owner, so until now every firm was one person and
-- the distinction was decorative.
--
-- How the invitation travels, and why:
--
-- We do not send it. Our own outbound mail is switched off deliberately - the
-- SMTP relay we would have used puts personal data outside Turkey, and that
-- transfer was not worth making. So this issues a link and the owner passes it
-- on themselves, through whatever they already use to talk to their colleague.
-- No mail infrastructure, works on Solo where no mailbox is connected at all,
-- and a colleague's address never leaves our systems.
--
-- The link is therefore a credential, and everything below follows from that.

CREATE TABLE invitations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,

  -- Who it was issued for. Acceptance is bound to this address: a link alone
  -- must not be enough to join a law firm, because a link gets forwarded,
  -- pasted into a group chat and left in browser history. Binding it means a
  -- leaked link is useless to anybody but its intended holder.
  email       text NOT NULL,
  role        public.membership_role NOT NULL,

  invited_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,

  -- SHA-256 of the token, never the token. It lives in a URL and in whatever
  -- messenger the owner used; storing it verbatim would make a read-only leak of
  -- this table enough to join every firm with an invitation outstanding.
  token_hash  text NOT NULL UNIQUE,

  created_at  timestamptz NOT NULL DEFAULT now(),
  -- A week: long enough for a colleague on holiday, short enough that a link in
  -- an old chat is not a standing offer.
  expires_at  timestamptz NOT NULL DEFAULT now() + interval '7 days',

  accepted_at      timestamptz,
  accepted_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  revoked_at       timestamptz,

  CONSTRAINT invitations_hash_is_sha256 CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT invitations_expiry_is_bounded CHECK (expires_at <= created_at + interval '30 days'),
  -- An owner cannot be invited into an existing firm. There is exactly one, set
  -- at signup, and a second one could remove the first.
  CONSTRAINT invitations_role_is_invitable CHECK (role IN ('lawyer', 'assistant')),
  CONSTRAINT invitations_accepted_has_user
    CHECK ((accepted_at IS NULL) = (accepted_user_id IS NULL))
);

-- One live invitation per address per firm. Re-inviting somebody is a new link,
-- not a second pending row - two outstanding invitations for one person means
-- revoking one and believing the person is locked out.
CREATE UNIQUE INDEX invitations_one_pending_per_email
  ON invitations (org_id, lower(email))
  WHERE accepted_at IS NULL AND revoked_at IS NULL;

CREATE INDEX invitations_org_idx ON invitations (org_id, created_at DESC);
CREATE INDEX invitations_expiry_idx ON invitations (expires_at)
  WHERE accepted_at IS NULL AND revoked_at IS NULL;
CREATE INDEX invitations_invited_by_idx ON invitations (invited_by_user_id);
CREATE INDEX invitations_accepted_user_idx ON invitations (accepted_user_id);

CREATE TRIGGER invitations_touch_updated_at
  BEFORE UPDATE ON invitations
  FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();

ALTER TABLE invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE invitations FORCE ROW LEVEL SECURITY;

CREATE POLICY org_isolation ON invitations
  USING (org_id = app.current_org_id())
  WITH CHECK (org_id = app.current_org_id());

-- The application lists and revokes its own firm's invitations. It never selects
-- the token hash and never inserts a membership directly; both go through the
-- functions below.
GRANT SELECT, INSERT, UPDATE ON invitations TO mr_app;

--------------------------------------------------------------------------------
-- Accepting
--------------------------------------------------------------------------------
-- SECURITY DEFINER, because the person accepting has no membership yet: there is
-- no tenant context to set, and the policy above would hide the row from the one
-- caller who needs it. This function is the only way in.
--
-- Every check lives here rather than in the API. The application repeats some of
-- them for a better error message, but the decision is the database's, so a
-- second code path cannot join somebody to a firm by forgetting one.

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

  -- The local projection of the identity, exactly as signup writes it. The
  -- person accepting may never have signed in here before.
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

REVOKE ALL ON FUNCTION app.accept_invitation(text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.accept_invitation(text, text, text, text) TO mr_app;

--------------------------------------------------------------------------------
-- A firm always has an owner
--------------------------------------------------------------------------------
-- Removing the last owner leaves a firm nobody can administer: no mailbox can be
-- connected, no domain claimed, no DPA accepted, nobody else invited. The rows
-- would all still be there and the firm would be a museum.
--
-- In the database rather than in the API, because "check before deleting" is a
-- race between two owners resigning at once, and because this is the rule a
-- second code path forgets.

CREATE OR REPLACE FUNCTION app.protect_last_owner() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_owners integer;
BEGIN
  IF OLD.role <> 'owner' THEN
    RETURN OLD;
  END IF;

  SELECT count(*) INTO v_owners
  FROM public.memberships m
  WHERE m.org_id = OLD.org_id AND m.role = 'owner' AND m.user_id <> OLD.user_id;

  IF v_owners = 0 THEN
    RAISE EXCEPTION
      'Büronun tek yöneticisi çıkarılamaz. Önce başka bir üyeyi yönetici yapın.'
      USING ERRCODE = 'restrict_violation';
  END IF;

  RETURN OLD;
END;
$$;

CREATE TRIGGER memberships_protect_last_owner
  BEFORE DELETE ON memberships
  FOR EACH ROW EXECUTE FUNCTION app.protect_last_owner();

-- The same rule for a demotion, which is a removal by another name.
CREATE OR REPLACE FUNCTION app.protect_last_owner_on_update() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_owners integer;
BEGIN
  IF OLD.role <> 'owner' OR NEW.role = 'owner' THEN
    RETURN NEW;
  END IF;

  SELECT count(*) INTO v_owners
  FROM public.memberships m
  WHERE m.org_id = OLD.org_id AND m.role = 'owner' AND m.user_id <> OLD.user_id;

  IF v_owners = 0 THEN
    RAISE EXCEPTION
      'Büronun tek yöneticisi yetkisini bırakamaz. Önce başka bir üyeyi yönetici yapın.'
      USING ERRCODE = 'restrict_violation';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER memberships_protect_last_owner_on_update
  BEFORE UPDATE OF role ON memberships
  FOR EACH ROW EXECUTE FUNCTION app.protect_last_owner_on_update();

--------------------------------------------------------------------------------
-- Retention
--------------------------------------------------------------------------------
-- An invitation holds a colleague's email address, which is personal data, and
-- one that is never accepted holds it forever otherwise. The purpose ends when
-- the link does.
--
-- Accepted ones are kept for the same period as the audit log: "who let this
-- person into the firm, and when" is a question a firm handling client files may
-- have to answer.

INSERT INTO retention_policies (dataset, retention_days, action, max_rows_per_run, rationale_tr)
VALUES (
  'stale_invitations',
  30,
  'delete',
  5000,
  'Kabul edilmemiş, süresi dolmuş veya iptal edilmiş davetler 30 gün sonra silinir. ' ||
  'Meslektaşın e-posta adresini taşırlar ve bağlantı öldüğünde tutmanın amacı kalmaz.'
)
ON CONFLICT (dataset) DO NOTHING;

INSERT INTO retention_policies (dataset, retention_days, action, max_rows_per_run, rationale_tr)
VALUES (
  'accepted_invitations',
  1095,
  'delete',
  5000,
  'Kabul edilmiş davetler 3 yıl. "Bu kişiyi büroya kim, ne zaman aldı" sorusu ' ||
  'müvekkil dosyası tutan bir büronun cevaplaması gerekebilecek bir sorudur.'
)
ON CONFLICT (dataset) DO NOTHING;
