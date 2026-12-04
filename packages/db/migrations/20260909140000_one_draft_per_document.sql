-- One instrument, one draft.
--
-- `drafts` was unique on (org_id, summary_id), so a document summarised in three
-- styles produced three drafts for the same firm - and the inbox lists drafts,
-- so a lawyer's morning would have shown the same regulation three times, in
-- three voices, each with its own approve button.
--
-- The draft is the firm's review of an instrument. The style is which shared
-- summary that review started from, and changing style is an edit to the draft
-- rather than a second draft. So the constraint that expresses the product is
-- (org_id, document_id), and it belongs in the database: this is exactly the
-- kind of rule the application would enforce correctly until the day a second
-- code path forgot to.
--
-- Nothing is lost by the tightening. The whole style catalogue stays in
-- `summaries`, global and cached, and a firm reads whichever variant it prefers.

-- No rows exist yet - drafts is empty, since no organization has ever existed -
-- so this is a clean swap rather than a migration of data. Written to fail loudly
-- if that ever stops being true.
DO $$
DECLARE
  v_duplicates integer;
BEGIN
  SELECT count(*) INTO v_duplicates FROM (
    SELECT org_id, document_id FROM drafts GROUP BY org_id, document_id HAVING count(*) > 1
  ) d;

  IF v_duplicates > 0 THEN
    RAISE EXCEPTION
      'drafts holds % (org, document) pairs with more than one row; merge them before tightening the constraint',
      v_duplicates;
  END IF;
END;
$$;

ALTER TABLE drafts DROP CONSTRAINT IF EXISTS drafts_org_summary_unique;

ALTER TABLE drafts
  ADD CONSTRAINT drafts_org_document_unique UNIQUE (org_id, document_id);

COMMENT ON CONSTRAINT drafts_org_document_unique ON drafts IS
  'Bir belge, bir büro için tek taslak. Stil, taslağın hangi ortak özetten başladığıdır; stil değişimi ikinci bir taslak değil, aynı taslağın düzenlenmesidir.';
