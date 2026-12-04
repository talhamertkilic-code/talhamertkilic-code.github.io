-- A calendar address works only while the person it was given to could still
-- make one.
--
-- The subscription address is a standing credential: it opens the firm's
-- calendar - the regulations it is working on, the subjects of its drafts -
-- without signing in, and it is shown once, to the owner or lawyer who made it.
-- Until now it outlived that person's place in the firm. A lawyer who left, or
-- was taken out of the firm, kept the firm's calendar in their own Outlook for
-- as long as nobody thought to replace the address; an owner removing someone
-- had no way to know that was the one thing still open to them.
--
-- The rule is now read where the address is used: the address answers only
-- while whoever made it is still a member with a role that may make one (owner
-- or lawyer, as POST /takvim/abonelik requires). Removed, demoted to assistant,
-- or erased - the address stops, the calendar app shows a sync error, and the
-- panel shows no subscription, so the next lawyer makes a new one. Checked at
-- read time rather than cleaned up by a trigger, so no path that changes a
-- membership - a cascade, a closure, one written later - can forget it.
--
-- Bodies generated from pg_get_functiondef; the only change in each is the
-- membership join.

CREATE OR REPLACE FUNCTION app.calendar_feed_known(p_token_hash text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT EXISTS (
    SELECT 1
      FROM public.calendar_feeds f
      JOIN public.memberships m
        ON m.org_id = f.org_id
       AND m.user_id = f.created_by_user_id
       AND m.role IN ('owner', 'lawyer')
     WHERE f.token_hash = p_token_hash
  );
$function$;

CREATE OR REPLACE FUNCTION app.calendar_feed_items(p_token_hash text, p_from date, p_to date)
 RETURNS TABLE(document_id uuid, kind text, due_on date, basis text, quote text, document_title text, official_ref text, source_name_tr text, subject_tr text, draft_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
     AND dd.due_on BETWEEN p_from AND p_to
   ORDER BY dd.due_on, doc.title;
$function$;

COMMENT ON FUNCTION app.calendar_feed_known(text) IS
  'Takvim abonelik adresi hâlâ geçerli mi? Adresi oluşturan kişi büroda sahip ya da avukat olarak durduğu sürece evet; çıkarıldıysa, asistanlığa alındıysa ya da silindiyse hayır.';
