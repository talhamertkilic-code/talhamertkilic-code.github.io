-- The last-owner guard made an organization impossible to delete.
--
-- Deleting a firm cascades into `memberships`, and each cascaded row fires
-- `app.protect_last_owner`, which refuses to remove the final owner. So
-- `DELETE FROM organizations` failed with "Büronun tek yöneticisi çıkarılamaz" -
-- a rule about keeping a firm administrable, blocking the removal of the firm
-- itself.
--
-- That is not a tidiness problem. It would have blocked:
--   - closing an account,
--   - a KVKK erasure request that reaches the firm's own rows,
--   - any retention sweep that ever removes an organization,
-- and each of those would have surfaced as a confusing refusal about ownership.
--
-- The rule is "a firm must not be left without an owner". A firm that is itself
-- being deleted cannot be left anything, so the guard simply does not apply.
-- Found by running the thing rather than by reading it: the migration applied,
-- the audit passed, and the failure needed a real DELETE to appear.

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

  -- The organization is going away, and this row is going with it. A cascade
  -- deletes the parent first, so by the time this fires the organization is
  -- already gone from the transaction's view - which is exactly what
  -- distinguishes "the firm is being deleted" from "somebody is being removed
  -- from a firm that stays".
  IF NOT EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = OLD.org_id) THEN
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

-- The seat guard has the same shape of problem in reverse: it runs on INSERT, so
-- a cascade cannot trigger it. Left alone deliberately, and said here so the next
-- reader does not have to check.
