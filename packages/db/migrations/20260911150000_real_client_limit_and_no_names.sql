-- Two changes a firm can actually feel: the client ceiling becomes real, and we
-- stop keeping a name we never needed.
--
-- 1. Büro was sold with "müvekkil listesi" and no ceiling. A limit that exists
--    on a pricing page and nowhere else is not a limit, so `recipients.max` is
--    set to fifty for Büro and enforced the way the seat limit is - in the
--    database, on the way in, not in whichever screen happens to add a row.
--
-- 2. `recipients.full_name` goes. CLAUDE.md's red line #6 says we collect
--    e-posta, ad and segment and nothing else; this narrows that further to the
--    address and the segment. The name was never used to decide anything - only
--    to write "Sayın X" at the top of a digest - and the least personal data
--    that still does the job is none. A firm that wants a greeting can write one
--    into the summary itself, where it belongs.

--------------------------------------------------------------------------------
-- 1. Fifty clients on Büro, enforced
--------------------------------------------------------------------------------

UPDATE plan_entitlements
   SET value = jsonb_build_object('kind', 'numeric', 'value', 50)
 WHERE key = 'recipients.max'
   AND plan_id = (SELECT id FROM plans WHERE key = 'buro');

-- Partner stays unlimited (null) and Solo stays at zero; only Büro changes.

CREATE OR REPLACE FUNCTION app.recipients_in_use(p_org_id uuid)
RETURNS integer
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  -- Erased clients do not occupy a place. Their row stays as the evidence of a
  -- consent that was acted on, but they are no longer a client of this firm.
  SELECT count(*)::integer
    FROM public.recipients r
   WHERE r.org_id = p_org_id
     AND r.deleted_at IS NULL;
$$;

CREATE OR REPLACE FUNCTION app.enforce_recipient_limit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_limit integer;
  v_used  integer;
BEGIN
  SELECT app.org_entitlement_limit(NEW.org_id, 'recipients.max') INTO v_limit;

  -- Null is Partner, or a plan with no ceiling. Nothing to enforce.
  IF v_limit IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT app.recipients_in_use(NEW.org_id) INTO v_used;

  -- The row being inserted is not counted yet, so `>=` is the boundary: already
  -- at the limit means this one does not fit.
  IF v_used >= v_limit THEN
    RAISE EXCEPTION
      'Paketinizin müvekkil sınırına ulaşıldı (% müvekkil). Bir müvekkili çıkararak yer açabilir veya paketi yükseltebilirsiniz.',
      v_limit
      USING ERRCODE = 'restrict_violation';
  END IF;

  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION app.enforce_recipient_limit() IS
  'Paketin müvekkil tavanı. Ekranın değil veritabanının işi: iki sekmede aynı anda eklenen iki müvekkil, uygulamada sayılan bir sınırı birlikte aşar.';

DROP TRIGGER IF EXISTS recipients_enforce_limit ON recipients;
CREATE TRIGGER recipients_enforce_limit
  BEFORE INSERT ON recipients
  FOR EACH ROW
  EXECUTE FUNCTION app.enforce_recipient_limit();

--------------------------------------------------------------------------------
-- 2. The name goes
--------------------------------------------------------------------------------
-- app.erase_recipient set this column to null as part of an erasure request; it
-- is replaced below without that line, because there is no longer a name to
-- clear.

ALTER TABLE recipients DROP COLUMN full_name;

-- Dropped rather than replaced: the existing one returns boolean and
-- CREATE OR REPLACE cannot change a return type. The boolean is worth keeping -
-- a caller answering a data-subject request needs to know whether it found
-- anybody - so the signature is recreated as it was.
DROP FUNCTION IF EXISTS app.erase_recipient(uuid);

CREATE FUNCTION app.erase_recipient(p_recipient_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_token text;
  v_erased integer;
BEGIN
  v_token := encode(gen_random_bytes(9), 'hex');

  UPDATE public.recipients
     SET email = 'silindi-' || v_token || '@erased.invalid',
         -- The narrowing that made this person a target is personal data too.
         topic_interests = '{}',
         -- Kept: consent_source and consent_at are facts about the consent, not
         -- about the person, and ETK requires the firm to be able to evidence them.
         consent_evidence = NULL,
         -- A fresh token, so an unsubscribe link printed in an old email cannot
         -- be used to find this record again.
         unsubscribe_token = 'erased-' || v_token,
         deleted_at = COALESCE(deleted_at, now()),
         updated_at = now()
   WHERE id = p_recipient_id
     AND email NOT LIKE 'silindi-%@erased.invalid';

  GET DIAGNOSTICS v_erased = ROW_COUNT;
  RETURN v_erased > 0;
END;
$$;

REVOKE ALL ON FUNCTION app.erase_recipient(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.erase_recipient(uuid) TO mr_app;
