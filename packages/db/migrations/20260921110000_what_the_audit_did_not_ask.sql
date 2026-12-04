-- Four things the security audit had no question for, found by asking it by hand
-- (2026-09-21). None was an open door; each was a place where the schema had
-- stopped saying what the rest of it says.

-- 1. The retention sweep deletes summaries nobody opened, and asks first whether
--    a draft still points at each one:
--
--      not exists (select 1 from drafts d where d.summary_id = s.id)
--
--    and then the ON DELETE RESTRICT check asks the same question again for
--    every row it deletes. Both walked `drafts` end to end. The audit had
--    accepted this key as "covered by the unique index on (org_id, summary_id)"
--    - an index 20260909140000 replaced with (org_id, document_id) twelve days
--    ago. The reason outlived the thing it described, and with no drafts yet the
--    cost was invisible. It would not have stayed invisible: every nightly sweep
--    is candidates x drafts.
--
--    (summary_id, document_id) serves both keys that point at summaries: the
--    plain one as its leading column, the composite same-document one exactly.
CREATE INDEX drafts_summary_document_idx ON public.drafts (summary_id, document_id);

-- 2. Two trigger functions written yesterday (20260920120000) went out without
--    the REVOKE every other function in this schema carries, so PUBLIC - and
--    through it anon - held EXECUTE on two SECURITY DEFINER functions.
--
--    Not reachable: Postgres refuses to call a trigger function except as a
--    trigger, and no role but the table's own writes fires these. But the rule
--    here is that a definer function is closed until opened on purpose, and a
--    rule with two quiet exceptions is a rule the third exception hides behind.
REVOKE ALL ON FUNCTION app.audit_membership_change() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.audit_invitation_issued() FROM PUBLIC;

-- 3. Twenty-three of the twenty-four tables carrying org_id force row security;
--    org_delivery_settings did not. mr_app does not own it, so its policy applied
--    to every request all along - FORCE only binds the owner. It is here because
--    the day a job runs as a non-bypassing owner, the table that is not forced is
--    the one that answers for every firm.
ALTER TABLE public.org_delivery_settings FORCE ROW LEVEL SECURITY;

-- 4. The first silence detector (20260911180000), superseded on 2026-09-19 by
--    app.silent_sources - which counts the days we looked rather than the hours
--    a page went unchanged, and is the one the watchdog calls. Nothing has
--    called this since, and it was still executable by mr_app: reach the API
--    never used is reach nobody should keep.
DROP FUNCTION app.stalled_indexes(timestamptz);
