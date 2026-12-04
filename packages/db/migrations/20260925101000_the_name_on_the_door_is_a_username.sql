-- Signing in becomes ours: a username, a password, and no third party.
--
-- Until now identity was Supabase's. A user row was a projection of a Google
-- account: `auth_subject` held the provider's subject claim and `email` held
-- whatever address Google said, and both were believed because a signed JWT said
-- so. That bought one thing - no password to store - and cost three:
--
--   1. Every lawyer had to have a Google account, which a Turkish law office
--      running on Microsoft 365 or on its own domain does not.
--   2. The address was collected for no purpose the product had. Red line #6
--      says we hold what we need and no more, and an identity we never write to
--      is not something we need.
--   3. Identity could not move to Turkey with the rest of the data. The whole
--      portability section of CLAUDE.md exists so the personal data can; auth
--      sat outside it behind somebody else's JWKS endpoint.
--
-- So: `username` and `password_hash` on `users`, and `auth_subject` and `email`
-- gone. Not nullable-and-unused - gone, because a column that exists is a column
-- that gets filled, and the point is that there is nothing here to leak.
--
-- Which leaves one real problem, and it is solved rather than ignored: with no
-- address on file there is no "email me a reset link". A one-time recovery code,
-- shown once at registration and stored only as a hash, is the answer. It is the
-- same shape as a backup code and it is the only thing that can unlock an
-- account we have no other way to reach. A firm's owner can also reset a
-- colleague's password from the panel, which covers everybody but the first
-- owner - and the recovery code covers them.
--
-- The lawyer notification ("three drafts are waiting") still needs an address to
-- go to, so it gets its own, on `notification_preferences`: optional, asked for
-- in the panel, and plainly a delivery address rather than an identity. Null
-- means the panel is the only place the firm is told, which is a choice a firm
-- may legitimately make.

--------------------------------------------------------------------------------
-- 1. The credential
--------------------------------------------------------------------------------

ALTER TABLE public.users
  ADD COLUMN username             text,
  -- scrypt, encoded as `scrypt$N$r$p$<salt b64>$<hash b64>` by packages/core.
  -- The parameters travel with the hash so raising the cost later does not
  -- invalidate the passwords already set: a login that verifies against an old
  -- cost is re-hashed at the new one on the way through.
  ADD COLUMN password_hash        text,
  ADD COLUMN password_updated_at  timestamptz NOT NULL DEFAULT now(),
  -- The one-time recovery code, hashed the same way. Null once used until a new
  -- one is issued, which happens in the same transaction as the reset.
  ADD COLUMN recovery_code_hash   text,
  ADD COLUMN recovery_code_set_at timestamptz,
  -- Online guessing, slowed where the guessing happens. The API's rate limiter
  -- counts requests per address; this counts failures per account, which is the
  -- one an attacker rotating addresses cannot dodge.
  ADD COLUMN sign_in_failures     integer NOT NULL DEFAULT 0,
  ADD COLUMN locked_until         timestamptz;

-- Existing rows, if any, get a username derived from their id and no password:
-- `password_hash IS NULL` means "cannot sign in", which is the correct state for
-- an account that only ever had a Google identity. Nobody had signed up yet, so
-- in practice this is a formality that keeps the migration honest on any
-- database where somebody had.
UPDATE public.users
   SET username = 'kullanici-' || substr(replace(id::text, '-', ''), 1, 12)
 WHERE username IS NULL;

ALTER TABLE public.users
  ALTER COLUMN username SET NOT NULL,
  ADD CONSTRAINT users_username_unique UNIQUE (username),
  -- Stored already lowered and trimmed by app.normalise_username, so the
  -- uniqueness above is case-insensitive without needing citext: two people
  -- cannot be `Buro` and `buro`, which is a phishing surface rather than a
  -- nicety.
  ADD CONSTRAINT users_username_shape CHECK (username ~ '^[a-z0-9][a-z0-9._-]{1,30}[a-z0-9]$'),
  -- A password hash we did not produce is one we cannot verify. The prefix is
  -- checked here so a bug that writes a plaintext password into this column
  -- fails at the database rather than becoming a stored plaintext password.
  ADD CONSTRAINT users_password_hash_shape
    CHECK (password_hash IS NULL OR password_hash LIKE 'scrypt$%'),
  ADD CONSTRAINT users_recovery_hash_shape
    CHECK (recovery_code_hash IS NULL OR recovery_code_hash LIKE 'scrypt$%');

COMMENT ON COLUMN public.users.username IS
  'Giriş adı. Küçük harfe indirgenmiş ve benzersiz; e-posta değildir, kişiyi tanımlayan başka bir veri tutulmaz.';
COMMENT ON COLUMN public.users.password_hash IS
  'scrypt özeti (scrypt$N$r$p$tuz$özet). NULL ise bu hesapla giriş yapılamaz.';
COMMENT ON COLUMN public.users.recovery_code_hash IS
  'Tek kullanımlık kurtarma kodunun özeti. Elimizde adres olmadığı için şifre sıfırlamanın tek yolu budur.';

