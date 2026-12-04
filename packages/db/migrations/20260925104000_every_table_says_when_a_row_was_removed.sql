-- Deleting became visible, and the convention became something that can be
-- checked rather than remembered.
--
-- The schema had three different ways of saying "this is gone" and several
-- tables with no way of saying it at all:
--
--   recipients.deleted_at        soft delete, with a date, and no record of who
--   organizations.closed_at      a firm, closed
--   email_accounts.revoked_at    a mailbox, disconnected
--   invitations.revoked_at       an invitation, withdrawn
--   watched_laws                 DELETE. The row, and the fact it ever existed.
--   calendar_feeds               DELETE. Including the token, so a cancelled
--                                subscription and one that never existed were
--                                indistinguishable afterwards.
--
-- The three named columns are not a mistake - "closed" and "revoked" say more
-- than "deleted", and renaming them would lose that. What was a mistake is that
-- nothing tied them together, so the question "which rows in this database are
-- deleted, and when were they?" had no answer short of reading every table
-- definition. That question gets asked exactly once, by somebody under a KVKK
-- deadline, and "read the schema" is not an answer.
--
-- So: the tables that hard-deleted get `deleted_at` and `deleted_by_user_id`;
-- the ones that already had a marker get the missing half, which is who; and all
-- of it is written down in `app.deletion_conventions`, a table the security
-- audit reads. A tenant table that is not listed there fails the audit, which
-- means the next table somebody adds cannot quietly have no answer.

--------------------------------------------------------------------------------
-- 1. The tables that used to lose the row
--------------------------------------------------------------------------------

ALTER TABLE watched_laws
  ADD COLUMN deleted_at         timestamptz,
  ADD COLUMN deleted_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL;

-- The unique constraint stays, and following a law again revives the row rather
-- than inserting a second one. That is the correct behaviour anyway: "I followed
-- 6698, unfollowed it, followed it again" is one relationship with a history,
-- not three rows.
COMMENT ON COLUMN watched_laws.deleted_at IS
  'Takipten çıkarıldığı an. NULL = takipte. Aynı kanun yeniden takibe alınırsa bu alan boşaltılır, ikinci satır açılmaz.';

CREATE INDEX watched_laws_org_live_idx ON watched_laws (org_id) WHERE deleted_at IS NULL;

ALTER TABLE calendar_feeds
  ADD COLUMN deleted_at         timestamptz,
  ADD COLUMN deleted_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL;

COMMENT ON COLUMN calendar_feeds.deleted_at IS
  'Takvim aboneliğinin iptal edildiği an. Satır kalır: aynı büro yeni abonelik açtığında aynı satır yeni bir jetonla canlanır.';

-- `relevance_rules` deliberately gets nothing. It already has `state`, and
-- `declined` is what "removed" means for a rule the firm turned down - a second
-- column saying the same thing in a different word is how two answers to one
-- question start disagreeing. It is registered in the catalogue below with
-- `state` as its marker, so the convention has no silent exception.

--------------------------------------------------------------------------------
-- 2. The tables that knew when but not who
--------------------------------------------------------------------------------
-- ON DELETE SET NULL on all of them: the person who deleted something may later
-- close their own account, and their row is pseudonymised rather than removed -
-- but if it ever did go, the deletion record must not go with it.

ALTER TABLE recipients
  ADD COLUMN deleted_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL;

COMMENT ON COLUMN recipients.deleted_by_user_id IS
  'Kaydı silen kullanıcı. NULL, sistemin sildiği anlamına gelir: saklama süresi ya da müvekkilin kendi abonelikten çıkışı.';

ALTER TABLE invitations
  ADD COLUMN revoked_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE email_accounts
  ADD COLUMN revoked_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE organizations
  ADD COLUMN closed_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL;

--------------------------------------------------------------------------------
-- 3. The convention, written down where it can be checked
--------------------------------------------------------------------------------
-- Not documentation - a table, read by `npm run db:audit`. Documentation about a
-- convention drifts from the convention; a row that the audit compares against
-- the catalogue cannot.
--
-- `marker_column` NULL is allowed and means "this table never loses rows", and
-- then `rationale_tr` has to say why. That is the entry somebody has to write
-- deliberately, which is the point: the cheap path is adding the column.

