-- Telling a firm that a law it follows has changed.
--
-- The watch list has been half a feature since it was built. Following a law
-- raises the priority of any draft that cites it, and the panel's watch page
-- shows how many times each law's consolidated text changed in the last thirty
-- days. Both require somebody to be looking.
--
-- The event nobody was told about is the second one: mevzuat.gov.tr republishing
-- the consolidated text of a law. That is not a Gazette item we crawl into a
-- draft - it is the law itself now reading differently - and for a firm that
-- follows 6102 or 6698 it is the single most important thing we know. It sat in
-- `legislation_updates` and went nowhere.
--
-- So: one email, from us, to the members who asked for notifications. Not a
-- client bulletin - no ETK, no consent, no unsubscribe token; it is a service
-- notification about the firm's own account and it carries the numbers and
-- titles of public legislation, which is what the lawyer notification has
-- always carried.
--
-- What makes this awkward and is the reason for a table: a consolidation has no
-- row of ours to hang "already told them" on. `legislation_updates` is global -
-- one row serves every firm - and the same law can be consolidated twice in a
-- week. Keyed on (user, law, date) the dedupe is exact, and a second worker, a
-- retry or a restarted cron cannot produce a duplicate.

CREATE TABLE watched_law_notices (
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  org_id      uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  law_number  integer NOT NULL,
  /* The day the consolidated text changed, as mevzuat.gov.tr published it. */
  updated_on  date NOT NULL,
  sent_at     timestamptz NOT NULL DEFAULT now(),

  PRIMARY KEY (user_id, law_number, updated_on)
);

COMMENT ON TABLE watched_law_notices IS
  'Takip edilen bir kanunun değiştiği hangi kullanıcıya hangi tarih için bildirildi. Aynı değişiklik ikinci kez duyurulmasın diye; kişisel veri taşımaz.';

CREATE INDEX watched_law_notices_org_idx ON watched_law_notices (org_id, sent_at);

ALTER TABLE watched_law_notices ENABLE ROW LEVEL SECURITY;
ALTER TABLE watched_law_notices FORCE ROW LEVEL SECURITY;
REVOKE ALL ON watched_law_notices FROM PUBLIC;

CREATE POLICY org_isolation ON watched_law_notices
  USING (org_id = app.current_org_id())
  WITH CHECK (org_id = app.current_org_id());

-- Read only for the application; the worker writes it on the owner connection,
-- the same arrangement `deadline_reminders` has and for the same reason: a
-- record that a notification was sent is not something a request should be able
-- to forge or clear.
GRANT SELECT ON watched_law_notices TO mr_app;

INSERT INTO retention_policies (dataset, retention_days, rationale_tr) VALUES
  ('watched_law_notices', 400,
   'Takip bildirimi gönderim kaydı. Aynı değişikliğin ikinci kez duyurulmasını önlemek içindir; bir yıl sonra o değişiklik zaten eskimiştir.')
ON CONFLICT (dataset) DO NOTHING;

INSERT INTO deletion_conventions (table_name, marker_column, actor_column, rationale_tr) VALUES
  ('watched_law_notices', NULL, NULL,
   'Gönderilmiş bildirimin kaydı; saklama süpürgesi 400 gün sonra temizler. Kullanıcı silinirse satır da gider (ON DELETE CASCADE).')
ON CONFLICT (table_name) DO NOTHING;

--------------------------------------------------------------------------------
-- Who is owed which notice
--------------------------------------------------------------------------------
-- The decision lives here rather than in the worker for the reason the crawl
-- schedule does: it is a join across five tables and a "not already sent"
-- predicate, and a worker that assembled it in TypeScript would hold the whole
-- of `legislation_updates` in memory to do it.
--
-- `mevzuat_tur = 1` is the whole of the type check and it matters: only type 1
-- is a Kanun. A regulation numbered 6102 is not the Turkish Commercial Code, and
-- announcing it to a firm following 6102 would be worse than silence - it is the
-- kind of wrong that costs trust in every notification after it.

CREATE OR REPLACE FUNCTION app.due_watched_law_notices(p_within_days integer DEFAULT 7)
RETURNS TABLE (
  user_id      uuid,
  org_id       uuid,
  email        text,
  law_number   integer,
  /* The law's name as the documents cite it; null when nothing has named it. */
  law_name_tr  text,
  updated_on   date,
  title        text,
  url          text
)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT
    p.user_id,
    w.org_id,
    p.notify_email,
    w.law_number,
    (SELECT n.name_tr
       FROM public.document_law_refs n
      WHERE n.law_number = w.law_number AND n.name_tr IS NOT NULL
      GROUP BY n.name_tr
      ORDER BY count(*) DESC, n.name_tr
      LIMIT 1),
    lu.updated_on,
    lu.title,
    lu.url
  FROM public.watched_laws w
  JOIN public.legislation_updates lu
    ON lu.mevzuat_tur = 1
   AND lu.mevzuat_no = w.law_number
   AND lu.updated_on >= current_date - make_interval(days => p_within_days)
  JOIN public.notification_preferences p
    ON p.org_id = w.org_id
   AND p.cadence <> 'off'
   AND p.notify_email IS NOT NULL
  -- A preference row outlives the membership it was made under; without this a
  -- lawyer who left the firm keeps hearing what that firm follows.
  JOIN public.memberships m ON m.org_id = p.org_id AND m.user_id = p.user_id
  WHERE w.deleted_at IS NULL
    -- Nothing from before they started following it. A firm that adds 6102
    -- today is not owed last month's amendments, and sending them would make
    -- the first notification the least useful one.
    AND lu.updated_on >= w.created_at::date
    AND NOT EXISTS (
      SELECT 1 FROM public.watched_law_notices s
       WHERE s.user_id = p.user_id
         AND s.law_number = w.law_number
         AND s.updated_on = lu.updated_on
    )
  ORDER BY p.user_id, lu.updated_on DESC, w.law_number;
$$;

COMMENT ON FUNCTION app.due_watched_law_notices(integer) IS
  'Takip edilen kanunun değişmiş ve henüz duyurulmamış konsolide metinleri, bildirim adresi veren üyeler için.';

REVOKE ALL ON FUNCTION app.due_watched_law_notices(integer) FROM PUBLIC;

--------------------------------------------------------------------------------
-- Every hour, at 45 past
--------------------------------------------------------------------------------
-- Offset from the other notify jobs (15 pending drafts, 20 and 25 extraction) so
-- four of them do not wake the same one-worker instance at the same minute.

SELECT cron.schedule(
  'watched-law-notices', '45 * * * *',
  $cron$ SELECT app.enqueue_once('notify', jsonb_build_object('job', 'watched-law-notices')); $cron$
);
