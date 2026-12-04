-- RLS for the content tables, plus the integrity constraints the ORM cannot
-- express. Rules the database enforces are rules that hold even when application
-- code is wrong, which is the only kind worth relying on.

--------------------------------------------------------------------------------
-- 1. Referential integrity the schema generator could not infer
--------------------------------------------------------------------------------

-- draft_recipients.recipient_id had no foreign key. Recipients are soft-deleted
-- (deleted_at), so RESTRICT is right: a recipient who has been written to cannot
-- be hard-deleted out from under the delivery record that proves it.
ALTER TABLE draft_recipients
  ADD CONSTRAINT draft_recipients_recipient_id_fk
  FOREIGN KEY (recipient_id) REFERENCES recipients(id) ON DELETE RESTRICT;

-- Superseding legislation points at the document that replaced it.
ALTER TABLE documents
  ADD CONSTRAINT documents_superseded_by_fk
  FOREIGN KEY (superseded_by_document_id) REFERENCES documents(id) ON DELETE SET NULL;

-- A draft's summary must belong to that draft's document. Without this, an
-- application bug could attach the wrong regulation's summary to a document and
-- the lawyer would approve text about something else entirely.
ALTER TABLE summaries ADD CONSTRAINT summaries_id_document_unique UNIQUE (id, document_id);
ALTER TABLE drafts
  ADD CONSTRAINT drafts_summary_matches_document_fk
  FOREIGN KEY (summary_id, document_id) REFERENCES summaries(id, document_id);

--------------------------------------------------------------------------------
-- 2. Domain constraints
--------------------------------------------------------------------------------

ALTER TABLE documents
  ADD CONSTRAINT documents_content_hash_is_sha256 CHECK (content_hash ~ '^[0-9a-f]{64}$'),
  -- A purged body and a present body are mutually exclusive states.
  ADD CONSTRAINT documents_purge_consistent
    CHECK ((body_purged_at IS NULL) OR (body_text IS NULL)),
  ADD CONSTRAINT documents_not_self_superseding
    CHECK (superseded_by_document_id IS DISTINCT FROM id);

ALTER TABLE document_tags
  ADD CONSTRAINT document_tags_audience_valid
    CHECK (audience IN ('entrepreneur','investor','both','none')),
  ADD CONSTRAINT document_tags_urgency_valid
    CHECK (urgency IN ('critical','high','normal','info')),
  ADD CONSTRAINT document_tags_confidence_range CHECK (confidence BETWEEN 0 AND 100);

ALTER TABLE summaries
  -- A summary is written for a deliverable audience. `none` documents are dropped
  -- by the classifier and never summarised at all.
  ADD CONSTRAINT summaries_audience_valid CHECK (audience IN ('entrepreneur','investor')),
  ADD CONSTRAINT summaries_style_valid CHECK (style IN (
    'flash','executive','action_list','before_after',
    'risk_card','client_letter','faq','technical')),
  ADD CONSTRAINT summaries_use_count_non_negative CHECK (use_count >= 0),
  ADD CONSTRAINT summaries_purge_consistent
    CHECK ((body_purged_at IS NULL) OR (body_tr IS NULL));

ALTER TABLE summary_citations
  ADD CONSTRAINT summary_citations_verified_valid
    CHECK (verified IN ('pending','verified','failed')),
  ADD CONSTRAINT summary_citations_offsets_ordered
    CHECK (start_offset IS NULL OR end_offset IS NULL OR start_offset <= end_offset);

-- Approval must record who approved and when. Sending on behalf of a law firm
-- without an attributable approval is the one thing this system must never do.
ALTER TABLE drafts
  ADD CONSTRAINT drafts_approval_is_attributable CHECK (
    status NOT IN ('approved','queued','sent')
    OR (approved_by_user_id IS NOT NULL AND approved_at IS NOT NULL)
  ),
  ADD CONSTRAINT drafts_discard_has_timestamp CHECK (
    (status <> 'discarded') OR (discarded_at IS NOT NULL)
  );

