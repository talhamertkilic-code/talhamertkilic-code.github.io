-- The database learns who is asking, not just which firm.
--
-- Tried against a live database on 2026-09-19, as mr_app with a tenant context,
-- an assistant ran:
--
--   update memberships set role = 'owner' where user_id = <themselves>;
--
-- and the database allowed it. So did inserting a fresh owner membership for
-- anyone they liked, connecting a mailbox, and adding a client. Every one of
-- those is gated in apps/api - MAILBOX_ADMIN_ROLES on membership and mailbox
-- routes, APPROVER_ROLES on clients - and in none of them was the rule written
-- anywhere else.
--
-- The self-promotion is the one that matters, because it is not one hole: an
-- assistant who can make themselves owner has every permission there is, and
-- the careful checks on the other routes are then answered truthfully. It is
-- the same shape as the draft-approval hole closed this morning, and the same
-- reason CLAUDE.md gives for putting these decisions in SQL - a permission that
-- lives in the application is bypassed the day a second path to the table
-- opens.
--
-- Closing it needs something the database did not have. `app.current_org_id()`
-- has always been set by `withTenant`, which is why tenant isolation holds
-- everywhere without anyone remembering it; but the acting *user* was never
-- passed down, so no policy or trigger could ask what that user is allowed to
-- do. `app.current_user_id()` is the missing half.
--
-- Three rules follow, each matching what apps/api already enforces:
--
--   memberships     owner            who is in the firm and what they may do
--   email_accounts  owner            where the firm's mail goes out from
--   recipients      owner, lawyer    other people's personal data (KVKK)
--
-- All three apply only when the caller is mr_app, which is the role that serves
-- HTTP requests. The worker runs as the owner and is untouched, and so is every
-- SECURITY DEFINER function - `app.sign_up` creating a firm's first owner,
-- `app.accept_invitation` admitting an invitee, `app.erase_recipient` answering
-- an erasure request. Those validate their own inputs; what they must not do is
-- ask permission of a user who is not there yet.
--
-- And it fails closed. An mr_app write to these tables with no actor set is
-- refused rather than allowed, so a new code path that forgets to say who is
-- acting breaks loudly in the test suite instead of quietly in production.

--------------------------------------------------------------------------------
-- Who is asking
--------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.current_user_id()
RETURNS uuid
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT nullif(current_setting('app.current_user_id', true), '')::uuid;
$$;

COMMENT ON FUNCTION app.current_user_id() IS
  'İsteği yapan kullanıcı. withTenant kurar; kurulmadıysa NULL döner ve yetki isteyen her yazma reddedilir.';

REVOKE ALL ON FUNCTION app.current_user_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.current_user_id() TO mr_app;

--------------------------------------------------------------------------------
-- What that person may do here
--------------------------------------------------------------------------------
-- One function for all three tables, with the allowed roles given to the
-- trigger. Three copies of this logic would drift, and the day two of them
-- disagree is the day nobody can say which one is the rule.
--
-- SECURITY INVOKER on purpose: the check needs to know which role is actually
-- connected, and inside a SECURITY DEFINER function that is always the owner.
-- mr_app can read its own firm's memberships under the ordinary RLS policy, so
-- the lookup needs no elevation.

CREATE OR REPLACE FUNCTION app.assert_actor_may_write()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_org     uuid;
  v_actor   uuid;
  v_role    public.membership_role;
  v_allowed text[] := string_to_array(TG_ARGV[0], ',');
  v_what    text   := TG_ARGV[1];
BEGIN
  -- Anything not serving an HTTP request: the worker on the owner connection,
  -- and every SECURITY DEFINER function, which runs as the owner by definition.
  -- Those paths have no user to ask about and do their own validation.
  IF current_user <> 'mr_app' THEN
    RETURN coalesce(NEW, OLD);
  END IF;

  v_org := coalesce(NEW.org_id, OLD.org_id);
  v_actor := app.current_user_id();

  IF v_actor IS NULL THEN
    RAISE EXCEPTION
      'Bu işlem için kimin yaptığı bilinmeli (%): withTenant çağrısına kullanıcı verilmemiş.', v_what
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT m.role INTO v_role
    FROM public.memberships m
   WHERE m.org_id = v_org AND m.user_id = v_actor;

  IF v_role IS NULL THEN
    RAISE EXCEPTION 'Bu kişi bu büronun üyesi değil (%).', v_what
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF NOT (v_role::text = ANY (v_allowed)) THEN
    RAISE EXCEPTION 'Bu yetki sizde yok (%): gereken rol %, sizinki %.',
      v_what, TG_ARGV[0], v_role::text
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  RETURN coalesce(NEW, OLD);
END;
$$;

COMMENT ON FUNCTION app.assert_actor_may_write() IS
  'İsteği yapanın rolü bu tabloya yazmaya yetiyor mu? apps/api''deki requireRole ile aynı kural, ama bu tarafta unutulamaz. Worker ve SECURITY DEFINER yolları muaftır; kullanıcı bilinmiyorsa yazma reddedilir.';

REVOKE ALL ON FUNCTION app.assert_actor_may_write() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.assert_actor_may_write() TO mr_app;

--------------------------------------------------------------------------------
-- Who is in the firm, and what they may do
--------------------------------------------------------------------------------
-- The hole itself. Without this an assistant is one UPDATE away from being an
-- owner, and every other rule below becomes decoration.

CREATE TRIGGER memberships_actor_must_administer
  BEFORE INSERT OR UPDATE OR DELETE ON memberships
  FOR EACH ROW EXECUTE FUNCTION app.assert_actor_may_write('owner', 'üyelik yönetimi');

--------------------------------------------------------------------------------
-- Where the firm's mail goes out from
--------------------------------------------------------------------------------
-- A mailbox is the firm's identity to its clients. Somebody who can point it
-- somewhere else can send as the firm, and the sealed refresh token is not what
-- protects that - it is sealed against being read, not against being replaced.

CREATE TRIGGER email_accounts_actor_must_administer
  BEFORE INSERT OR UPDATE OR DELETE ON email_accounts
  FOR EACH ROW EXECUTE FUNCTION app.assert_actor_may_write('owner', 'posta kutusu yönetimi');

--------------------------------------------------------------------------------
-- Other people's personal data
--------------------------------------------------------------------------------
-- The firm is the data controller for its clients (CLAUDE.md red line #6, and
-- the DPA). Adding somebody to that list is the decision a lawyer signs for;
-- an assistant preparing a draft does not need it.

CREATE TRIGGER recipients_actor_must_approve
  BEFORE INSERT OR UPDATE OR DELETE ON recipients
  FOR EACH ROW EXECUTE FUNCTION app.assert_actor_may_write('owner,lawyer', 'müvekkil kaydı');
