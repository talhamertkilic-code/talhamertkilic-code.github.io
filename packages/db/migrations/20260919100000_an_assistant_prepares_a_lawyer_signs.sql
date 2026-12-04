-- An assistant prepares; a lawyer signs.
--
-- That sentence is on the price table, in the capability list and in three
-- languages on the landing page. It was true only because `apps/api` remembered
-- to check: `requireRole(user, APPROVER_ROLES, 'taslak onaylama')` in
-- draft-routes.ts, and nothing else. Tried against the database on 2026-09-19,
-- as mr_app with a tenant context, an assistant approved a draft and the
-- database allowed it.
--
-- Which is the shape CLAUDE.md names outright: a permission that lives in the
-- application is bypassed the day a second path to the table opens. Every other
-- decision of this weight is already in the database - no email without an
-- approval, approval covers the recipient list, only the owner connects a
-- mailbox - and this one, the signature itself, was not.
--
-- Two things are checked, and the second matters as much as the first: the
-- approver must hold a role that may approve, and must be a member of the firm
-- whose draft this is. A signature from another firm's lawyer would be a
-- cross-tenant approval, which nothing else here would catch.

CREATE OR REPLACE FUNCTION app.assert_approver_may_sign() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role public.membership_role;
BEGIN
  -- Only the moment a signature appears. The worker moves approved drafts on to
  -- queued and sent without touching the approver, and re-saving an approved
  -- row must not need the lawyer to still be employed here.
  IF NEW.approved_by_user_id IS NULL
     OR NEW.approved_by_user_id IS NOT DISTINCT FROM OLD.approved_by_user_id THEN
    RETURN NEW;
  END IF;

  SELECT m.role INTO v_role
    FROM public.memberships m
   WHERE m.org_id = NEW.org_id AND m.user_id = NEW.approved_by_user_id;

  IF v_role IS NULL THEN
    RAISE EXCEPTION
      'Taslağı onaylayan kişi bu büronun üyesi değil (CLAUDE.md kırmızı çizgi #2).'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF v_role = 'assistant' THEN
    RAISE EXCEPTION
      'Asistan taslak onaylayamaz: hazırlığı asistan yapar, imzayı avukat atar.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION app.assert_approver_may_sign() IS
  'Onayı atanın yetkisi var mı? Asistan onaylayamaz ve başka büronun üyesi hiç onaylayamaz. API''deki requireRole ile aynı kural, ama bu tarafta unutulamaz.';

CREATE TRIGGER drafts_approver_may_sign
  BEFORE INSERT OR UPDATE OF approved_by_user_id ON drafts
  FOR EACH ROW EXECUTE FUNCTION app.assert_approver_may_sign();
