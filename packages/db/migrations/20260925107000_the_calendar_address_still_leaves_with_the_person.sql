-- Restoring a check that a re-emitted function dropped.
--
-- 20260925104000 had to teach the two calendar functions about `deleted_at`,
-- and it did that by re-emitting them - copied from where they were first
-- written (20260914100000) rather than from the live catalogue. Between those
-- two dates 20260919210000 had added the rule that matters most about a
-- subscription address:
--
--   the address stops answering when the person who made it could no longer
--   make one - taken out of the firm, or moved to assistant.
--
-- Copying the older text put that back to "any token that exists works". The
-- address is a credential that needs no sign-in and is shown once; a lawyer who
-- leaves a firm would have kept a working feed of that firm's compliance
-- calendar, and nothing would have said so.
--
-- Caught by `calendar.live.test.ts`, which is the test written for exactly this
-- rule. Worth recording as the general lesson: re-emit a function from the
-- database's own catalogue (`pg_get_functiondef`), never from the migration
-- that introduced it.

CREATE OR REPLACE FUNCTION app.calendar_feed_known(p_token_hash text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.calendar_feeds f
      JOIN public.memberships m
        ON m.org_id = f.org_id
       AND m.user_id = f.created_by_user_id
       AND m.role IN ('owner', 'lawyer')
     WHERE f.token_hash = p_token_hash
       AND f.deleted_at IS NULL
  );
$$;

COMMENT ON FUNCTION app.calendar_feed_known(text) IS
  'Takvim abonelik adresi hâlâ geçerli mi? Adresi oluşturan kişi büroda sahip ya da avukat olarak durduğu sürece ve abonelik iptal edilmediyse evet.';

CREATE OR REPLACE FUNCTION app.calendar_feed_items(p_token_hash text, p_from date, p_to date)
RETURNS TABLE (
  document_id     uuid,
  kind            text,
  due_on          date,
  basis           text,
  quote           text,
  document_title  text,
  official_ref    text,
  source_name_tr  text,
  subject_tr      text,
  draft_id        uuid
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT dd.document_id, dd.kind, dd.due_on, dd.basis, dd.quote,
         doc.title, doc.official_ref, src.name_tr,
         coalesce(d.subject_tr, s.subject_tr, doc.title),
         d.id
    FROM public.calendar_feeds f
    JOIN public.memberships m       ON m.org_id = f.org_id
                                   AND m.user_id = f.created_by_user_id
                                   AND m.role IN ('owner', 'lawyer')
    JOIN public.drafts d            ON d.org_id = f.org_id AND d.status <> 'discarded'
    JOIN public.summaries s         ON s.id = d.summary_id
    JOIN public.documents doc       ON doc.id = d.document_id
    JOIN public.sources src         ON src.id = doc.source_id
    JOIN public.document_deadlines dd ON dd.document_id = d.document_id
   WHERE f.token_hash = p_token_hash
     AND f.deleted_at IS NULL
     AND dd.due_on BETWEEN p_from AND p_to
   ORDER BY dd.due_on, doc.title;
$$;

REVOKE ALL ON FUNCTION app.calendar_feed_items(text, date, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.calendar_feed_items(text, date, date) TO mr_app;
