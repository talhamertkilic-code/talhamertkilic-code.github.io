-- The firm's sending mailbox stops being an OAuth grant and becomes an SMTP
-- connection.
--
-- What we were doing worked and served half the market. A grant is per-provider:
-- Google's console, Microsoft's app registration, each with its own consent
-- screen, its own review, its own refresh semantics - and a firm whose address
-- is `avukat@buro.av.tr` on its own hosting, or on Yandex, or on a Turkish
-- provider, could connect nothing at all. Every one of those speaks SMTP.
--
-- It is also the same argument CLAUDE.md already makes about our own outbound
-- mail: SMTP is the one interface every provider speaks, including a Turkish
-- one, so changing provider is a connection string rather than a rewrite. The
-- firm's mail now sits behind the same seam, which is why `packages/delivery`
-- loses two adapters and gains none.
--
-- What does not change, and is the whole point of the table: the message leaves
-- the firm's own mailbox. A regulatory alert from the lawyer's address is advice
-- from their lawyer; the same text from a SaaS domain is marketing, and the
-- deliverability consequences of sending badly land where the sending happens.
--
-- Red line #7 is now structural rather than enforced. There were scopes to check
-- because OAuth could have granted us the mailbox; SMTP has no read verb at all.
-- The credential here cannot open an inbox because the protocol cannot.

--------------------------------------------------------------------------------
-- 1. The connection
--------------------------------------------------------------------------------
-- Renamed rather than dropped and recreated: the column is still "the sealed
-- secret that lets us send as this firm", it is still sealed with an AAD of the
-- org id, and it still carries the constraint and the trigger that empty it when
-- the mailbox is disconnected. A new column would have silently left both behind.

ALTER TABLE email_accounts
  RENAME COLUMN refresh_token_ciphertext TO smtp_password_ciphertext;

ALTER TABLE email_accounts
  ADD COLUMN smtp_host     text,
  ADD COLUMN smtp_port     integer,
  ADD COLUMN smtp_security public.smtp_security,
  -- Usually the address itself, and not always: Google Workspace relay and most
  -- hosting panels authenticate as something else, and a firm that has to type
  -- its address twice will type it wrong once.
  ADD COLUMN smtp_username text;

COMMENT ON COLUMN email_accounts.smtp_password_ciphertext IS
  'SMTP şifresinin AES-256-GCM ile mühürlenmiş hâli (AAD = org id). Anahtar ortam değişkeninde, veritabanında değil.';
COMMENT ON COLUMN email_accounts.smtp_host IS
  'SMTP sunucusu, ör. smtp.gmail.com / smtp.office365.com / posta.buro.av.tr.';
COMMENT ON COLUMN email_accounts.smtp_security IS
  'tls = 465 doğrudan TLS, starttls = 587 yükseltmeli. İkisinde de şifre açık gitmez.';

--------------------------------------------------------------------------------
-- 2. What the old shape promised, and what the new one has to
--------------------------------------------------------------------------------

ALTER TABLE email_accounts
  DROP CONSTRAINT IF EXISTS email_accounts_has_scopes,
  DROP CONSTRAINT IF EXISTS email_accounts_scopes_are_send_only,
  -- Replaced below by one that covers every field a send needs, not only the key.
  DROP CONSTRAINT IF EXISTS email_accounts_live_row_has_a_key;

ALTER TABLE email_accounts
  DROP COLUMN provider,
  DROP COLUMN scopes_granted;

ALTER TABLE email_accounts
  ADD CONSTRAINT email_accounts_port_sane
    CHECK (smtp_port IS NULL OR smtp_port BETWEEN 1 AND 65535),
  -- A hostname, not a URL and not a host:port. Both of those are what somebody
  -- pastes out of a provider's help page, and both fail at connect time with an
  -- error naming DNS rather than the field that is wrong.
  ADD CONSTRAINT email_accounts_host_shape
    CHECK (smtp_host IS NULL OR smtp_host ~ '^[a-zA-Z0-9]([a-zA-Z0-9.-]{0,251}[a-zA-Z0-9])?$'),
  ADD CONSTRAINT email_accounts_address_shape
    CHECK (position('@' in email_address) > 1),
  -- The live-row invariant, widened. A connected mailbox missing any one of
  -- these is a mailbox that fails on its first send, at the worst possible
  -- moment: after a lawyer has approved a letter.
  ADD CONSTRAINT email_accounts_live_row_is_complete CHECK (
    revoked_at IS NOT NULL
    OR (smtp_host IS NOT NULL AND smtp_port IS NOT NULL AND smtp_security IS NOT NULL
        AND smtp_username IS NOT NULL AND smtp_password_ciphertext IS NOT NULL)
  );

-- Any row written under the OAuth shape can no longer send - there is no
-- password for it - so it is revoked rather than left looking connected.
UPDATE email_accounts
   SET revoked_at = now(),
       last_error = 'Posta kutusu bağlantısı SMTP''ye taşındı; yeniden bağlanmanız gerekiyor.'
 WHERE revoked_at IS NULL AND smtp_host IS NULL;

--------------------------------------------------------------------------------
-- 3. The key still goes when the connection does
--------------------------------------------------------------------------------
-- The trigger kept its name through the rename but not its body: it referenced
-- the old column, and a trigger that no longer clears anything is worse than no
-- trigger, because the comment says it does.

CREATE OR REPLACE FUNCTION app.forget_revoked_mailbox_key() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.revoked_at IS NOT NULL THEN
    NEW.smtp_password_ciphertext := NULL;
  END IF;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION app.forget_revoked_mailbox_key() IS
  'Bağlantısı kesilen posta kutusunun şifresini satırdan siler. Satır kalır (hangi sunucu, kim, ne zaman); şifre kalmaz.';

--------------------------------------------------------------------------------
-- 4. What mr_app may read
--------------------------------------------------------------------------------
-- 20260919140000 traded the table-level SELECT for a column list precisely so a
-- new column would not be readable by accident. This is that promise being kept:
-- the four new columns are named, and `smtp_password_ciphertext` is not among
-- them - the API writes it when a mailbox is connected and has never read it
-- back. Only the worker, on the owner connection, opens the seal.

GRANT SELECT (smtp_host, smtp_port, smtp_security, smtp_username)
  ON email_accounts TO mr_app;

--------------------------------------------------------------------------------
-- 5. The handshake that no longer happens
--------------------------------------------------------------------------------
-- `oauth_states` existed to bind a browser redirect arriving from Google, with
-- no session on it, back to the firm that started the flow. There is no redirect
-- now: connecting a mailbox is one authenticated PUT from the owner. The two
-- functions go here; the table itself goes in 20260925104000, after
-- `app.close_account` has stopped naming it.

DROP FUNCTION IF EXISTS app.begin_oauth_flow(text, uuid, uuid, public.email_provider, text);
DROP FUNCTION IF EXISTS app.consume_oauth_state(text);

--------------------------------------------------------------------------------
-- 6. A mailbox is still the owner's decision, and still needs the package
--------------------------------------------------------------------------------
-- Nothing to change: `email_accounts_actor_must_administer` (20260919130000)
-- and `email_accounts_require_delivery_package` (20260921120000) are triggers on
-- this table and neither reads a column this migration touched. Said out loud
-- because "the OAuth rules moved to SMTP" is exactly the kind of change where a
-- role check is quietly lost.

COMMENT ON TABLE email_accounts IS
  'Büronun kendi gönderim posta kutusu, SMTP bağlantısı olarak. Şifre mühürlü tutulur ve bağlantı kesilince silinir; satır kimin ne zaman bağladığının kaydı olarak kalır.';
