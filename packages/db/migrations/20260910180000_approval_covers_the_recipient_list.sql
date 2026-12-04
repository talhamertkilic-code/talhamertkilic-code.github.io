-- Red line #2 says approval covers the recipient list. Nothing enforced that.
--
-- `drafts.approved_recipient_digest` exists for exactly this: at approval,
-- approveDraft hashes the list the lawyer was shown, refuses if it has moved
-- since, and pins the hash on the draft. Then nothing ever read it. Not the
-- delivery trigger, not the bundler, not the sender - the column was written
-- once and never compared to anything.
--
-- The guard test certified it, which is how it survived. It asserts that the
-- column exists and that its CHECK constraint looks like a sha256, and that is
-- all the assertion can see, because it reads the migration as text. A pinned
-- value nobody compares is indistinguishable, in text, from one that is
-- enforced. Found by trying it: a delivery item for a recipient who was never on
-- the approved list inserted cleanly.
--
-- Today's only writer is approveDraft, which builds the items from the approved
-- list inside the same transaction, so nothing has gone out wrong. That is the
-- weakest kind of safety - CLAUDE.md's own words for it are that a check living
-- in the application "ikinci bir kod yolu unutur", and the two cases are already
-- visible: a re-send feature, and a draft whose recipient list is edited after
-- approval and re-derived before sending. The second is what the digest was
-- invented to catch.

CREATE OR REPLACE FUNCTION app.assert_delivery_is_permitted()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_draft record;
  v_recipient_org uuid;
  v_digest text;
BEGIN
  IF NOT app.org_has_entitlement(NEW.org_id, 'client_delivery.enabled') THEN
    RAISE EXCEPTION
      'This firm''s package does not include client delivery, so nothing may be queued for sending.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT status, approved_by_user_id, approved_at, org_id, approved_recipient_digest
    INTO v_draft
    FROM public.drafts
   WHERE id = NEW.draft_id;

  IF NOT FOUND THEN
    -- drafts is under FORCE row-level security, so a worker that did not set a
    -- tenant context sees nothing here. Saying "does not exist" would send
    -- somebody hunting a missing row that is in fact merely invisible.
    RAISE EXCEPTION
      'Delivery item references a draft that is not visible in this transaction. Is the tenant context set (see withTenant)?'
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  -- A cross-tenant delivery item would be the worst bug this system could have:
  -- one firm's regulation summary sent to another firm's client.
  IF v_draft.org_id <> NEW.org_id THEN
    RAISE EXCEPTION 'Delivery item and its draft belong to different firms.'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT org_id INTO v_recipient_org FROM public.recipients WHERE id = NEW.recipient_id;
  IF v_recipient_org IS DISTINCT FROM NEW.org_id THEN
    RAISE EXCEPTION 'Delivery item and its recipient belong to different firms.'
      USING ERRCODE = 'check_violation';
  END IF;

  IF v_draft.status NOT IN ('approved', 'queued', 'sent')
     OR v_draft.approved_by_user_id IS NULL
     OR v_draft.approved_at IS NULL
  THEN
    RAISE EXCEPTION
      'A client email may only be queued for a draft a lawyer has approved (CLAUDE.md red line #2).'
      USING ERRCODE = 'check_violation';
  END IF;

  ------------------------------------------------------------------------------
  -- New: approval covers who, not only what.
  ------------------------------------------------------------------------------
  -- The recipient has to be on the list that was approved. Without this, an
  -- approved draft is a licence to email anyone at the firm's client list, and
  -- the lawyer's name goes on a message to somebody they never saw.
  IF NOT EXISTS (
    SELECT 1 FROM public.draft_recipients dr
     WHERE dr.draft_id = NEW.draft_id
       AND dr.recipient_id = NEW.recipient_id
       AND dr.selection <> 'removed_by_lawyer'
  ) THEN
    RAISE EXCEPTION
      'This recipient was not on the approved list for the draft (CLAUDE.md red line #2: approval covers who as well as what).'
      USING ERRCODE = 'check_violation';
  END IF;

  -- And the list has to be the one that was approved. A client added after
  -- approval is not covered by it, however legitimately they were added;
  -- re-approval is one click and an unapproved email is not recallable.
  --
  -- Same shape as recipientListDigest in packages/core: sha256 over the distinct
  -- ids, sorted, newline-joined. The C collation is what makes "sorted" mean the
  -- same thing here as it does in JavaScript.
  IF v_draft.approved_recipient_digest IS NULL THEN
    RAISE EXCEPTION
      'The draft is approved but its recipient list was never pinned; it cannot be sent (CLAUDE.md red line #2).'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT encode(
           sha256(convert_to(coalesce(string_agg(s.id, E'\n' ORDER BY s.id COLLATE "C"), ''), 'utf8')),
           'hex')
    INTO v_digest
    FROM (
      SELECT DISTINCT dr.recipient_id::text AS id
        FROM public.draft_recipients dr
       WHERE dr.draft_id = NEW.draft_id
         AND dr.selection <> 'removed_by_lawyer'
    ) s;

  IF v_digest IS DISTINCT FROM v_draft.approved_recipient_digest THEN
    RAISE EXCEPTION
      'The recipient list changed after approval, so the approval no longer covers it. Have it approved again (CLAUDE.md red line #2).'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION app.assert_delivery_is_permitted() IS
  'Bir müvekkil e-postası kuyruğa girmeden önceki son kapı: paket, kiracı, onay, ve onayın kapsadığı alıcı listesi. Liste onaydan sonra değiştiyse gönderim reddedilir.';
