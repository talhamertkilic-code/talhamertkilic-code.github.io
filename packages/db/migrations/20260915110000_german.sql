-- German, beside English.
--
-- Asked for on 2026-09-15: summaries in Turkish, English and German, in every
-- plan. English has worked since 20260914110000 and German follows it exactly:
--
--   - produced once per summary, from the machine's Turkish only - never from a
--     lawyer's edit, which can hold anything they typed (red line #1) - and
--     shared by every firm (summary_translations, one row per language);
--   - pinned onto the draft at approval for the clients who read it, so a later
--     translation cannot change what an approved draft sends;
--   - frozen with the rest of the text once approved (red line #2).
--
-- Reading a translation needs no plan: a Solo lawyer opens a summary in English
-- or German like any other. Sending one to a client is client delivery, which is
-- Büro's and Partner's as it always was.

--------------------------------------------------------------------------------
-- 1. The closed lists
--------------------------------------------------------------------------------

ALTER TABLE recipients DROP CONSTRAINT recipients_language_valid;
ALTER TABLE recipients
  ADD CONSTRAINT recipients_language_valid CHECK (language IN ('tr', 'en', 'de'));

ALTER TABLE draft_revisions DROP CONSTRAINT draft_revisions_language_valid;
ALTER TABLE draft_revisions
  ADD CONSTRAINT draft_revisions_language_valid CHECK (language IN ('tr', 'en', 'de'));

ALTER TABLE summary_translations DROP CONSTRAINT summary_translations_language_valid;
ALTER TABLE summary_translations
  ADD CONSTRAINT summary_translations_language_valid CHECK (language IN ('en', 'de'));

--------------------------------------------------------------------------------
-- 2. German text on drafts
--------------------------------------------------------------------------------

ALTER TABLE drafts
  ADD COLUMN subject_de        text,
  ADD COLUMN body_de           text,
  ADD COLUMN body_de_edited_at timestamptz,
  -- Set at approval when German readers were on the list; the German text is
  -- then on the row, pinned like the Turkish and the English.
  ADD COLUMN approved_de       boolean NOT NULL DEFAULT false;

ALTER TABLE drafts
  ADD CONSTRAINT drafts_approved_de_has_text
    CHECK (NOT approved_de OR body_de IS NOT NULL OR lifecycle = 'archived');

--------------------------------------------------------------------------------
-- 3. The freeze covers German too
--------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.freeze_approved_draft_text()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF OLD.status::text IN ('pending_review', 'edited') THEN
    RETURN NEW;
  END IF;

  IF NEW.subject_tr IS DISTINCT FROM OLD.subject_tr
     OR NEW.subject_en IS DISTINCT FROM OLD.subject_en
     OR NEW.subject_de IS DISTINCT FROM OLD.subject_de
     OR (NEW.body_tr IS DISTINCT FROM OLD.body_tr
         AND NOT (NEW.body_tr IS NULL AND NEW.lifecycle::text = 'archived'))
     OR (NEW.body_en IS DISTINCT FROM OLD.body_en
         AND NOT (NEW.body_en IS NULL AND NEW.lifecycle::text = 'archived'))
     OR (NEW.body_de IS DISTINCT FROM OLD.body_de
         AND NOT (NEW.body_de IS NULL AND NEW.lifecycle::text = 'archived'))
  THEN
    RAISE EXCEPTION
      'The text of a draft in state "%" cannot change: the approval covered this text (CLAUDE.md red line #2).',
      OLD.status
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

--------------------------------------------------------------------------------
-- 4. The application may ask for either language
--------------------------------------------------------------------------------
-- The same narrow door as 20260914111000, with one field more. The language is
-- read from a closed list and rebuilt into the payload, never passed through.

CREATE OR REPLACE FUNCTION app.enqueue_from_app(p_queue text, p_payload jsonb)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_org      uuid := app.current_org_id();
  v_summary  uuid;
  v_language text;
BEGIN
  IF v_org IS NULL THEN
    RAISE EXCEPTION 'enqueue_from_app needs a tenant context (see withTenant).'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF p_queue = 'deliver' AND p_payload ? 'bundleForOrgId' THEN
    IF (p_payload->>'bundleForOrgId') IS DISTINCT FROM v_org::text THEN
      RAISE EXCEPTION 'A firm may only start its own delivery run.'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    -- Rebuilt rather than passed through: only these two fields reach the queue.
    RETURN app.enqueue('deliver', jsonb_build_object(
      'bundleForOrgId', v_org::text,
      'immediate', coalesce((p_payload->>'immediate')::boolean, false)
    ));
  END IF;

  IF p_queue = 'summarise' AND p_payload->>'job' = 'translate' THEN
    v_summary := (p_payload->>'summaryId')::uuid;
    v_language := coalesce(p_payload->>'language', 'en');
    IF v_language NOT IN ('en', 'de') THEN
      RAISE EXCEPTION 'No translation into "%" is offered.', v_language
        USING ERRCODE = 'invalid_parameter_value';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.drafts d WHERE d.org_id = v_org AND d.summary_id = v_summary
    ) THEN
      RAISE EXCEPTION 'A firm may only ask for the translation of a summary it has a draft of.'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN app.enqueue_once('summarise', jsonb_build_object(
      'job', 'translate',
      'summaryId', v_summary::text,
      'language', v_language,
      'retry', coalesce((p_payload->>'retry')::boolean, false)
    ));
  END IF;

  RAISE EXCEPTION 'The application may not queue this job: %', p_queue
    USING ERRCODE = 'insufficient_privilege';
END;
$$;