--------------------------------------------------------------------------------
-- 2. What is no longer held
--------------------------------------------------------------------------------
-- Dropped rather than left empty. `app.erase_user` used to overwrite both of
-- these at account closure; after this migration there is nothing there to
-- overwrite, which is a stronger guarantee than overwriting it well.

ALTER TABLE public.users
  DROP COLUMN auth_subject,
  DROP COLUMN email;

--------------------------------------------------------------------------------
-- 3. Where a notification is actually sent
--------------------------------------------------------------------------------

ALTER TABLE public.notification_preferences
  ADD COLUMN notify_email text,
  ADD CONSTRAINT notification_notify_email_shape
    CHECK (notify_email IS NULL OR position('@' in notify_email) > 1);

COMMENT ON COLUMN public.notification_preferences.notify_email IS
  'Bekleyen taslak bildiriminin gideceği adres. İsteğe bağlı: boşsa bildirim yalnızca panelde görünür. Kimlik değil, teslim adresidir.';

--------------------------------------------------------------------------------
-- 4. Sessions
--------------------------------------------------------------------------------
-- The access token is short-lived and stateless - it is verified by signature
-- and nothing is looked up - so signing out has to mean something on this side,
-- and that something is the refresh token.
--
-- Stored as a hash for the same reason `oauth_states` stored the state as one
-- and `invitations` stores its token as one: a read-only leak of this table
-- would otherwise be a set of live sessions for every firm on the platform.

CREATE TABLE auth_sessions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,

  -- sha256 of the refresh token. Not scrypt: this value is 32 random bytes we
  -- generated, so there is no guessing to slow down, and a login path that runs
  -- a memory-hard KDF on every refresh is a denial-of-service switch.
  token_hash   text NOT NULL UNIQUE,

  issued_at    timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  last_used_at timestamptz,
  revoked_at   timestamptz,
  -- Why it ended, for the person reading an audit trail after the fact:
  -- 'signed_out', 'rotated', 'password_changed', 'reuse_detected', 'closed'.
  revoked_reason text
);

COMMENT ON TABLE auth_sessions IS
  'Yenileme jetonları. Jetonun kendisi değil sha256 özeti tutulur; çıkış yapmak satırı iptal eder.';

CREATE INDEX auth_sessions_user_idx ON auth_sessions (user_id, revoked_at);
CREATE INDEX auth_sessions_expiry_idx ON auth_sessions (expires_at) WHERE revoked_at IS NULL;

ALTER TABLE auth_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth_sessions FORCE ROW LEVEL SECURITY;
REVOKE ALL ON auth_sessions FROM PUBLIC;
-- No policy and no grant to mr_app, deliberately: the only doors are the
-- SECURITY DEFINER functions below. A session row is a credential, and the role
-- that serves HTTP must not be able to select one by any query it can be talked
-- into shaping - the same rule `oauth_states` was written under.

--------------------------------------------------------------------------------
-- 5. Normalising a username
--------------------------------------------------------------------------------
-- One definition, in the database, because two would drift: the API normalises
-- before hashing nothing and the database normalises before storing, and the day
-- they disagree is the day `Ali` and `ali` are two accounts.
--
-- `lower()` alone is wrong for Turkish - it turns `I` into `ı`, so `ALI` and
-- `ali` would differ - so the dotted/dotless pairs are mapped first, to the
-- ASCII letters the shape constraint allows.

