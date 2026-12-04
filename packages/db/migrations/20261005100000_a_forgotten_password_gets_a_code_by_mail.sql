-- A forgotten password gets a code by mail.
--
-- Until now the only way back in was the recovery code shown once at
-- registration (20260925101000): we held no address to write to, so there was
-- nothing to send a reset to. There is one now, and it was always the member's
-- own: `notification_preferences.notify_email`, which the member types in
-- themselves and which is optional. A member who gave it can ask for a one-time
-- code there; a member who did not still has the recovery code, which stays.
--
-- Who does what:
--
--   API     app.request_password_reset(username)  - records the request and
--           enqueues {job, user_id}. No code exists yet.
--   worker  generates the code, stores only its scrypt hash through
--           app.issue_password_reset_code, and mails it from our own SMTP_URL.
--   API     app.password_reset_code_for / _failed / spend - verify, then reset.
--
-- So the plain code never touches the database or the queue: it lives in the
-- worker's memory and in the member's mailbox. The queue carries an id only
-- (red line #9); the address is read by the worker at send time.
--
-- The limits, and why each is where it is:
--
--   * one request a minute and five a day per account: the address belongs to
--     somebody, and an unauthenticated endpoint that mails it on demand is a way
--     to flood their inbox. The API adds a per-IP limit on top.
--   * a code lives fifteen minutes and survives five wrong guesses. Eight digits
--     against five guesses, at most five codes a day: a stranger's odds are one
--     in four million a day per account.
--   * a wrong guess never locks the account's sign-in and never touches the
--     recovery code - the lesson of 20260926130000, where a stranger's wrong
--     guess could destroy somebody's way back in. Here the worst a stranger can
--     do is spend one emailed code, and the member asks for another.

CREATE TABLE password_reset_codes (
  user_id           uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,

  -- The last accepted request, and the 24-hour window the daily cap counts in.
  requested_at      timestamptz NOT NULL,
  window_started_at timestamptz NOT NULL,
  window_requests   smallint NOT NULL DEFAULT 1 CHECK (window_requests BETWEEN 0 AND 100),

  -- The code, once the worker has issued it. scrypt, like the recovery code: an
  -- eight-digit secret behind a fast hash would fall to anyone who read the row.
  code_hash         text CHECK (code_hash IS NULL OR code_hash LIKE 'scrypt$%'),
  issued_at         timestamptz,
  expires_at        timestamptz,
  failed_attempts   smallint NOT NULL DEFAULT 0 CHECK (failed_attempts BETWEEN 0 AND 5),

  CONSTRAINT password_reset_code_complete
    CHECK ((code_hash IS NULL) = (expires_at IS NULL) AND (code_hash IS NULL) = (issued_at IS NULL))
);

COMMENT ON TABLE password_reset_codes IS
  'E-postayla gönderilen tek kullanımlık şifre sıfırlama kodları. Kodun kendisi değil scrypt özeti tutulur; adres burada değil, notification_preferences.notify_email''dedir.';

ALTER TABLE password_reset_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE password_reset_codes FORCE ROW LEVEL SECURITY;
REVOKE ALL ON password_reset_codes FROM PUBLIC;
-- No policy and no grant to mr_app, as with auth_sessions: a code hash is a
-- credential, and the only doors are the SECURITY DEFINER functions below.

--------------------------------------------------------------------------------
-- 1. Asking for a code (API, owner connection, before anybody is signed in)
--------------------------------------------------------------------------------
-- Returns whether a job was enqueued, for the API's own log. The HTTP answer
-- never depends on it: "unknown name", "no address", "too soon" and "sent" must
-- look the same from outside, or this becomes a way to learn who is a customer.
CREATE OR REPLACE FUNCTION app.request_password_reset(p_username text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid;
BEGIN
  SELECT u.id INTO v_user
    FROM public.users u
    JOIN public.notification_preferences p ON p.user_id = u.id
   WHERE u.username = app.normalise_username(p_username)
     AND p.notify_email IS NOT NULL;

  IF v_user IS NULL THEN
    RETURN false;
  END IF;

  INSERT INTO public.password_reset_codes AS r (user_id, requested_at, window_started_at, window_requests)
  VALUES (v_user, now(), now(), 1)
  ON CONFLICT (user_id) DO UPDATE
     SET requested_at = now(),
         window_started_at =
           CASE WHEN r.window_started_at <= now() - interval '1 day' THEN now() ELSE r.window_started_at END,
         window_requests =
           CASE WHEN r.window_started_at <= now() - interval '1 day' THEN 1 ELSE r.window_requests + 1 END
   WHERE r.requested_at <= now() - interval '1 minute'
     AND (r.window_started_at <= now() - interval '1 day' OR r.window_requests < 5);

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  PERFORM app.enqueue('notify', jsonb_build_object('job', 'password-reset-code', 'user_id', v_user));
  RETURN true;
END;
$$;

COMMENT ON FUNCTION app.request_password_reset(text) IS
  'Şifre sıfırlama kodu isteğini kaydeder ve işçiye yalnızca kullanıcı kimliğini kuyruğa yazar. Bildirim adresi yoksa ya da sınır dolduysa hiçbir şey yapmaz; çağıran cevabı buna göre değiştirmemelidir.';

REVOKE ALL ON FUNCTION app.request_password_reset(text) FROM PUBLIC;

--------------------------------------------------------------------------------
-- 2. Issuing it (worker, owner connection)
--------------------------------------------------------------------------------
-- Stores the hash and returns the address to mail it to - or NULL, in which case
-- nothing is sent: the request is older than a code's lifetime (a queue that sat
-- for an hour must not mail a code nobody is waiting for), or the member removed
-- their address in the meantime.
CREATE OR REPLACE FUNCTION app.issue_password_reset_code(p_user_id uuid, p_code_hash text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_address text;
BEGIN
  IF p_code_hash IS NULL OR p_code_hash NOT LIKE 'scrypt$%' THEN
    RAISE EXCEPTION 'issue_password_reset_code needs a scrypt hash, not a code'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  SELECT p.notify_email INTO v_address
    FROM public.notification_preferences p
   WHERE p.user_id = p_user_id;

  IF v_address IS NULL THEN
    UPDATE public.password_reset_codes r
       SET code_hash = NULL, issued_at = NULL, expires_at = NULL, failed_attempts = 0
     WHERE r.user_id = p_user_id;
    RETURN NULL;
  END IF;

  -- A newer code replaces an older one: the member asked again because the
  -- first did not arrive, and the latest mail is the one they will read.
  UPDATE public.password_reset_codes r
     SET code_hash = p_code_hash,
         issued_at = now(),
         expires_at = now() + interval '15 minutes',
         failed_attempts = 0
   WHERE r.user_id = p_user_id
     AND r.requested_at > now() - interval '15 minutes';

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  INSERT INTO public.audit_log (org_id, actor_user_id, action, subject_type, subject_id, metadata)
  SELECT m.org_id, p_user_id, 'auth.password_reset_code_sent', 'users', p_user_id, '{}'::jsonb
    FROM public.memberships m WHERE m.user_id = p_user_id;

  RETURN v_address;
END;
$$;

COMMENT ON FUNCTION app.issue_password_reset_code(uuid, text) IS
  'İşçi üretilen kodun scrypt özetini yazar ve gönderilecek adresi döndürür. İstek 15 dakikadan eskiyse ya da adres silinmişse NULL döner ve hiçbir şey gönderilmez.';

REVOKE ALL ON FUNCTION app.issue_password_reset_code(uuid, text) FROM PUBLIC;

--------------------------------------------------------------------------------
-- 3. Using it (API, owner connection)
--------------------------------------------------------------------------------
-- Read without side effects - same shape as app.recovery_code_for, for the same
-- reason: verification is scrypt and happens in the application.
CREATE OR REPLACE FUNCTION app.password_reset_code_for(p_username text)
RETURNS TABLE (user_id uuid, code_hash text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT r.user_id, r.code_hash
    FROM public.password_reset_codes r
    JOIN public.users u ON u.id = r.user_id
   WHERE u.username = app.normalise_username(p_username)
     AND r.code_hash IS NOT NULL
     AND r.expires_at > now()
     AND r.failed_attempts < 5;
$$;

COMMENT ON FUNCTION app.password_reset_code_for(text) IS
  'Geçerli sıfırlama kodunun özetini döndürür ve HİÇBİR ŞEY değiştirmez. Süresi dolmuş ya da beş kez yanlış denenmiş kod dönmez.';

REVOKE ALL ON FUNCTION app.password_reset_code_for(text) FROM PUBLIC;

-- A wrong guess against the code that was read. The fifth one ends the code;
-- none of them touches sign_in_failures, locked_until or the recovery code.
CREATE OR REPLACE FUNCTION app.password_reset_code_failed(p_user_id uuid, p_expected_hash text)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  UPDATE public.password_reset_codes r
     SET failed_attempts = least(r.failed_attempts + 1, 5),
         code_hash  = CASE WHEN r.failed_attempts + 1 >= 5 THEN NULL ELSE r.code_hash END,
         issued_at  = CASE WHEN r.failed_attempts + 1 >= 5 THEN NULL ELSE r.issued_at END,
         expires_at = CASE WHEN r.failed_attempts + 1 >= 5 THEN NULL ELSE r.expires_at END
   WHERE r.user_id = p_user_id
     AND r.code_hash = p_expected_hash;
$$;

REVOKE ALL ON FUNCTION app.password_reset_code_failed(uuid, text) FROM PUBLIC;

-- Spend a verified code, once: compare-and-set on the hash that was verified,
-- and still inside its lifetime - a code that expired during the ~100 ms of
-- scrypt is expired. The row stays, without the code, so the daily cap holds.
CREATE OR REPLACE FUNCTION app.spend_password_reset_code(p_user_id uuid, p_expected_hash text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_spent integer;
BEGIN
  UPDATE public.password_reset_codes r
     SET code_hash = NULL, issued_at = NULL, expires_at = NULL, failed_attempts = 0
   WHERE r.user_id = p_user_id
     AND r.code_hash = p_expected_hash
     AND r.expires_at > now()
     AND r.failed_attempts < 5;

  GET DIAGNOSTICS v_spent = ROW_COUNT;
  RETURN v_spent > 0;
END;
$$;

COMMENT ON FUNCTION app.spend_password_reset_code(uuid, text) IS
  'Doğrulanmış sıfırlama kodunu harcar; özet hâlâ aynı ve süresi dolmamışsa true döner. Aynı kodu iki istek birlikte kullanırsa yalnızca biri kazanır.';

REVOKE ALL ON FUNCTION app.spend_password_reset_code(uuid, text) FROM PUBLIC;
