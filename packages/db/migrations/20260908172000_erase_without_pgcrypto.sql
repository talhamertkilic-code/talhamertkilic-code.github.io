-- app.erase_recipient depended on pgcrypto, which is not where it assumed.
--
-- `gen_random_bytes` lives in whichever schema pgcrypto was installed into -
-- `extensions` on Supabase, `public` elsewhere - so a function with
-- `SET search_path = ''` cannot name it portably. Writing `extensions.` would
-- fix it here and break it on the plain Postgres this project has to be able to
-- move to (CLAUDE.md, portability).
--
-- `gen_random_uuid()` is core Postgres, lives in pg_catalog, and pg_catalog is
-- searched even when search_path is empty. Two of them give 256 bits of
-- randomness where 128 would have done.
--
-- The failure was invisible until the function ran: it is raised during variable
-- initialisation, so it does not appear at CREATE time.

CREATE OR REPLACE FUNCTION app.erase_recipient(p_recipient_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_token text := replace(gen_random_uuid()::text, '-', '')
                  || replace(gen_random_uuid()::text, '-', '');
BEGIN
  UPDATE public.recipients
     SET email = 'silindi-' || v_token || '@erased.invalid',
         full_name = NULL,
         -- The narrowing that made this person a target is personal data too.
         topic_interests = '{}',
         -- Kept: consent_source and consent_at are facts about the consent, not
         -- about the person, and ETK requires the firm to be able to evidence them.
         consent_evidence = NULL,
         -- A fresh token, so an unsubscribe link printed in an old email cannot
         -- be used to find this record again.
         unsubscribe_token = 'erased-' || v_token,
         deleted_at = COALESCE(deleted_at, now())
   WHERE id = p_recipient_id
     AND email NOT LIKE '%@erased.invalid';

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  -- The suppression entry is keyed on the address, so leaving it behind would
  -- keep a copy of exactly what was just erased.
  DELETE FROM public.suppression_list s
   USING public.recipients r
   WHERE r.id = p_recipient_id AND s.org_id = r.org_id AND s.email <> r.email;

  RETURN true;
END;
$$;
