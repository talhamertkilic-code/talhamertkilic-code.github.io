-- The compliance calendar: the dates each regulation sets, where a firm can see
-- them, subscribe to them, and be reminded of them.
--
-- A firm following the Gazette reads that a regulation "1/1/2027 tarihinde
-- yürürlüğe girer" and that banks have "altı ay içinde" to comply, and then has
-- to copy both into a calendar by hand - which is the step that gets skipped.
-- The dates are now read out of the text (packages/core/src/domain/deadlines.ts,
-- no model: every date comes with the sentence that set it) and kept here.
--
-- Three parts:
--
--   1. document_deadlines - global content, like summaries: one read per
--      document, shared by every firm. Public legislation; no personal data.
--   2. calendar_feeds - one subscription address per firm, for Outlook and
--      Google Calendar. Calendar apps cannot send a bearer token, so the address
--      carries a random token, stored here only as its hash.
--   3. deadline_reminders - who was reminded of which date, seven days and one
--      day before, so a reminder goes out once.

--------------------------------------------------------------------------------
-- 1. The dates
--------------------------------------------------------------------------------

CREATE TABLE document_deadlines (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id        uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  kind               text NOT NULL,
  due_on             date NOT NULL,
  basis              text NOT NULL,
  -- The sentence that set the date, cut from documents.body_text. It stays when
  -- the retention sweep drops the body: the calendar entry has to keep its
  -- evidence for as long as the entry exists.
  quote              text NOT NULL,
  start_offset       integer NOT NULL,
  end_offset         integer NOT NULL,
  extractor_version  text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT document_deadlines_kind_valid CHECK (kind IN ('effective', 'deadline')),
  CONSTRAINT document_deadlines_basis_valid CHECK (basis IN (
    'explicit_date', 'publication_date', 'after_publication', 'after_effective', 'following_period'
  )),
  CONSTRAINT document_deadlines_quote_sane CHECK (char_length(quote) BETWEEN 15 AND 2000),
  CONSTRAINT document_deadlines_offsets_sane CHECK (start_offset >= 0 AND end_offset > start_offset),
  CONSTRAINT document_deadlines_one_per_sentence UNIQUE (document_id, kind, due_on, start_offset)
);

CREATE INDEX document_deadlines_due_on_idx ON document_deadlines (due_on);

-- Which reader last went through a document. Null: never read. A document whose
-- text yields no date is still marked, or it would be read again every hour.
ALTER TABLE documents ADD COLUMN deadlines_scanned_version text;

ALTER TABLE document_deadlines ENABLE ROW LEVEL SECURITY;
CREATE POLICY content_read ON document_deadlines FOR SELECT TO mr_app USING (true);
GRANT SELECT ON document_deadlines TO mr_app;

--------------------------------------------------------------------------------
-- 2. The subscription address
--------------------------------------------------------------------------------

CREATE TABLE calendar_feeds (
  org_id              uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  token_hash          text NOT NULL,
  created_by_user_id  uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT calendar_feeds_token_hash_is_sha256 CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT calendar_feeds_token_hash_unique UNIQUE (token_hash)
);

ALTER TABLE calendar_feeds ENABLE ROW LEVEL SECURITY;
ALTER TABLE calendar_feeds FORCE ROW LEVEL SECURITY;

