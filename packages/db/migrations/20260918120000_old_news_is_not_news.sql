-- Old news is not news.
--
-- The product runs on what changed, and the panel was filling up with what had
-- changed a month ago. A firm signing up was handed thirty days of regulation
-- on its first morning, most of which was already spent; every firm's inbox
-- kept items nobody would ever open again; and we stored all of it. It is the
-- same waste seen from three sides - the lawyer's attention, the screen, the
-- disk.
--
-- The fix is one question asked in one place: is this document still worth
-- somebody's time? And the answer is *not* "was it published recently", which
-- is the trap. A tebliğ published three weeks ago whose compliance date is
-- 01.01.2027 is not old news: the thing it announces has not happened yet, and
-- it is the single most valuable row in the panel. Dropping it for being three
-- weeks old would throw away exactly what the compliance calendar is sold for.
--
-- So a document is current when its effect is still ahead of us, or when it is
-- recent enough to still be news - and stale when it has been superseded, when
-- it has stopped applying, or when it is simply old and carries no date that
-- has yet to arrive.

CREATE OR REPLACE FUNCTION app.document_is_current(p_document_id uuid, p_days integer)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    -- Replaced by a newer regulation: worthless to everybody, immediately.
    d.superseded_by_document_id IS NULL
    AND d.lifecycle::text <> 'archived'
    -- Stopped applying.
    AND (d.effective_until IS NULL OR d.effective_until >= current_date)
    AND (
      -- Recent enough to be news.
      coalesce(d.published_at, d.observed_at) >= now() - make_interval(days => p_days)
      -- Or carrying a date that has not arrived: a transition period running
      -- into next year is the opposite of old, whenever it was announced.
      OR EXISTS (
        SELECT 1 FROM public.document_deadlines dd
         WHERE dd.document_id = d.id AND dd.due_on >= current_date
      )
    )
  FROM public.documents d
  WHERE d.id = p_document_id;
$$;

COMMENT ON FUNCTION app.document_is_current(uuid, integer) IS
  'Bu belge hâlâ birinin vaktine değer mi? Yürürlükten kalkmış, yerine yenisi gelmiş ya da eskimiş ve ileri tarihli hiçbir yükümlülük taşımayan belge için false. Yayın tarihi eski ama uyum tarihi ilerideyse true: duyurduğu şey henüz olmamıştır.';

REVOKE ALL ON FUNCTION app.document_is_current(uuid, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.document_is_current(uuid, integer) TO mr_app;

--------------------------------------------------------------------------------
-- Clearing what is already stale out of the inboxes
--------------------------------------------------------------------------------
-- Discarded rather than deleted, and with a reason, because the existing
-- retention policy for discarded drafts (30 days) is what actually frees the
-- space - and because a lawyer who goes looking should find out what happened
-- to it rather than find nothing.
--
-- Only drafts nobody has acted on. An approved or sent draft is evidence and is
-- not anybody's clutter; an edited one is work somebody did.

CREATE OR REPLACE FUNCTION app.discard_stale_drafts(p_days integer, p_limit integer)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_count integer;
BEGIN
  WITH stale AS (
    SELECT d.id
      FROM public.drafts d
     WHERE d.status::text = 'pending_review'
       AND NOT app.document_is_current(d.document_id, p_days)
     LIMIT p_limit
  )
  UPDATE public.drafts d
     SET status = 'discarded',
         discarded_at = now(),
         discard_reason = 'stale',
         updated_at = now()
    FROM stale
   WHERE d.id = stale.id;

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

COMMENT ON FUNCTION app.discard_stale_drafts(integer, integer) IS
  'İncelenmemiş ama artık güncel olmayan taslakları gerekçesiyle kapatır. Silmez: silmeyi saklama politikası (discarded_drafts, 30 gün) yapar.';

REVOKE ALL ON FUNCTION app.discard_stale_drafts(integer, integer) FROM PUBLIC;

--------------------------------------------------------------------------------
-- Sweeping them, nightly
--------------------------------------------------------------------------------

INSERT INTO retention_policies (dataset, retention_days, action, max_rows_per_run, rationale_tr)
VALUES ('stale_drafts', 30, 'delete', 2000,
  'İncelenmemiş ve artık güncel olmayan taslaklar kapatılır: yerine yenisi gelmiş, yürürlükten kalkmış ya da 30 günden eski ve ileri tarihli hiçbir yükümlülük taşımayan belgeler. Kapatılan taslağı 30 gün sonra discarded_drafts siler. Onaylanmış ya da düzenlenmiş taslağa dokunulmaz.')
ON CONFLICT (dataset) DO UPDATE SET
  retention_days = excluded.retention_days,
  action = excluded.action,
  max_rows_per_run = excluded.max_rows_per_run,
  rationale_tr = excluded.rationale_tr;

-- A document nobody can reach any more loses its body sooner. It was ninety
-- days after it stopped applying, which is ninety days of storage for text that
-- was already useless on the first.
UPDATE retention_policies
   SET retention_days = 14,
       rationale_tr = 'Uyum son tarihi (effective_until) geçtikten 14 gün sonra arşiv. Artık kimseyi ilgilendirmiyor; provenans ve künye kalır, gövde gider.'
 WHERE dataset = 'expired_documents';
