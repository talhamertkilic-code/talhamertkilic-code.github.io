-- A wrong guess must not destroy the only way back in.
--
-- `app.claim_recovery_code` (20260925101000) read the stored hash and cleared it
-- in the same statement, before anybody had checked whether the code the caller
-- sent was right. The comment on it called that deliberate - "tek kullanımlıktır,
-- sıfırlama başarısız olsa bile" - and the reasoning was wrong in a way that
-- took an end-to-end run to see.
--
-- Measured 2026-09-26 against the running API, in this order:
--
--   POST /sifre/kurtar  wrong code   -> 403   (correct)
--   POST /sifre/kurtar  RIGHT code   -> 403   (should have been 200)
--
-- The wrong guess had spent the real code. So anyone who knows a login name -
-- a colleague, a former employee, a stranger who saw it once - could take one
-- wrong guess and permanently remove that account's recovery path. For a firm
-- owner that is the whole way back: we hold no address to send a reset link to
-- (red line #6) and the help page says so plainly - "kodunuz yoksa hesabı
-- açmamızın bir yolu yoktur". An unauthenticated request could make that true.
--
-- Single use is still the rule; it is now enforced where it belongs. The read
-- has no side effect, and the spend is conditional on the hash still being the
-- one the caller verified - so two simultaneous correct uses still produce one
-- winner, which is what the old ordering was reaching for.
--
-- What a wrong guess costs is now only the caller's own rate limit (five an hour
-- per address, RATE_LIMITS.recovery). It deliberately does **not** touch the
-- account's `sign_in_failures` or `locked_until`: letting a stranger's failed
-- recovery attempt lock the owner out of signing in would be the same bug in a
-- smaller coat. The code carries 25 Crockford characters of randomness, so
-- guessing it is not the threat that needed defending against.

DROP FUNCTION IF EXISTS app.claim_recovery_code(text);

-- Read, without spending. `FOR UPDATE` is gone with the write: this is now a
-- plain lookup, and holding a row lock across a ~100 ms scrypt verification in
-- the application would be a lock held for no reason.
CREATE OR REPLACE FUNCTION app.recovery_code_for(p_username text)
RETURNS TABLE (user_id uuid, recovery_code_hash text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT u.id, u.recovery_code_hash
    FROM public.users u
   WHERE u.username = app.normalise_username(p_username)
     AND u.recovery_code_hash IS NOT NULL;
$$;

COMMENT ON FUNCTION app.recovery_code_for(text) IS
  'Kurtarma kodunun özetini döndürür ve HİÇBİR ŞEY değiştirmez. Kodu harcamak app.spend_recovery_code''un işidir; yanlış bir deneme kodu yok etmemelidir.';

REVOKE ALL ON FUNCTION app.recovery_code_for(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.recovery_code_for(text) TO mr_app;

-- Spend it, once, and only if it is still the code that was just verified.
--
-- The `recovery_code_hash = p_expected_hash` condition is what makes single use
-- true under concurrency: two requests that both verified the same code race
-- here, the first UPDATE wins and the second matches no row. Compare-and-set,
-- not a lock, because the expensive part (scrypt) happens outside the database.
CREATE OR REPLACE FUNCTION app.spend_recovery_code(
  p_user_id       uuid,
  p_expected_hash text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_spent integer;
BEGIN
  UPDATE public.users u
     SET recovery_code_hash = NULL, updated_at = now()
   WHERE u.id = p_user_id
     AND u.recovery_code_hash = p_expected_hash;

  GET DIAGNOSTICS v_spent = ROW_COUNT;
  RETURN v_spent > 0;
END;
$$;

COMMENT ON FUNCTION app.spend_recovery_code(uuid, text) IS
  'Doğrulanmış kurtarma kodunu harcar; özet hâlâ aynıysa siler ve true döner. Aynı kodu iki istek birlikte kullanırsa yalnızca biri kazanır.';

REVOKE ALL ON FUNCTION app.spend_recovery_code(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.spend_recovery_code(uuid, text) TO mr_app;
