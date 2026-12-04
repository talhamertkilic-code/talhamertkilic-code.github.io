-- English for clients who read English, and a text that cannot change once a
-- lawyer has approved it.
--
-- 1. The freeze (found 2026-09-14, while adding the English text). Red line #2
--    says approval covers the text as well as the list. The list was pinned by
--    a digest; the text was pinned by nothing. `editDraft` updated body_tr
--    whatever the draft's status, and the sending path reads
--    coalesce(d.body_tr, s.body_tr) when it bundles and again when it sends -
--    so an edit made after approval went out under the approving lawyer's name
--    without them seeing it. No draft had been approved yet. Now the database
--    refuses any change to an approved, queued, sent or discarded draft's text,
--    except the retention sweep emptying an archived body.
--
-- 2. English. A client whose profile says `en` receives the English text of
--    what the lawyer approved. The English is produced once per summary and
--    shared by every firm (summary_translations, like summaries), from the
--    machine's Turkish summary only: a lawyer's own edit can contain anything
--    they typed, a client's name included, and it is never sent to a model
--    (red line #1). A firm that edits the Turkish therefore reviews and saves
--    the English itself before approving for English readers.
--
--    Approval covers the English text too: it is copied onto the draft at the
--    moment of approval, so a later translation version cannot change what an
--    approved draft sends.

--------------------------------------------------------------------------------
-- 1. English text on drafts, and when each language was last edited
--------------------------------------------------------------------------------

ALTER TABLE drafts
  ADD COLUMN subject_en        text,
  ADD COLUMN body_en           text,
  ADD COLUMN body_tr_edited_at timestamptz,
  ADD COLUMN body_en_edited_at timestamptz,
  -- Set at approval when English readers were on the list; the English text is
  -- then on the row, pinned like the Turkish.
  ADD COLUMN approved_en       boolean NOT NULL DEFAULT false;

ALTER TABLE drafts
  ADD CONSTRAINT drafts_approved_en_has_text
    CHECK (NOT approved_en OR body_en IS NOT NULL OR lifecycle = 'archived');

ALTER TABLE draft_revisions
  ADD COLUMN language text NOT NULL DEFAULT 'tr',
  ADD CONSTRAINT draft_revisions_language_valid CHECK (language IN ('tr', 'en'));

--------------------------------------------------------------------------------
-- 2. The freeze
--------------------------------------------------------------------------------

CREATE FUNCTION app.freeze_approved_draft_text()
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
     OR (NEW.body_tr IS DISTINCT FROM OLD.body_tr
         AND NOT (NEW.body_tr IS NULL AND NEW.lifecycle::text = 'archived'))
     OR (NEW.body_en IS DISTINCT FROM OLD.body_en
         AND NOT (NEW.body_en IS NULL AND NEW.lifecycle::text = 'archived'))
  THEN
    RAISE EXCEPTION
      'The text of a draft in state "%" cannot change: the approval covered this text (CLAUDE.md red line #2).',
      OLD.status
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER drafts_text_frozen_after_approval
  BEFORE UPDATE ON drafts
  FOR EACH ROW EXECUTE FUNCTION app.freeze_approved_draft_text();

--------------------------------------------------------------------------------
-- 3. Translations, shared by every firm
--------------------------------------------------------------------------------

CREATE TABLE summary_translations (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  summary_id      uuid NOT NULL REFERENCES summaries(id) ON DELETE CASCADE,
  language        text NOT NULL,
  status          text NOT NULL,
  subject         text,
  body            text,
  -- Why a translation was refused: a number or a date it did not carry over
  -- faithfully. Nothing personal: the input was a summary of public legislation.
  failure_reason  text,
  model           text NOT NULL,
  prompt_version  text NOT NULL,
  input_tokens    integer NOT NULL DEFAULT 0,
  output_tokens   integer NOT NULL DEFAULT 0,
  created_at      timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT summary_translations_language_valid CHECK (language IN ('en')),
  CONSTRAINT summary_translations_status_valid CHECK (status IN ('ready', 'failed')),
  CONSTRAINT summary_translations_ready_has_text
    CHECK (status <> 'ready' OR (subject IS NOT NULL AND body IS NOT NULL)),
  CONSTRAINT summary_translations_failed_has_reason
    CHECK (status <> 'failed' OR failure_reason IS NOT NULL),
  CONSTRAINT summary_translations_one_per_version UNIQUE (summary_id, language, prompt_version)
);

ALTER TABLE summary_translations ENABLE ROW LEVEL SECURITY;
CREATE POLICY content_read ON summary_translations FOR SELECT TO mr_app USING (true);
GRANT SELECT ON summary_translations TO mr_app;
