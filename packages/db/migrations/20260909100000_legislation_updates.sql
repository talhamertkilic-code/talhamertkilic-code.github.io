-- Which consolidated instrument changed today.
--
-- The Official Gazette publishes the *amending* instrument - "Regulation
-- amending the Regulation on X" - and never names the consolidated text that now
-- reads differently. That second question is the one a lawyer actually asks, and
-- mevzuat.gov.tr answers it on its home page, server-rendered, in a table titled
-- BUGÜN GÜNCELLENENLER.
--
-- Measured on 2026-09-09: nine instruments, one of them the Social Security
-- Institution's Health Implementation Communiqué, originally published in 2013.
-- Nothing in the Gazette's own index says that a 2013 communiqué changed today.
--
-- Why its own table rather than `documents`:
--
-- These rows have no body. A row in `documents` without body text would flow
-- into the classifier and the summariser, and a summary must be traceable to a
-- verbatim quote in its source - so it would either produce nothing or produce
-- something unciteable. This is a change *event*, not a publication, and giving
-- it a narrow table of its own keeps it out of a pipeline that would not know
-- what to do with it.

CREATE TABLE legislation_updates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id uuid NOT NULL REFERENCES sources (id) ON DELETE RESTRICT,

  -- The instrument's identity at the institution. All three parts are needed:
  -- numbers repeat across types and across republication series ("tertip").
  mevzuat_no integer NOT NULL,
  mevzuat_tur integer NOT NULL,
  tertip integer NOT NULL,

  title text NOT NULL,
  /* Type as printed: "Üniversite Yönetmelikleri", "Cumhurbaşkanı Kararları". */
  type_label text,
  /* Canonical, citable URL of the consolidated text. */
  url text NOT NULL,
  /* The site serves some instruments as PDF; a later fetch needs a different reader. */
  is_pdf boolean NOT NULL DEFAULT false,

  -- The Gazette reference printed on the row belongs to the instrument's FIRST
  -- publication, not to today's amendment - 2013 for the communiqué above. The
  -- column names say `original` because reading them as the change date would
  -- misdate every row, and would invite a join against the Gazette on an issue
  -- number that has nothing to do with the change.
  original_gazette_date date,
  original_gazette_issue integer,

  /* The day the institution listed it as updated. */
  updated_on date NOT NULL,
  observed_at timestamptz NOT NULL DEFAULT now(),

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Polling the same page twice in one day must not produce two rows, and the
-- page is polled every fifteen minutes inside its window. A genuine second
-- change on a later day is a new row, which is what makes the table a history.
CREATE UNIQUE INDEX legislation_updates_identity_day_idx
  ON legislation_updates (mevzuat_tur, mevzuat_no, tertip, updated_on);

/* The daily view: "what changed today", newest first. */
CREATE INDEX legislation_updates_day_idx ON legislation_updates (updated_on DESC);

/* Unindexed foreign keys are what the schema audit looks for. */
CREATE INDEX legislation_updates_source_idx ON legislation_updates (source_id);

--------------------------------------------------------------------------------
-- Access
--------------------------------------------------------------------------------
-- Global content, like documents: public legislation, identical for every firm.
-- The application reads; only the pipeline (owner) writes.

ALTER TABLE legislation_updates ENABLE ROW LEVEL SECURITY;

CREATE POLICY content_read ON legislation_updates FOR SELECT TO mr_app USING (true);

GRANT SELECT ON legislation_updates TO mr_app;

--------------------------------------------------------------------------------
-- Retention
--------------------------------------------------------------------------------
-- Every table carries a rule or the gap detector flags it, and "it is small" is
-- not a rule. Three years, matching the audit horizon: this is the record that
-- answers "which version of this rule was in force on that date", which is the
-- same question superseded_documents is archived rather than deleted for.
--
-- No personal data: an instrument number, a public title and a public URL.

INSERT INTO retention_policies (dataset, retention_days, action, max_rows_per_run, rationale_tr)
VALUES (
  'legislation_updates',
  1095,
  'delete',
  5000,
  'Konsolide mevzuatın hangi gün değiştiği kaydı 3 yıl. Kişisel veri içermez; ' ||
  '"o tarihte hangi kural yürürlükteydi" sorusunu cevaplamak için tutulur.'
)
ON CONFLICT (dataset) DO NOTHING;
