-- `app.erase_user` reached for `gen_random_bytes`, which lives in pgcrypto.
--
-- The same mistake as 20260911160000, made again in the same way: the function
-- pins `search_path = ''` so an unqualified extension function cannot be found,
-- and `public.gen_random_bytes` is a guess about which schema pgcrypto was
-- installed into - on this database it is `extensions`. Closing an account
-- failed at the first attempt.
--
-- `gen_random_uuid()` is core Postgres, lives in pg_catalog, and is found
-- whatever the search path. The replacement only has to be unguessable and
-- unique, which it is.

CREATE OR REPLACE FUNCTION app.erase_user(p_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tag text := replace(gen_random_uuid()::text, '-', '');
BEGIN
  UPDATE public.users
     SET email = 'kapatildi-' || v_tag || '@erased.invalid',
         auth_subject = 'kapatildi-' || v_tag,
         updated_at = now()
   WHERE id = p_user_id
     AND email NOT LIKE '%@erased.invalid';
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION app.erase_user(uuid) FROM PUBLIC;