CREATE TABLE deletion_conventions (
  table_name    text PRIMARY KEY,
  -- The column that answers "is this row deleted, and when?". NULL = never deleted.
  marker_column text,
  -- The column that answers "by whom?". NULL where the system is the only actor.
  actor_column  text,
  rationale_tr  text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE deletion_conventions IS
  'Her kiracı tablosu için silme işaretinin hangi sütun olduğu. db:audit bu listeyi şemaya karşı doğrular; listede olmayan tablo denetimden geçmez.';

ALTER TABLE deletion_conventions ENABLE ROW LEVEL SECURITY;
ALTER TABLE deletion_conventions FORCE ROW LEVEL SECURITY;
REVOKE ALL ON deletion_conventions FROM PUBLIC;
-- Not tenant data and not the application's business: the audit reads it as the
-- owner. mr_app gets nothing, which is also what it gets on `app_settings`.

INSERT INTO deletion_conventions (table_name, marker_column, actor_column, rationale_tr) VALUES
  ('recipients', 'deleted_at', 'deleted_by_user_id',
   'Müvekkil kaydı silinmez, yerinde silinir: deliveries satırları ETK ispatı için ona bağlıdır (ON DELETE RESTRICT).'),
  ('organizations', 'closed_at', 'closed_by_user_id',
   'Büro kapatılır. Satır kalır çünkü audit_log ve deliveries ona bağlıdır ve ikisi de 3 yıl yaşar.'),
  ('email_accounts', 'revoked_at', 'revoked_by_user_id',
   'Posta kutusu bağlantısı kesilir; satır kimin ne zaman bağladığının kaydıdır, şifresi ise tetikleyiciyle silinir.'),
  ('invitations', 'revoked_at', 'revoked_by_user_id',
   'Davet geri alınır. Süresi dolan davetleri saklama süpürgesi temizler.'),
  ('watched_laws', 'deleted_at', 'deleted_by_user_id',
   'Takipten çıkarma. Aynı kanun yeniden eklenirse satır canlanır.'),
  ('calendar_feeds', 'deleted_at', 'deleted_by_user_id',
   'Takvim aboneliği iptali. Satır org başına tektir; yeni abonelik aynı satırı yeni jetonla canlandırır.'),
  ('relevance_rules', 'state', 'decided_by_user_id',
   'Kural silinmez: state = declined, büronun kuralı reddettiği anlamına gelir ve kuralın neden uygulanmadığını açıklar.'),
  ('drafts', 'lifecycle', 'NULL',
   'Taslak silinmez; yaşam döngüsü alanı arşivlendiğini söyler ve onaylanmış metin dondurulmuştur.'),
  ('memberships', NULL, NULL,
   'ÜYELİK BİR ERİŞİM İZNİDİR. Kaldırılan izin satır olarak kalsaydı, onu görmezden gelmeyi unutan tek bir sorgu erişimi geri verirdi; kim ne zaman çıkarıldı sorusunu audit_log (membership.removed/left) yanıtlar.'),
  ('auth_sessions', 'revoked_at', NULL,
   'Oturum iptal edilir; satır kalır ki yeniden kullanım tespiti çalışabilsin.'),
  ('audit_log', NULL, NULL,
   'Denetim kaydı silinmez. Silinebilen bir denetim kaydı denetim kaydı değildir.'),
  ('deliveries', NULL, NULL,
   'Gönderim kaydı ETK ispat yüküdür; 3 yıl saklanır ve saklama süpürgesi gövdeyi boşaltır, satırı silmez.'),
  ('delivery_items', NULL, NULL,
   'Gönderime bağlı kalem; deliveries ile aynı saklama kuralına tabidir.'),
  ('legal_acceptances', NULL, NULL,
   'Hukuki metin kabulü kanıttır; silinmez.'),
  ('suppression_list', NULL, NULL,
   'Bastırma listesi bir yasaktır; satırın silinmesi yasağın kalkması olurdu.'),
  ('dsr_requests', NULL, NULL,
   'KVKK başvurusu; durum alanı vardır ve kayıt saklanır.'),
  ('subscriptions', NULL, NULL,
   'Abonelik iptal edilir (status), silinmez.'),
  ('org_sources', NULL, NULL,
   'Kaynak açık/kapalı alanıyla yönetilir (is_enabled); satır silinmez.'),
  ('org_delivery_settings', NULL, NULL,
   'Büro başına tek ayar satırı; silinmez, değiştirilir.'),
  ('notification_preferences', NULL, NULL,
   'Kişi başına tek tercih satırı; kapatmak cadence = off demektir.'),
  ('deadline_reminders', NULL, NULL,
   'Gönderilmiş hatırlatmanın kaydı; saklama süpürgesi tarih geçtikten sonra temizler.'),
  ('partner_inquiries', NULL, NULL,
   'Partner görüşme talebi; saklama süpürgesi temizler.'),
  ('trial_claims', NULL, NULL,
   'Deneme hakkı kaydı kalıcıdır: hesap silinse de deneme bir kezdir.')
ON CONFLICT (table_name) DO NOTHING;

--------------------------------------------------------------------------------
-- 4. Closing an account still removes rather than marks
--------------------------------------------------------------------------------
-- Worth saying plainly, because it looks like an exception to everything above
-- and is not. Soft delete answers "the firm took this off its list" - the row
-- stays because the history is the firm's own. Closing an account answers "this
-- firm asked us to stop holding its data", and marking those rows deleted while
-- keeping them would be answering a different question than the one asked.
--
-- What survives a closure is listed in the route's reply and is the same list as
-- before: the audit log, the delivery records, the subscription history and the
-- trial claim. Everything else goes.
--
-- The only change here is the line that deleted `oauth_states`, a table that
-- stops existing at the bottom of this file.

CREATE OR REPLACE FUNCTION app.close_account(p_user_id uuid)
RETURNS TABLE(outcome text, erased_recipients integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_org       uuid := app.current_org_id();
  v_role      public.membership_role;
  v_leaves    boolean;
  v_recipient record;
  v_erased    integer := 0;
BEGIN
  -- Only as yourself. The id is a parameter because the worker has no session
  -- to read one from; a request does, and a request naming somebody else is an
  -- assistant closing the owner's firm - tried 2026-09-19, and the firm closed.
  IF app.called_by_app() AND p_user_id IS DISTINCT FROM app.current_user_id() THEN
    RAISE EXCEPTION 'Hesabı yalnızca kişinin kendisi kapatabilir ya da ondan ayrılabilir.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF v_org IS NULL THEN
    RAISE EXCEPTION 'close_account needs a tenant context (see withTenant).'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT m.role INTO v_role
    FROM public.memberships m
   WHERE m.org_id = v_org AND m.user_id = p_user_id;

  IF v_role IS NULL THEN
    RAISE EXCEPTION 'Bu kişi bu büronun üyesi değil.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- An owner with another owner beside them leaves; only the last one closes
  -- the firm. Decided under a lock on the firm's owners, so two owners closing
  -- at the same moment cannot each see the other and both walk out of a firm
  -- that then has nobody: the second waits, sees it is now the last, and closes.
  IF v_role = 'owner' THEN
    PERFORM 1 FROM public.memberships m WHERE m.org_id = v_org AND m.role = 'owner' FOR UPDATE;
  END IF;
  v_leaves := v_role <> 'owner' OR EXISTS (
    SELECT 1 FROM public.memberships m
     WHERE m.org_id = v_org AND m.role = 'owner' AND m.user_id <> p_user_id
  );

  -- The record of the closing is written before the closing, because the actor
  -- is about to stop being anybody.
  INSERT INTO public.audit_log (org_id, actor_user_id, action, subject_type, subject_id, metadata)
  VALUES (v_org, p_user_id,
          (CASE WHEN v_leaves THEN 'membership.left' ELSE 'account.closed' END)::public.audit_action,
          'organizations', v_org,
          jsonb_build_object('role', v_role::text));

  ------------------------------------------------------------------------------
  -- Somebody who is not the last owner simply leaves.
  ------------------------------------------------------------------------------
  IF v_leaves THEN
    DELETE FROM public.memberships m WHERE m.org_id = v_org AND m.user_id = p_user_id;

    -- Their identity goes only if this was their last firm; a lawyer who works
    -- with two firms and leaves one is not asking to disappear.
    IF NOT EXISTS (SELECT 1 FROM public.memberships m WHERE m.user_id = p_user_id) THEN
      PERFORM app.erase_user(p_user_id);
    END IF;

    RETURN QUERY SELECT 'left'::text, 0;
    RETURN;
  END IF;

  ------------------------------------------------------------------------------
  -- The last owner closes the firm.
  ------------------------------------------------------------------------------

  -- Clients first: erased in place, so the ETK delivery records still reference
  -- a row while the person in it is gone.
  FOR v_recipient IN
    SELECT r.id FROM public.recipients r
     WHERE r.org_id = v_org AND r.email NOT LIKE '%@erased.invalid'
  LOOP
    IF app.erase_recipient(v_recipient.id) THEN
      v_erased := v_erased + 1;
    END IF;
  END LOOP;

  -- The mailbox key. Revoking is what drops it: app.forget_revoked_mailbox_key
  -- empties the column on the way through.
  UPDATE public.email_accounts
     SET revoked_at = now(),
         revoked_by_user_id = p_user_id,
         last_error = 'Büro kapatıldı.'
   WHERE org_id = v_org AND revoked_at IS NULL;

  -- The firm's own work. A draft that was never approved is nobody's evidence,
  -- so the row goes; one that was sent keeps its row for the delivery record
  -- and loses its text, exactly as the retention archive does.
  DELETE FROM public.drafts d
   WHERE d.org_id = v_org
     AND d.status::text NOT IN ('approved', 'queued', 'sent');

  UPDATE public.drafts d
     SET body_tr = NULL, body_en = NULL, body_de = NULL, lifecycle = 'archived'
   WHERE d.org_id = v_org AND d.body_tr IS NOT NULL;

  -- Everything else the firm set up. None of it is evidence of anything, so it
  -- is removed rather than marked removed: the firm asked us to stop holding it.
  DELETE FROM public.calendar_feeds      WHERE org_id = v_org;
  DELETE FROM public.watched_laws        WHERE org_id = v_org;
  DELETE FROM public.relevance_rules     WHERE org_id = v_org;
  DELETE FROM public.org_sources         WHERE org_id = v_org;
  DELETE FROM public.notification_preferences WHERE org_id = v_org;
  DELETE FROM public.org_delivery_settings    WHERE org_id = v_org;
  DELETE FROM public.invitations         WHERE org_id = v_org;
  DELETE FROM public.deadline_reminders  WHERE org_id = v_org;
  DELETE FROM public.suppression_list    WHERE org_id = v_org;

  -- No live subscription, and none that could become live.
  UPDATE public.subscriptions
     SET status = 'cancelled', updated_at = now()
   WHERE org_id = v_org;

  -- Every identity that has no other firm to belong to.
  PERFORM app.erase_user(m.user_id)
     FROM public.memberships m
    WHERE m.org_id = v_org
      AND NOT EXISTS (
        SELECT 1 FROM public.memberships other
         WHERE other.user_id = m.user_id AND other.org_id <> v_org
      );

  UPDATE public.organizations
     SET closed_at = now(),
         closed_by_user_id = p_user_id,
         dpa_accepted_at = NULL,
         dpa_accepted_by_user_id = NULL,
         updated_at = now()
   WHERE id = v_org;

  RETURN QUERY SELECT 'closed'::text, v_erased;
END;
$function$;

--------------------------------------------------------------------------------
-- 4b. Every query that has to stop seeing the removed rows
--------------------------------------------------------------------------------
-- This is the half of soft delete that is easy to skip and expensive to skip.
-- Adding a column changes nothing on its own; what changes behaviour is every
-- reader learning to ignore the marked rows, and a reader that does not is not
-- a cosmetic bug - a cancelled calendar subscription that still answers is a
-- link the firm believes it revoked.
--
-- Four functions read these two tables. All six are re-emitted here, with
-- nothing changed but the predicate, so the list is in one place and the next
-- person can check it against the catalogue above.

-- A cancelled subscription address stops being a subscription address.
CREATE OR REPLACE FUNCTION app.calendar_feed_known(p_token_hash text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.calendar_feeds
     WHERE token_hash = p_token_hash AND deleted_at IS NULL
  );
$$;

CREATE OR REPLACE FUNCTION app.calendar_feed_items(p_token_hash text, p_from date, p_to date)
RETURNS TABLE (
  document_id     uuid,
  kind            text,
  due_on          date,
  basis           text,
  quote           text,
  -- `document_title`, not `title`: the column names are part of the return type
  -- for a RETURNS TABLE, so renaming one is "cannot change return type of
  -- existing function". Measured against the live database on 2026-09-25.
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
     AND f.deleted_at IS NULL
     AND dd.due_on BETWEEN p_from AND p_to
   ORDER BY dd.due_on, doc.title;
$$;

REVOKE ALL ON FUNCTION app.calendar_feed_items(text, date, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.calendar_feed_items(text, date, date) TO mr_app;

-- A law taken off the list stops protecting a draft from demotion, and stops
-- taking up one of the two hundred places.
CREATE OR REPLACE FUNCTION app.demoting_rule(p_org uuid, p_document uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  WITH doc AS (
    SELECT d.source_id, coalesce(t.topics, '{}'::text[]) AS topics, coalesce(t.urgency, 'normal') AS urgency
      FROM public.documents d
      LEFT JOIN public.document_tags t ON t.document_id = d.id
     WHERE d.id = p_document
  ),
  demoted_topics AS (
    SELECT r.id, r.topic FROM public.relevance_rules r
     WHERE r.org_id = p_org AND r.state = 'active' AND r.kind = 'topic'
  )
  SELECT coalesce(
    (SELECT r.id FROM public.relevance_rules r, doc
      WHERE r.org_id = p_org AND r.state = 'active' AND r.kind = 'source'
        AND r.source_id = doc.source_id
      LIMIT 1),
    (SELECT (SELECT dt.id FROM demoted_topics dt WHERE dt.topic = doc.topics[1] LIMIT 1)
       FROM doc
      WHERE cardinality(doc.topics) > 0
        AND doc.topics <@ ARRAY(SELECT dt.topic FROM demoted_topics dt))
  )
  FROM doc
  WHERE doc.urgency <> 'critical'
    AND NOT EXISTS (
      SELECT 1
        FROM public.document_law_refs lr
        JOIN public.watched_laws w
          ON w.law_number = lr.law_number AND w.org_id = p_org AND w.deleted_at IS NULL
       WHERE lr.document_id = p_document
    );
$$;

REVOKE ALL ON FUNCTION app.demoting_rule(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.demoting_rule(uuid, uuid) TO mr_app;

CREATE OR REPLACE FUNCTION app.enforce_watch_limit() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  -- A guardrail, not a package feature. A practice follows a handful; the
  -- number exists so that "follow everything" cannot quietly turn the mark on
  -- the inbox into decoration.
  v_ceiling constant integer := 200;
  v_used    integer;
BEGIN
  -- Only the live ones. Otherwise a firm that followed and unfollowed its way
  -- through two hundred laws could never follow another, and the row it would
  -- have to delete to make room is one it cannot see.
  SELECT count(*) INTO v_used
    FROM public.watched_laws w
   WHERE w.org_id = NEW.org_id AND w.deleted_at IS NULL;

  IF v_used >= v_ceiling THEN
    RAISE EXCEPTION
      'Takip listesinde en fazla % kanun tutulabilir. Takip etmediğiniz bir kanunu çıkararak yer açabilirsiniz.',
      v_ceiling
      USING ERRCODE = 'restrict_violation';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION app.enforce_watch_limit() FROM PUBLIC;

-- The trigger fires on INSERT only, and following a law again is now an UPDATE
-- that clears `deleted_at` - so the ceiling would have had a way around it.
DROP TRIGGER IF EXISTS watched_laws_enforce_limit ON watched_laws;
CREATE TRIGGER watched_laws_enforce_limit
  BEFORE INSERT OR UPDATE OF deleted_at ON watched_laws
  FOR EACH ROW WHEN (NEW.deleted_at IS NULL)
  EXECUTE FUNCTION app.enforce_watch_limit();

--------------------------------------------------------------------------------
-- 5. The handshake table, and the type that only it still needed
--------------------------------------------------------------------------------
-- Dropped here rather than with the rest of the OAuth removal in
-- 20260925102000, because `app.close_account` named this table until four lines
-- ago. Every migration in this set leaves a database that works.

DROP TABLE IF EXISTS oauth_states;
DROP TYPE IF EXISTS public.email_provider;

-- And the retention policy that swept it. A dataset row for a table that no
-- longer exists makes the sweep log a gap on every run - which is how a report
-- nobody reads gets made.
DELETE FROM retention_policies WHERE dataset = 'oauth_states';
