-- A law has a name, and a watch list has an end.
--
-- Two findings from the watch-list review (2026-09-19), neither of them a
-- failure of the promise - both of them the difference between a feature that
-- works and one that is pleasant to use.
--
-- The name. `LAW_CATALOG` holds 64 laws; the documents in the database cite 39
-- distinct ones already and 20 of those are not in it, so the screen says "3622
-- sayılı Kanun" and the firm has to look it up. Writing the missing names by
-- hand is how a wrong name gets shipped, and a wrong name is worse than a bare
-- number. The citation itself carries the right one - "4721 sayılı Türk Medeni
-- Kanunu'nun 1007. maddesi" - so the reader takes it from there (extractor l3)
-- and it lands here, beside the reference it came from. The displayed name is
-- then the one most documents used, which is self-correcting: a typo in one
-- Gazette issue loses to the twenty issues that spell it properly.
--
-- The end. Nothing stopped a firm from following every law there is. The cost
-- is not the queries - they are indexed - it is that a mark on everything is a
-- mark on nothing. Two hundred is far past what a practice follows and far
-- short of what would make the flag meaningless. It is a guardrail, not a plan
-- limit: there is no package that sells more of them, so it is not an
-- entitlement and does not belong in plan_entitlements.

ALTER TABLE document_law_refs ADD COLUMN IF NOT EXISTS name_tr text;

COMMENT ON COLUMN document_law_refs.name_tr IS
  'Kanunun adı, atfın kendi cümlesinden okunduğu hâliyle. Numara verilip ad verilmeyen atıflarda boştur. Ekranda gösterilen ad, en çok belgede geçen yazımdır.';

--------------------------------------------------------------------------------
-- The end of the list
--------------------------------------------------------------------------------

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
  SELECT count(*) INTO v_used FROM public.watched_laws w WHERE w.org_id = NEW.org_id;

  IF v_used >= v_ceiling THEN
    RAISE EXCEPTION
      'Takip listesinde en fazla % kanun tutulabilir. Takip etmediğiniz bir kanunu çıkararak yer açabilirsiniz.',
      v_ceiling
      USING ERRCODE = 'restrict_violation';
  END IF;

  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION app.enforce_watch_limit() IS
  'Takip listesi üst sınırı (200). Pakete bağlı bir sınır değildir; her şeyi takip etmek, hiçbir şeyi takip etmemekle aynı kapıya çıktığı için vardır.';

REVOKE ALL ON FUNCTION app.enforce_watch_limit() FROM PUBLIC;

CREATE TRIGGER watched_laws_enforce_limit
  BEFORE INSERT ON watched_laws
  FOR EACH ROW EXECUTE FUNCTION app.enforce_watch_limit();