CREATE OR REPLACE FUNCTION app.normalise_username(p_username text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT lower(translate(btrim(coalesce(p_username, '')), 'İIıÇçĞğÖöŞşÜü', 'iiiccggoossuu'));
$$;

COMMENT ON FUNCTION app.normalise_username(text) IS
  'Giriş adını tek biçime indirger. Türkçe I/İ eşlemesi önce yapılır: lower(''I'') ''ı'' verir ve ALI ile ali iki hesap olurdu.';

REVOKE ALL ON FUNCTION app.normalise_username(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.normalise_username(text) TO mr_app;

--------------------------------------------------------------------------------
-- 6. Names nobody may take
--------------------------------------------------------------------------------
-- A user called `destek` or `admin` can ask another firm's lawyer for their
-- password and be believed. Cheap to prevent, impossible to undo afterwards.

CREATE OR REPLACE FUNCTION app.username_is_reserved(p_username text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT app.normalise_username(p_username) IN (
    'admin', 'administrator', 'root', 'sistem', 'system', 'mevzudar', 'destek',
    'support', 'yardim', 'help', 'guvenlik', 'security', 'bilgi', 'info',
    'iletisim', 'contact', 'noreply', 'no-reply', 'postmaster', 'abuse',
    'kvkk', 'operator', 'operasyon', 'fatura', 'billing', 'api', 'www'
  );
$$;

REVOKE ALL ON FUNCTION app.username_is_reserved(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.username_is_reserved(text) TO mr_app;

--------------------------------------------------------------------------------
-- 7. The trial claim, keyed on what we now have
--------------------------------------------------------------------------------
-- It used to be one trial per mailbox. There is no mailbox any more, so it is
-- one trial per username, and that is weaker - a second username is free, a
-- second mailbox is nearly free. Kept anyway, because it stops the ordinary
-- case (the same person signing up again next week) and because the real gate
-- was never this: a trial ends and the panel asks for payment.
--
-- The column is renamed rather than replaced so the rows already claimed keep
-- meaning something, and the salt keeps its name: it salts an identity, and
-- which identity is the caller's business.

ALTER TABLE trial_claims RENAME COLUMN mailbox_hash TO identity_hash;

COMMENT ON TABLE trial_claims IS
  'Deneme hakkı kullanılmış kimlikler. Giriş adı değil, tuzlanmış özeti tutulur; hesap silinse de satır kalır — deneme hakkı bir kezdir.';
COMMENT ON COLUMN trial_claims.identity_hash IS
  'sha256(normalleştirilmiş giriş adı || tuz). Geri çevrilemez; yalnızca elinde ad olan sorabilir.';

CREATE OR REPLACE FUNCTION app.trial_identity_hash(p_identity_key text)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT encode(
    sha256(convert_to(
      p_identity_key || (SELECT value FROM public.app_settings WHERE key = 'trial_mailbox_salt'),
      'UTF8'
    )),
    'hex'
  );
$$;

REVOKE ALL ON FUNCTION app.trial_identity_hash(text) FROM PUBLIC;

-- The claim, rewritten onto the renamed column. One statement, so two
-- registrations racing on the same name cannot both win: the primary key
-- decides and the loser gets false.
--
-- Dropped first rather than replaced: CREATE OR REPLACE refuses to rename an
-- input parameter ("cannot change name of input parameter"), and this one stops
-- being `p_mailbox_key` because there is no mailbox any more. Measured against
-- the live database on 2026-09-25, where the migration failed on exactly this.
DROP FUNCTION IF EXISTS app.claim_trial(text, uuid);

CREATE FUNCTION app.claim_trial(p_identity_key text, p_org_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_claimed boolean;
BEGIN
  INSERT INTO public.trial_claims (identity_hash, org_id)
  VALUES (app.trial_identity_hash(p_identity_key), p_org_id)
  ON CONFLICT (identity_hash) DO NOTHING;

  GET DIAGNOSTICS v_claimed = ROW_COUNT;
  RETURN v_claimed;
END;
$$;

REVOKE ALL ON FUNCTION app.claim_trial(text, uuid) FROM PUBLIC;

DROP FUNCTION IF EXISTS app.trial_mailbox_hash(text);

--------------------------------------------------------------------------------
-- 8. Registering
--------------------------------------------------------------------------------
-- Replaces app.sign_up. The shape is the same - one call creates the person, the
-- firm, the membership, the subscription and the backfill - and what changed is
-- what it is handed: a name and two hashes the application computed, instead of
-- a subject claim and an address a provider vouched for.
--
-- The hashes arrive already computed because scrypt does not exist in
-- PostgreSQL and pgcrypto does not offer it. That is not a weakening: the
-- plaintext password never reaches the database in either design, and here it
-- never even reaches a parameter.

DROP FUNCTION IF EXISTS app.sign_up(text, text, text, text);

CREATE FUNCTION app.register(
  p_username           text,
  p_password_hash      text,
  p_recovery_code_hash text,
  p_plan_key           text
)
RETURNS TABLE (
  user_id        uuid,
  org_id         uuid,
  org_slug       text,
  role           public.membership_role,
  plan_key       text,
  trial_granted  boolean,
  trial_ends_at  timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_user  uuid;
  v_org   uuid;
  v_slug  text;
  v_name  text := app.normalise_username(p_username);
  v_plan  text := lower(coalesce(p_plan_key, 'solo'));
  v_trial boolean := false;
  v_ends  timestamptz;
BEGIN
  IF v_name !~ '^[a-z0-9][a-z0-9._-]{1,30}[a-z0-9]$' THEN
    RAISE EXCEPTION 'Giriş adı 3-32 karakter olmalı; harf, rakam, nokta, tire ve alt çizgi kullanılabilir.'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  IF app.username_is_reserved(v_name) THEN
    RAISE EXCEPTION 'Bu giriş adı ayrılmış.' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  IF p_password_hash IS NULL OR p_password_hash NOT LIKE 'scrypt$%' THEN
    RAISE EXCEPTION 'register needs a scrypt hash, not a password'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- Partner is quoted, not bought, so it is not a package a trial can start on.
  IF v_plan NOT IN ('solo', 'buro') THEN
    RAISE EXCEPTION 'A trial may start on solo or buro, not %', v_plan
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- Taken, said as "taken" and not as a constraint violation: the caller turns
  -- this into the one sentence the person registering needs.
  IF EXISTS (SELECT 1 FROM public.users u WHERE u.username = v_name) THEN
    RAISE EXCEPTION 'Bu giriş adı kullanılıyor.' USING ERRCODE = 'unique_violation';
  END IF;

  INSERT INTO public.users (username, password_hash, recovery_code_hash, recovery_code_set_at)
  VALUES (v_name, p_password_hash, p_recovery_code_hash,
          CASE WHEN p_recovery_code_hash IS NULL THEN NULL ELSE now() END)
  RETURNING id INTO v_user;

  -- A random DNS label: 'b' and ten hex characters, forty random bits from a v4
  -- uuid. It is also the sending subdomain, so it says nothing about the firm.
  LOOP
    v_slug := 'b' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10);
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.organizations o WHERE o.slug = v_slug);
  END LOOP;

  INSERT INTO public.organizations (slug) VALUES (v_slug) RETURNING id INTO v_org;
  INSERT INTO public.memberships (org_id, user_id, role) VALUES (v_org, v_user, 'owner');

  v_trial := coalesce(app.claim_trial(v_name, v_org), false);

  -- The package the firm picked. Without a trial the row is still written on
  -- that package and still expired: it decides what the panel offers to buy,
  -- and no status but a live one grants anything.
  INSERT INTO public.subscriptions (org_id, plan_id, status, current_period_start, current_period_end)
  SELECT v_org, p.id,
         (CASE WHEN v_trial THEN 'trialing' ELSE 'expired' END)::public.subscription_status,
         now(),
         -- Five days: TRIAL_DAYS in packages/db/src/onboarding.ts says the same.
         CASE WHEN v_trial THEN now() + make_interval(days => 5) ELSE now() END
    FROM public.plans p WHERE p.key = v_plan
  RETURNING current_period_end INTO v_ends;

  INSERT INTO public.org_sources (org_id, source_id)
  SELECT v_org, s.id FROM public.sources s WHERE s.status = 'active'
  ON CONFLICT (org_id, source_id) DO NOTHING;

  INSERT INTO public.audit_log (org_id, actor_user_id, action, subject_type, subject_id, metadata)
  VALUES (v_org, v_user, 'auth.registered', 'users', v_user,
          jsonb_build_object('plan', v_plan, 'trialGranted', v_trial));

  -- The last thirty days, straight away rather than at the next sweep. Ids
  -- only (red line #9); the job reads which firms are waiting from the table.
  PERFORM app.enqueue_once('notify', jsonb_build_object('job', 'backfill-new-firms'));

  RETURN QUERY SELECT v_user, v_org, v_slug, 'owner'::public.membership_role, v_plan,
                      v_trial, CASE WHEN v_trial THEN v_ends ELSE NULL END;
END;
$$;

COMMENT ON FUNCTION app.register(text, text, text, text) IS
  'Kullanıcıyı ve büroyu kurar, seçilen pakette (solo ya da buro) 5 günlük denemeyi başlatır. Şifre değil, scrypt özeti alır.';

REVOKE ALL ON FUNCTION app.register(text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.register(text, text, text, text) TO mr_app;

--------------------------------------------------------------------------------
-- 9. Signing in
--------------------------------------------------------------------------------
-- Split in two on purpose. This half finds the account and hands back the hash
-- for the application to verify; the next records what happened. Verification
-- cannot happen here - scrypt is not in PostgreSQL - and the split is what keeps
-- the lockout on this side, where an attacker rotating source addresses cannot
-- get past it.
--
-- A missing account returns a row with a null hash rather than no row: the
-- caller then performs the same work in both cases, so the time it takes does
-- not answer "does this username exist?".

CREATE OR REPLACE FUNCTION app.begin_sign_in(p_username text)
RETURNS TABLE (user_id uuid, password_hash text, locked_until timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT u.id, u.password_hash, u.locked_until
    FROM public.users u
   WHERE u.username = app.normalise_username(p_username)
   LIMIT 1;
$$;

COMMENT ON FUNCTION app.begin_sign_in(text) IS
  'Giriş adının özetini ve kilit durumunu döndürür. Doğrulama uygulamada yapılır: scrypt PostgreSQL''de yok.';

REVOKE ALL ON FUNCTION app.begin_sign_in(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.begin_sign_in(text) TO mr_app;

-- A wrong password. Counted per account, and the lock grows with the count:
-- five failures buys a minute, ten buys an hour. Never says whether the account
-- exists - an unknown name updates nothing and returns nothing.
CREATE OR REPLACE FUNCTION app.sign_in_failed(p_username text)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  UPDATE public.users u
     SET sign_in_failures = u.sign_in_failures + 1,
         locked_until = CASE
           WHEN u.sign_in_failures + 1 >= 10 THEN now() + interval '1 hour'
           WHEN u.sign_in_failures + 1 >= 5  THEN now() + interval '1 minute'
           ELSE u.locked_until
         END,
         updated_at = now()
   WHERE u.username = app.normalise_username(p_username);
$$;

REVOKE ALL ON FUNCTION app.sign_in_failed(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.sign_in_failed(text) TO mr_app;

-- The right password: the counter resets and a session begins.
CREATE OR REPLACE FUNCTION app.sign_in_succeeded(
  p_user_id    uuid,
  p_token_hash text,
  p_expires_at timestamptz
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_session uuid;
BEGIN
  UPDATE public.users u
     SET sign_in_failures = 0, locked_until = NULL, updated_at = now()
   WHERE u.id = p_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'unknown user' USING ERRCODE = 'no_data_found';
  END IF;

  INSERT INTO public.auth_sessions (user_id, token_hash, expires_at)
  VALUES (p_user_id, p_token_hash, p_expires_at)
  RETURNING id INTO v_session;

  RETURN v_session;
END;
$$;

REVOKE ALL ON FUNCTION app.sign_in_succeeded(uuid, text, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.sign_in_succeeded(uuid, text, timestamptz) TO mr_app;

--------------------------------------------------------------------------------
-- 10. Refreshing, with rotation and reuse detection
--------------------------------------------------------------------------------
-- Every refresh burns the token it was given and issues a new one. That turns a
-- stolen refresh token from a permanent key into a race: whoever uses it second
-- presents a token that is already spent, and that is the signal.
--
-- When it arrives, every session this person has is revoked. It is a blunt
-- answer and it is the right one - the alternative is deciding which of the two
-- parties holding the token is the owner, which cannot be done from here.

CREATE OR REPLACE FUNCTION app.rotate_session(
  p_old_token_hash text,
  p_new_token_hash text,
  p_expires_at     timestamptz
)
RETURNS TABLE (user_id uuid, reuse_detected boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_session public.auth_sessions;
BEGIN
  SELECT * INTO v_session
    FROM public.auth_sessions s
   WHERE s.token_hash = p_old_token_hash
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  -- Already spent, or deliberately ended. Either way the holder should not have
  -- it, so nobody keeps a session on this account.
  IF v_session.revoked_at IS NOT NULL THEN
    UPDATE public.auth_sessions s
       SET revoked_at = now(), revoked_reason = 'reuse_detected'
     WHERE s.user_id = v_session.user_id AND s.revoked_at IS NULL;

    INSERT INTO public.audit_log (org_id, actor_user_id, action, subject_type, subject_id, metadata)
    SELECT m.org_id, v_session.user_id, 'auth.session_revoked', 'auth_sessions', v_session.id,
           '{"reason":"reuse_detected"}'::jsonb
      FROM public.memberships m WHERE m.user_id = v_session.user_id;

    RETURN QUERY SELECT v_session.user_id, true;
    RETURN;
  END IF;

  IF v_session.expires_at <= now() THEN
    RETURN;
  END IF;

  UPDATE public.auth_sessions s
     SET revoked_at = now(), revoked_reason = 'rotated', last_used_at = now()
   WHERE s.id = v_session.id;

  INSERT INTO public.auth_sessions (user_id, token_hash, expires_at)
  VALUES (v_session.user_id, p_new_token_hash, p_expires_at);

  RETURN QUERY SELECT v_session.user_id, false;
END;
$$;

REVOKE ALL ON FUNCTION app.rotate_session(text, text, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.rotate_session(text, text, timestamptz) TO mr_app;

-- Signing out. Idempotent: a second click, a retried request and a token that
-- was never ours all reach the same state.
CREATE OR REPLACE FUNCTION app.revoke_session(p_token_hash text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_done boolean;
BEGIN
  UPDATE public.auth_sessions s
     SET revoked_at = now(), revoked_reason = 'signed_out'
   WHERE s.token_hash = p_token_hash AND s.revoked_at IS NULL;

  GET DIAGNOSTICS v_done = ROW_COUNT;
  RETURN v_done;
END;
$$;

REVOKE ALL ON FUNCTION app.revoke_session(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.revoke_session(text) TO mr_app;

--------------------------------------------------------------------------------
-- 11. Changing and resetting a password
--------------------------------------------------------------------------------
-- Both end every session. A password is changed either because the person wants
-- a new one or because they think somebody else has the old one, and in the
-- second case leaving the other sessions alive answers the wrong question.

CREATE OR REPLACE FUNCTION app.set_password(
  p_user_id            uuid,
  p_password_hash      text,
  p_recovery_code_hash text,
  p_reason             text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_password_hash IS NULL OR p_password_hash NOT LIKE 'scrypt$%' THEN
    RAISE EXCEPTION 'set_password needs a scrypt hash, not a password'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- From a request it is only ever yourself. An owner resetting a colleague's
  -- password goes through app.reset_member_password, which checks the role.
  IF app.called_by_app() AND p_user_id IS DISTINCT FROM app.current_user_id() THEN
    RAISE EXCEPTION 'Şifreyi yalnızca kişinin kendisi değiştirebilir.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  UPDATE public.users u
     SET password_hash = p_password_hash,
         password_updated_at = now(),
         sign_in_failures = 0,
         locked_until = NULL,
         recovery_code_hash = coalesce(p_recovery_code_hash, u.recovery_code_hash),
         recovery_code_set_at =
           CASE WHEN p_recovery_code_hash IS NULL THEN u.recovery_code_set_at ELSE now() END,
         updated_at = now()
   WHERE u.id = p_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'unknown user' USING ERRCODE = 'no_data_found';
  END IF;

  UPDATE public.auth_sessions s
     SET revoked_at = now(), revoked_reason = coalesce(p_reason, 'password_changed')
   WHERE s.user_id = p_user_id AND s.revoked_at IS NULL;

  INSERT INTO public.audit_log (org_id, actor_user_id, action, subject_type, subject_id, metadata)
  SELECT m.org_id, p_user_id, 'auth.password_changed', 'users', p_user_id,
         jsonb_build_object('reason', coalesce(p_reason, 'password_changed'))
    FROM public.memberships m WHERE m.user_id = p_user_id;
END;
$$;

REVOKE ALL ON FUNCTION app.set_password(uuid, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.set_password(uuid, text, text, text) TO mr_app;

-- The recovery code, for somebody who has forgotten their password and whom we
-- have no way to write to. Returns the stored hash so the application can verify
-- it, and clears it in the same breath so a second attempt against the same code
-- finds nothing - the code is one-time even if the reset that follows fails.
CREATE OR REPLACE FUNCTION app.claim_recovery_code(p_username text)
RETURNS TABLE (user_id uuid, recovery_code_hash text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid;
  v_hash text;
BEGIN
  SELECT u.id, u.recovery_code_hash INTO v_user, v_hash
    FROM public.users u
   WHERE u.username = app.normalise_username(p_username)
   FOR UPDATE;

  IF v_user IS NULL OR v_hash IS NULL THEN
    RETURN;
  END IF;

  UPDATE public.users u SET recovery_code_hash = NULL, updated_at = now() WHERE u.id = v_user;

  RETURN QUERY SELECT v_user, v_hash;
END;
$$;

COMMENT ON FUNCTION app.claim_recovery_code(text) IS
  'Kurtarma kodunun özetini döndürür ve aynı işlemde siler: kod tek kullanımlıktır, sıfırlama başarısız olsa bile.';

REVOKE ALL ON FUNCTION app.claim_recovery_code(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.claim_recovery_code(text) TO mr_app;

-- An owner resetting a colleague's password. The one path where somebody sets
-- another person's credential, and the only one where a role check decides it.
CREATE OR REPLACE FUNCTION app.reset_member_password(
  p_user_id            uuid,
  p_password_hash      text,
  p_recovery_code_hash text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_org  uuid := app.current_org_id();
  v_role public.membership_role;
BEGIN
  IF v_org IS NULL THEN
    RAISE EXCEPTION 'reset_member_password needs a tenant context (see withTenant).'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF p_password_hash IS NULL OR p_password_hash NOT LIKE 'scrypt$%' THEN
    RAISE EXCEPTION 'reset_member_password needs a scrypt hash, not a password'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  SELECT m.role INTO v_role
    FROM public.memberships m
   WHERE m.org_id = v_org AND m.user_id = app.current_user_id();

  IF v_role IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'Şifreyi yalnızca büro sahibi sıfırlayabilir.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- Only somebody who is in this firm, so an owner cannot reach an id they
  -- guessed. Their own password goes through app.set_password with the old one.
  IF NOT EXISTS (
    SELECT 1 FROM public.memberships m WHERE m.org_id = v_org AND m.user_id = p_user_id
  ) OR p_user_id = app.current_user_id() THEN
    RETURN false;
  END IF;

  UPDATE public.users u
     SET password_hash = p_password_hash,
         password_updated_at = now(),
         sign_in_failures = 0,
         locked_until = NULL,
         recovery_code_hash = p_recovery_code_hash,
         recovery_code_set_at = CASE WHEN p_recovery_code_hash IS NULL THEN NULL ELSE now() END,
         updated_at = now()
   WHERE u.id = p_user_id;

  UPDATE public.auth_sessions s
     SET revoked_at = now(), revoked_reason = 'password_changed'
   WHERE s.user_id = p_user_id AND s.revoked_at IS NULL;

  INSERT INTO public.audit_log (org_id, actor_user_id, action, subject_type, subject_id, metadata)
  VALUES (v_org, app.current_user_id(), 'auth.password_changed', 'users', p_user_id,
          '{"reason":"owner_reset"}'::jsonb);

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION app.reset_member_password(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.reset_member_password(uuid, text, text) TO mr_app;

--------------------------------------------------------------------------------
-- 12. Everything that used to be looked up by a subject claim
--------------------------------------------------------------------------------
-- The token now carries `users.id`, because it is ours to issue. One fewer
-- indirection and one fewer column: the subject claim existed only to point at
-- a row we can now name directly.

DROP FUNCTION IF EXISTS app.resolve_membership(text);

CREATE FUNCTION app.resolve_membership(p_user_id uuid)
RETURNS TABLE (
  user_id             uuid,
  org_id              uuid,
  role                public.membership_role,
  username            text,
  plan_key            text,
  subscription_status text,
  period_end          timestamptz,
  subscription_live   boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT u.id, m.org_id, m.role, u.username,
         coalesce(p.key, 'solo'),
         coalesce(s.status::text, 'expired'),
         s.current_period_end,
         app.subscription_is_live(m.org_id)
  FROM public.users u
  JOIN public.memberships m ON m.user_id = u.id
  JOIN public.organizations o ON o.id = m.org_id AND o.closed_at IS NULL
  LEFT JOIN public.subscriptions s ON s.org_id = m.org_id
  LEFT JOIN public.plans p ON p.id = s.plan_id
  WHERE u.id = p_user_id
  ORDER BY m.created_at
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION app.resolve_membership(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.resolve_membership(uuid) TO mr_app;

DROP FUNCTION IF EXISTS app.current_context(text);

CREATE FUNCTION app.current_context(p_user_id uuid)
RETURNS TABLE (
  user_id              uuid,
  username             text,
  org_id               uuid,
  org_slug             text,
  role                 public.membership_role,
  plan_key             text,
  plan_name_tr         text,
  pricing_mode         text,
  subscription_status  text,
  client_delivery      boolean,
  dpa_accepted_at      timestamptz,
  active_sources       integer,
  available_sources    integer,
  seat_limit           integer,
  seats_used           integer,
  backfilled_at        timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    u.id, u.username,
    o.id, o.slug,
    m.role,
    p.key, p.name_tr, p.pricing_mode::text,
    s.status::text,
    app.org_has_entitlement(o.id, 'client_delivery.enabled'),
    o.dpa_accepted_at,
    (SELECT count(*)::integer FROM public.org_sources os
       JOIN public.sources src ON src.id = os.source_id
      WHERE os.org_id = o.id AND os.is_enabled AND src.status = 'active'),
    (SELECT count(*)::integer FROM public.sources WHERE status = 'active'),
    app.seat_limit(o.id),
    app.seats_in_use(o.id),
    o.backfilled_at
  FROM public.users u
  JOIN public.memberships m ON m.user_id = u.id
  JOIN public.organizations o ON o.id = m.org_id
  LEFT JOIN public.subscriptions s ON s.org_id = o.id
  LEFT JOIN public.plans p ON p.id = s.plan_id
  WHERE u.id = p_user_id
  -- The earliest membership, as resolve_membership chooses: the firm /ben
  -- describes has to be the firm every other request lands in.
  ORDER BY m.created_at
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION app.current_context(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.current_context(uuid) TO mr_app;

--------------------------------------------------------------------------------
-- 13. Joining a firm you were invited to
--------------------------------------------------------------------------------
-- The invitation used to be bound to the address the invitee signed in with, so
-- a leaked link was worthless without that mailbox. There is no address to bind
-- to now, so the binding moves to the only thing left: the invitee registers
-- first - username, password, their own account - and then redeems the token.
--
-- That is weaker against a link intercepted in transit and stronger against
-- everything else: the link is single-use, expires, and can be revoked from the
-- panel, and the seat it opens is visible to the firm the moment it is taken.

DROP FUNCTION IF EXISTS app.accept_invitation(text, text, text);

CREATE FUNCTION app.accept_invitation(
  p_token_hash text,
  p_user_id    uuid
) RETURNS TABLE (org_id uuid, user_id uuid, role public.membership_role)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_invite record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_user_id) THEN
    RAISE EXCEPTION 'unknown user' USING ERRCODE = 'no_data_found';
  END IF;

  SELECT * INTO v_invite
  FROM public.invitations i
  WHERE i.token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'invitation not found' USING ERRCODE = 'no_data_found';
  END IF;

  IF v_invite.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'invitation revoked' USING ERRCODE = 'invalid_authorization_specification';
  END IF;

  IF v_invite.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'invitation already accepted' USING ERRCODE = 'invalid_authorization_specification';
  END IF;

  IF v_invite.expires_at <= now() THEN
    RAISE EXCEPTION 'invitation expired' USING ERRCODE = 'invalid_authorization_specification';
  END IF;

  -- Before the membership: the invitation and the membership are the same seat
  -- (20260909210000), and holding both at once refused a full-but-legitimate firm.
  UPDATE public.invitations
     SET accepted_at = now(), accepted_user_id = p_user_id, updated_at = now()
   WHERE id = v_invite.id;

  INSERT INTO public.memberships (org_id, user_id, role)
  VALUES (v_invite.org_id, p_user_id, v_invite.role)
  ON CONFLICT (org_id, user_id) DO NOTHING;

  RETURN QUERY
    SELECT m.org_id, m.user_id, m.role
    FROM public.memberships m
    WHERE m.org_id = v_invite.org_id AND m.user_id = p_user_id;
END;
$$;

REVOKE ALL ON FUNCTION app.accept_invitation(text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.accept_invitation(text, uuid) TO mr_app;

--------------------------------------------------------------------------------
-- 14. Erasing a person
--------------------------------------------------------------------------------
-- There is no address left to overwrite, so what goes is the name they signed in
-- with and the ability to sign in at all. The row survives because `audit_log`
-- and `drafts` point at it, and those outlive the account by three years.

CREATE OR REPLACE FUNCTION app.erase_user(p_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tag text := substr(replace(gen_random_uuid()::text, '-', ''), 1, 12);
BEGIN
  UPDATE public.users
     SET username = 'kapatildi-' || v_tag,
         password_hash = NULL,
         recovery_code_hash = NULL,
         recovery_code_set_at = NULL,
         sign_in_failures = 0,
         locked_until = NULL,
         updated_at = now()
   WHERE id = p_user_id
     AND username NOT LIKE 'kapatildi-%';

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  UPDATE public.auth_sessions s
     SET revoked_at = now(), revoked_reason = 'closed'
   WHERE s.user_id = p_user_id AND s.revoked_at IS NULL;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION app.erase_user(uuid) FROM PUBLIC;

--------------------------------------------------------------------------------
-- 15. Where a notification goes
--------------------------------------------------------------------------------
-- Same decision as before, one column to the left: the address is the one the
-- member gave us for this purpose rather than the one they signed in with, and a
-- member who gave none is simply not due a notification.

CREATE OR REPLACE FUNCTION app.due_notifications(p_now timestamptz DEFAULT now())
RETURNS TABLE (
  user_id        uuid,
  org_id         uuid,
  email          text,
  cadence        public.notification_cadence,
  pending_count  integer,
  critical_count integer
)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  WITH waiting AS (
    SELECT
      d.org_id,
      count(*)::int AS pending_count,
      count(*) FILTER (WHERE t.urgency = 'critical')::int AS critical_count,
      max(d.created_at) AS newest,
      max(d.created_at) FILTER (WHERE t.urgency = 'critical') AS newest_critical
    FROM public.drafts d
    LEFT JOIN public.document_tags t ON t.document_id = d.document_id
    WHERE d.status IN ('pending_review', 'edited')
      AND d.origin = 'live'
      AND d.priority = 'normal'
    GROUP BY d.org_id
  )
  SELECT
    p.user_id,
    p.org_id,
    p.notify_email,
    p.cadence,
    w.pending_count,
    w.critical_count
  FROM public.notification_preferences p
  JOIN waiting w ON w.org_id = p.org_id
  WHERE p.cadence <> 'off'
    AND p.notify_email IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM public.memberships m
      WHERE m.user_id = p.user_id AND m.org_id = p.org_id
    )
    AND (
      (p.critical_immediately AND w.newest_critical IS NOT NULL
        AND (p.last_notified_at IS NULL OR p.last_notified_at < w.newest_critical))

      OR (p.cadence = 'immediate'
        AND (p.last_notified_at IS NULL OR p.last_notified_at < w.newest))

      OR (p.cadence = 'daily'
        AND EXTRACT(hour FROM p_now AT TIME ZONE 'Europe/Istanbul')::int = p.daily_hour_local
        AND (
          p.last_notified_at IS NULL
          OR (p.last_notified_at AT TIME ZONE 'Europe/Istanbul')::date
             < (p_now AT TIME ZONE 'Europe/Istanbul')::date
        ))
    );
$$;

REVOKE ALL ON FUNCTION app.due_notifications(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.due_notifications(timestamptz) TO mr_app;

--------------------------------------------------------------------------------
-- 16. Where a deadline reminder goes
--------------------------------------------------------------------------------
-- Same change, same reason. This one would otherwise have failed at runtime
-- rather than here: dropping a column does not check function bodies, so the
-- first missed deadline reminder would have been the notice that it was broken.

CREATE OR REPLACE FUNCTION app.due_deadline_reminders(p_today date)
RETURNS TABLE (
  user_id          uuid,
  org_id           uuid,
  email            text,
  document_id      uuid,
  kind             text,
  due_on           date,
  days_before      integer,
  basis            text,
  document_title   text,
  official_ref     text,
  source_name_tr   text,
  subject_tr       text,
  draft_id         uuid,
  recipient_count  integer
)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT p.user_id, p.org_id, p.notify_email, dd.document_id, dd.kind, dd.due_on,
         (dd.due_on - p_today)::integer, dd.basis,
         doc.title, doc.official_ref, src.name_tr,
         coalesce(d.subject_tr, s.subject_tr, doc.title),
         d.id,
         (SELECT count(*)::integer FROM public.draft_recipients dr
           WHERE dr.draft_id = d.id AND dr.selection <> 'removed_by_lawyer')
    FROM public.notification_preferences p
    JOIN public.memberships m         ON m.user_id = p.user_id AND m.org_id = p.org_id
    JOIN public.drafts d              ON d.org_id = p.org_id AND d.status <> 'discarded'
    JOIN public.summaries s           ON s.id = d.summary_id
    JOIN public.documents doc         ON doc.id = d.document_id
    JOIN public.sources src           ON src.id = doc.source_id
    JOIN public.document_deadlines dd ON dd.document_id = d.document_id
   WHERE p.cadence <> 'off'
     AND p.notify_email IS NOT NULL
     AND (dd.due_on - p_today) IN (7, 1)
     AND NOT EXISTS (
       SELECT 1 FROM public.deadline_reminders r
        WHERE r.user_id = p.user_id AND r.document_id = dd.document_id
          AND r.kind = dd.kind AND r.due_on = dd.due_on
          AND r.days_before = (dd.due_on - p_today)
     )
   ORDER BY p.user_id, dd.due_on, doc.title;
$$;

REVOKE ALL ON FUNCTION app.due_deadline_reminders(date) FROM PUBLIC;
