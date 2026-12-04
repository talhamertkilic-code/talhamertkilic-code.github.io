-- A member who leaves takes their notification address with them.
--
-- `notification_preferences.notify_email` is the only address we hold for a
-- member, and they typed it themselves (CLAUDE.md, red line #6). The row is
-- keyed to the firm, and nothing removed it when the membership ended:
--
--   close_account, for somebody who is not the last owner, deletes the
--   membership and - only if it was their last firm - erases the user, which
--   clears the password but not this row;
--
--   removeMember (the owner taking somebody out) deletes the membership alone.
--
-- Either way the address stayed, under the firm's org_id, where the org_isolation
-- policy let the firm they had left go on reading it. Found by an outside review
-- on 2026-10-06; no such row existed when this was written, because nobody had
-- left a firm yet.
--
-- A trigger on the membership rather than a line in each function: the row is
-- there because the membership was, and every path that ends one - the two
-- above, a cascade from the user, whatever is written next - goes through the
-- same DELETE. Only the closing firm's own sweep (close_account deletes every
-- preference of the firm) did this already.

CREATE OR REPLACE FUNCTION app.forget_departed_member_address()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  DELETE FROM public.notification_preferences np
   WHERE np.user_id = OLD.user_id
     AND np.org_id = OLD.org_id;
  RETURN NULL;
END;
$$;

COMMENT ON FUNCTION app.forget_departed_member_address() IS
  'Üyelik bittiğinde kişinin bildirim tercihi ve adresi de silinir; ayrıldığı büro onu okumaya devam edemez.';

REVOKE ALL ON FUNCTION app.forget_departed_member_address() FROM PUBLIC;

CREATE TRIGGER memberships_forget_departed_address
  AFTER DELETE ON memberships
  FOR EACH ROW EXECUTE FUNCTION app.forget_departed_member_address();

-- Anything an earlier departure left behind. None on 2026-10-06; written so the
-- rule holds for every database this runs on, not only that one.
DELETE FROM notification_preferences np
 WHERE NOT EXISTS (
   SELECT 1 FROM memberships m WHERE m.user_id = np.user_id AND m.org_id = np.org_id
 );

UPDATE deletion_conventions
   SET rationale_tr = 'Kişi başına tek tercih satırı; kapatmak cadence = off demektir. Üyelik bitince satır adresiyle birlikte silinir (20261006120000).'
 WHERE table_name = 'notification_preferences';