ALTER TABLE recipients
  -- Segments drive targeting; an empty array would silently match nothing.
  ADD CONSTRAINT recipients_segments_not_empty CHECK (cardinality(segments) > 0),
  ADD CONSTRAINT recipients_segments_valid
    CHECK (segments <@ ARRAY['entrepreneur','investor']::text[]),
  ADD CONSTRAINT recipients_email_shape CHECK (email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$');

ALTER TABLE sources
  ADD CONSTRAINT sources_daily_budget_sane CHECK (daily_request_budget BETWEEN 1 AND 5000),
  -- Suspension is the kill switch; it must always carry a reason we can cite.
  ADD CONSTRAINT sources_suspension_has_reason
    CHECK ((status <> 'suspended') OR (suspended_reason IS NOT NULL));

ALTER TABLE dsr_requests
  -- KVKK allows 30 days; the deadline must never be recorded as later than that.
  ADD CONSTRAINT dsr_due_within_30_days
    CHECK (due_at <= received_at + interval '30 days');

--------------------------------------------------------------------------------
-- 3. updated_at maintenance
--------------------------------------------------------------------------------
-- Kept in the database rather than the ORM so that a manual fix or a background
-- job cannot leave a stale timestamp behind.

CREATE OR REPLACE FUNCTION app.touch_updated_at() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'organizations','users','memberships','dsr_requests','retention_policies',
    'plans','plan_entitlements','subscriptions','usage_counters',
    'sources','org_sources','recipients',
    'documents','document_tags','summaries','summary_citations',
    'drafts','draft_revisions','draft_recipients'
  ]
  LOOP
    EXECUTE format(
      'CREATE TRIGGER %I_touch_updated_at BEFORE UPDATE ON %I
         FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at()', t, t);
  END LOOP;
END
$$;

--------------------------------------------------------------------------------
-- 4. Row-level security
--------------------------------------------------------------------------------

-- Tenant-scoped: a firm's drafts, its edit history, its recipient lists.
ALTER TABLE drafts            ENABLE ROW LEVEL SECURITY;
ALTER TABLE draft_revisions   ENABLE ROW LEVEL SECURITY;
ALTER TABLE draft_recipients  ENABLE ROW LEVEL SECURITY;
ALTER TABLE drafts            FORCE ROW LEVEL SECURITY;
ALTER TABLE draft_revisions   FORCE ROW LEVEL SECURITY;
ALTER TABLE draft_recipients  FORCE ROW LEVEL SECURITY;

CREATE POLICY org_isolation ON drafts
  USING (org_id = app.current_org_id())
  WITH CHECK (org_id = app.current_org_id());

CREATE POLICY org_isolation ON draft_revisions
  USING (org_id = app.current_org_id())
  WITH CHECK (org_id = app.current_org_id());

CREATE POLICY org_isolation ON draft_recipients
  USING (org_id = app.current_org_id())
  WITH CHECK (org_id = app.current_org_id());

-- Global content: public legislation and its summaries, identical for everyone.
-- Read-only for the application; only the pipeline (owner) writes here.
ALTER TABLE documents         ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_tags     ENABLE ROW LEVEL SECURITY;
ALTER TABLE summaries         ENABLE ROW LEVEL SECURITY;
ALTER TABLE summary_citations ENABLE ROW LEVEL SECURITY;
ALTER TABLE raw_snapshots     ENABLE ROW LEVEL SECURITY;

CREATE POLICY content_read ON documents         FOR SELECT TO mr_app USING (true);
CREATE POLICY content_read ON document_tags     FOR SELECT TO mr_app USING (true);
CREATE POLICY content_read ON summaries         FOR SELECT TO mr_app USING (true);
CREATE POLICY content_read ON summary_citations FOR SELECT TO mr_app USING (true);
-- raw_snapshots gets no policy: debugging artefacts are for the pipeline alone.

--------------------------------------------------------------------------------
-- 5. Grants
--------------------------------------------------------------------------------

GRANT SELECT, INSERT, UPDATE, DELETE ON drafts, draft_recipients TO mr_app;
-- Revisions are the audit trail of what a lawyer changed: append and read only.
GRANT SELECT, INSERT ON draft_revisions TO mr_app;
GRANT SELECT ON documents, document_tags, summaries, summary_citations TO mr_app;
-- summaries.use_count is bumped by the application when a firm opens a summary.
GRANT UPDATE (use_count) ON summaries TO mr_app;
