-- `app.erase_recipient` was rewritten in the previous migration and reached for
-- `gen_random_bytes`, which lives in pgcrypto. The function pins
-- `search_path = ''`, deliberately, so an unqualified extension function cannot
-- be found - and an erasure request failing is the worst possible thing to
-- discover at the moment somebody exercises their right to be forgotten.
--
-- `gen_random_uuid()` is core Postgres and does the same job here: the token
-- only has to be unguessable, so that an unsubscribe link printed in an email
-- already sent cannot be used to find the record again. It needs no extension
-- and no search path.

CREATE OR REPLACE FUNCTION app.erase_recipient(p_recipient_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_token  text;
  v_erased integer;
BEGIN
  v_token := replace(gen_random_uuid()::text, '-', '');

  UPDATE public.recipients
     SET email = 'silindi-' || v_token || '@erased.invalid',
         -- The narrowing that made this person a target is personal data too.
         topic_interests = '{}',
         -- Kept: consent_source and consent_at are facts about the consent, not
         -- about the person, and ETK requires the firm to be able to evidence them.
         consent_evidence = NULL,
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
