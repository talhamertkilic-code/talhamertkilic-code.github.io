-- A place on the list is for someone the firm may still write to.
--
-- The package sells "50 müvekkile kadar liste". A client who used the opt-out
-- link can never be written to again - that is the promise on the site, and the
-- database keeps it in four places - and yet they went on holding one of the
-- fifty. A firm whose list had aged a year would find itself paying for people
-- it is forbidden to contact, and would meet the ceiling at the worst possible
-- moment: while adding a new client.
--
-- The row stays exactly where it is. It is the evidence that a person asked to
-- be left alone, and it is what refuses them to the next import. What changes
-- is only the counting: erased clients already did not occupy a place, and an
-- opted-out one is in the same position - no longer a client of this firm.

CREATE OR REPLACE FUNCTION app.recipients_in_use(p_org_id uuid)
RETURNS integer
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  -- Erased and opted-out clients do not occupy a place. Their rows stay as the
  -- evidence of a consent that was given and, for the opt-out, withdrawn; but
  -- the firm may not write to either, so neither is on the list it pays for.
  SELECT count(*)::integer
    FROM public.recipients r
   WHERE r.org_id = p_org_id
     AND r.deleted_at IS NULL
     AND r.opted_out_at IS NULL;
$$;

COMMENT ON FUNCTION app.recipients_in_use(uuid) IS
  'Paketin saydığı müvekkil sayısı: silinmiş ve abonelikten çıkmış kayıtlar yer tutmaz. Satırları delil olarak durur, ama büro onlara yazamaz.';
