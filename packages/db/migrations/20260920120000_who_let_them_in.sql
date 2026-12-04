-- Who let them in, who made them an approver, who took them out.
--
-- Written by triggers rather than by the four functions that do these things,
-- for the reason the role checks themselves are: a rule that lives in the code
-- is a rule the next code path forgets. Every way a membership is created,
-- changed or removed - the invitation flow, the owner's screen, a firm closing
-- itself, a path written next year - lands here.
--
-- The actor is whoever the request said it was (`app.current_user_id`, set by
-- withTenant). Null where nobody in the firm did it: an invitation accepted
-- before the person has a membership is credited to the person who joined, and
-- a membership removed by the account-closing routine has no actor, which is
-- the truth about it.
--
-- No address in the metadata. The invitation row holds the invited address and
-- is deleted when its period ends (`stale_invitations`, `accepted_invitations`);
-- copying it here would give it a longer life than the retention policy it
-- belongs to, which is the trap red line #9 describes for queue payloads.

CREATE FUNCTION app.audit_membership_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.audit_log (org_id, actor_user_id, action, subject_type, subject_id, metadata)
    VALUES (NEW.org_id, coalesce(app.current_user_id(), NEW.user_id), 'membership.joined',
            'memberships', NEW.user_id, jsonb_build_object('role', NEW.role::text));
    RETURN NULL;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.role IS DISTINCT FROM OLD.role THEN
      INSERT INTO public.audit_log (org_id, actor_user_id, action, subject_type, subject_id, metadata)
      VALUES (NEW.org_id, app.current_user_id(), 'membership.role_changed',
              'memberships', NEW.user_id,
              jsonb_build_object('from', OLD.role::text, 'to', NEW.role::text));
    END IF;
    RETURN NULL;
  END IF;

  INSERT INTO public.audit_log (org_id, actor_user_id, action, subject_type, subject_id, metadata)
  VALUES (OLD.org_id, app.current_user_id(), 'membership.removed',
          'memberships', OLD.user_id, jsonb_build_object('role', OLD.role::text));
  RETURN NULL;
END;
$$;

COMMENT ON FUNCTION app.audit_membership_change() IS
  'Üyelik kaydını denetim defterine yazar: kim katıldı, rolünü kim değiştirdi, kimi kim çıkardı. Onay yetkisini veren işlem de böylece sorulabilir olur.';

CREATE TRIGGER memberships_audit
  AFTER INSERT OR DELETE ON memberships
  FOR EACH ROW EXECUTE FUNCTION app.audit_membership_change();

CREATE TRIGGER memberships_audit_role
  AFTER UPDATE OF role ON memberships
  FOR EACH ROW EXECUTE FUNCTION app.audit_membership_change();

--------------------------------------------------------------------------------
-- The invitation itself
--------------------------------------------------------------------------------
-- An invitation is authority offered but not yet held, and it is the step a
-- firm would look for first: "who asked this person in?" The row carries the
-- address and the inviter; the entry carries neither, only the role offered and
-- the invitation's id, so it stays useful after the row is swept.

CREATE FUNCTION app.audit_invitation_issued()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.audit_log (org_id, actor_user_id, action, subject_type, subject_id, metadata)
  VALUES (NEW.org_id, coalesce(app.current_user_id(), NEW.invited_by_user_id), 'membership.invited',
          'invitations', NEW.id, jsonb_build_object('role', NEW.role::text));
  RETURN NULL;
END;
$$;

COMMENT ON FUNCTION app.audit_invitation_issued() IS
  'Daveti denetim defterine yazar. E-posta adresi yazılmaz: adres davet satırında durur ve saklama süresi dolunca silinir.';

CREATE TRIGGER invitations_audit
  AFTER INSERT ON invitations
  FOR EACH ROW EXECUTE FUNCTION app.audit_invitation_issued();
