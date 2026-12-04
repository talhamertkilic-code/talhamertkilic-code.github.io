-- A disconnected mailbox keeps no key.
--
-- `revokeMailbox` set `revoked_at` and left `refresh_token_ciphertext` where it
-- was. The application stops using it - every query that sends filters on
-- `revoked_at is null` - so nothing sent after that, and for a while that
-- looked like enough.
--
-- It is not. A refresh token is the standing ability to send mail as a law
-- firm, and the whole reason it is sealed rather than stored in the clear is
-- that a database backup is the realistic way it escapes. A firm that presses
-- "disconnect" has said, in the only words the product gives it, that we should
-- not be able to send as them any more. Keeping the sealed value afterwards
-- means the one thing that could still do it is the one thing we did not throw
-- away.
--
-- So the column is emptied when the row is revoked, and the trigger does it
-- rather than the query, because there are three places that revoke today - the
-- panel, the retention job and the worker after an irrecoverable send error -
-- and there will be a fourth.
--
-- The row itself stays: which provider, which address, who connected it and
-- when it was revoked is the firm's own record of what it granted us, and none
-- of it is the credential.

-- The column was NOT NULL, which is right for a live connection and wrong for a
-- revoked one: a row with no key is exactly what revoked should mean. The
-- constraint moves rather than goes, so the pair stays honest in both
-- directions - a row may lack a key only if it has been revoked.
ALTER TABLE email_accounts
  ALTER COLUMN refresh_token_ciphertext DROP NOT NULL,
  ADD CONSTRAINT email_accounts_live_row_has_a_key
    CHECK (refresh_token_ciphertext IS NOT NULL OR revoked_at IS NOT NULL);

CREATE OR REPLACE FUNCTION app.forget_revoked_mailbox_key() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.revoked_at IS NOT NULL THEN
    NEW.refresh_token_ciphertext := NULL;
  END IF;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION app.forget_revoked_mailbox_key() IS
  'Bağlantısı kesilen posta kutusunun şifreli anahtarını satırdan siler. Satır kalır (kim, ne zaman, hangi sağlayıcı); anahtar kalmaz.';

CREATE TRIGGER email_accounts_forget_key_on_revoke
  BEFORE INSERT OR UPDATE OF revoked_at ON email_accounts
  FOR EACH ROW EXECUTE FUNCTION app.forget_revoked_mailbox_key();

-- Rows revoked before this migration still hold theirs.
UPDATE email_accounts
   SET refresh_token_ciphertext = NULL
 WHERE revoked_at IS NOT NULL
   AND refresh_token_ciphertext IS NOT NULL;

--------------------------------------------------------------------------------
-- A firm that stopped paying and never came back
--------------------------------------------------------------------------------
-- Disconnecting is a decision the firm makes. Lapsing is one it makes by doing
-- nothing, and the key should not outlive it by years either. Ninety days after
-- the subscription stopped being live the row is revoked, which - through the
-- trigger above - drops the key with it.
--
-- Ninety rather than thirty: a firm that comes back in March should find its
-- work waiting (that is the whole shape of what happens when a trial ends), and
-- reconnecting a mailbox is two clicks. What it must not do is sit here for a
-- year as a credential nobody is watching.

INSERT INTO retention_policies (dataset, retention_days, action, max_rows_per_run, rationale_tr)
VALUES ('lapsed_mailbox_keys', 90, 'delete', 500,
  'Aboneliği 90 gündür geçerli olmayan büronun posta kutusu bağlantısı kesilir ve şifreli anahtarı silinir. Satır (sağlayıcı, adres, bağlayan kişi) kanıt olarak kalır; büro geri döndüğünde posta kutusunu yeniden bağlar.')
ON CONFLICT (dataset) DO UPDATE SET
  retention_days = excluded.retention_days,
  action = excluded.action,
  max_rows_per_run = excluded.max_rows_per_run,
  rationale_tr = excluded.rationale_tr;