CREATE POLICY org_isolation ON calendar_feeds
  USING (org_id = app.current_org_id())
  WITH CHECK (org_id = app.current_org_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON calendar_feeds TO mr_app;

-- The one read that has no tenant context: a calendar app fetching the address.
-- The token's hash is the whole credential; the function answers with that
-- firm's dates and nothing that identifies a person - titles of public
-- legislation, the dates, the sentences. Discarded drafts are left out.
CREATE FUNCTION app.calendar_feed_items(p_token_hash text, p_from date, p_to date)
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
    JOIN public.drafts d            ON d.org_id = f.org_id AND d.status <> 'discarded'
    JOIN public.summaries s         ON s.id = d.summary_id
    JOIN public.documents doc       ON doc.id = d.document_id
    JOIN public.sources src         ON src.id = doc.source_id
    JOIN public.document_deadlines dd ON dd.document_id = d.document_id
   WHERE f.token_hash = p_token_hash
     AND dd.due_on BETWEEN p_from AND p_to
   ORDER BY dd.due_on, doc.title;
$$;

REVOKE ALL ON FUNCTION app.calendar_feed_items(text, date, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.calendar_feed_items(text, date, date) TO mr_app;

--------------------------------------------------------------------------------
-- 3. Reminders, once each
--------------------------------------------------------------------------------

-- Keyed on the date rather than on a document_deadlines row: a better reader
-- rewrites those rows, and a reminder already sent for 1 January must not be sent
-- again because the row that described it was replaced.
CREATE TABLE deadline_reminders (
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  org_id       uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  document_id  uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  kind         text NOT NULL,
  due_on       date NOT NULL,
  days_before  integer NOT NULL,
  sent_at      timestamptz NOT NULL DEFAULT now(),

  PRIMARY KEY (user_id, document_id, kind, due_on, days_before),
  CONSTRAINT deadline_reminders_kind_valid CHECK (kind IN ('effective', 'deadline')),
  CONSTRAINT deadline_reminders_days_valid CHECK (days_before IN (7, 1))
);

CREATE INDEX deadline_reminders_org_idx ON deadline_reminders (org_id);
CREATE INDEX deadline_reminders_document_idx ON deadline_reminders (document_id);

ALTER TABLE deadline_reminders ENABLE ROW LEVEL SECURITY;
ALTER TABLE deadline_reminders FORCE ROW LEVEL SECURITY;

CREATE POLICY org_isolation ON deadline_reminders
  USING (org_id = app.current_org_id())
  WITH CHECK (org_id = app.current_org_id());
-- No grant to mr_app: only the worker writes and reads these.

-- Who is due a reminder today. Members who turned notifications off get none; a
-- removed member is no longer a member and gets none either. Counts, titles and
-- dates only - the reminder email carries no client's address.
CREATE FUNCTION app.due_deadline_reminders(p_today date)
RETURNS TABLE (
  user_id          uuid,
  org_id           uuid,
  email            text,
  document_id      uuid,
  kind             text,
  due_on           date,
  days_before      integer,
  basis            text,
  document_title   text,
  official_ref     text,
  source_name_tr   text,
  subject_tr       text,
  draft_id         uuid,
  recipient_count  integer
)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT p.user_id, p.org_id, u.email, dd.document_id, dd.kind, dd.due_on,
         (dd.due_on - p_today)::integer, dd.basis,
         doc.title, doc.official_ref, src.name_tr,
         coalesce(d.subject_tr, s.subject_tr, doc.title),
         d.id,
         (SELECT count(*)::integer FROM public.draft_recipients dr
           WHERE dr.draft_id = d.id AND dr.selection <> 'removed_by_lawyer')
    FROM public.notification_preferences p
    JOIN public.users u               ON u.id = p.user_id
    JOIN public.memberships m         ON m.user_id = p.user_id AND m.org_id = p.org_id
    JOIN public.drafts d              ON d.org_id = p.org_id AND d.status <> 'discarded'
    JOIN public.summaries s           ON s.id = d.summary_id
    JOIN public.documents doc         ON doc.id = d.document_id
    JOIN public.sources src           ON src.id = doc.source_id
    JOIN public.document_deadlines dd ON dd.document_id = d.document_id
   WHERE p.cadence <> 'off'
     AND (dd.due_on - p_today) IN (7, 1)
     AND NOT EXISTS (
       SELECT 1 FROM public.deadline_reminders r
        WHERE r.user_id = p.user_id AND r.document_id = dd.document_id
          AND r.kind = dd.kind AND r.due_on = dd.due_on
          AND r.days_before = (dd.due_on - p_today)
     )
   ORDER BY p.user_id, dd.due_on, doc.title;
$$;

REVOKE ALL ON FUNCTION app.due_deadline_reminders(date) FROM PUBLIC;

INSERT INTO retention_policies (dataset, retention_days, rationale_tr) VALUES
  ('deadline_reminders', 400,
   'Uyum takvimi hatırlatmalarının gönderim kaydı. Aynı tarih için ikinci hatırlatmayı önlemek içindir; tarih geçtikten sonra işlevi kalmaz.')
ON CONFLICT (dataset) DO NOTHING;

--------------------------------------------------------------------------------
-- 4. The jobs
--------------------------------------------------------------------------------

-- Hourly: a new document is on the calendar within the hour, and the first run
-- after this migration reads every document already stored.
SELECT cron.schedule(
  'extract-deadlines', '20 * * * *',
  $cron$ SELECT app.enqueue_once('notify', jsonb_build_object('job', 'extract-deadlines')); $cron$
);

-- 09:00 Istanbul (06:00 UTC): the start of a working day, after the Gazette.
SELECT cron.schedule(
  'deadline-reminders', '0 6 * * *',
  $cron$ SELECT app.enqueue_once('notify', jsonb_build_object('job', 'deadline-reminders')); $cron$
);
