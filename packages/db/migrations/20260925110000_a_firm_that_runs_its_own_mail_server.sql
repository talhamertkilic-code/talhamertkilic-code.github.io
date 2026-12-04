-- The firm that hosts its own mail, which is most of them.
--
-- SMTP was chosen over OAuth (20260925102000) precisely so a firm whose address
-- lives on its own hosting could connect at all. Then the first such firm hits
-- the thing that stops them: the certificate.
--
-- Shared hosting in Turkey - cPanel and Plesk on a provider's box - very often
-- serves a certificate issued for the *provider's* hostname rather than the
-- firm's. `mail.buro.av.tr` resolves to a server presenting
-- `srv42.hostingfirmasi.com`, and Node refuses the connection with
-- `Hostname/IP does not match certificate's altnames`. Self-signed certificates
-- are the same story with a different message.
--
-- Refusing those firms outright would undo the reason for the move. Connecting
-- anyway and saying nothing would be worse: it is exactly the shape of failure
-- this project keeps writing down, a security property quietly weakened where
-- nobody can see it.
--
-- So it is a decision the firm makes, once, on its own server, recorded on the
-- row and in the audit log - and only offered after a verification attempt has
-- actually failed on a certificate. The connection is still TLS; what is given
-- up is the proof that the server on the other end is the one named. That
-- exposes the password to somebody who can already intercept traffic between
-- our host and theirs, and to nobody else.
--
-- The default is false and stays false. A firm on Google, Microsoft, Yandex or
-- Zoho never sees this and must never be asked.

ALTER TABLE email_accounts
  ADD COLUMN smtp_allow_invalid_cert boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN email_accounts.smtp_allow_invalid_cert IS
  'Sunucunun TLS sertifikası doğrulanamıyorsa yine de bağlan. Yalnızca büronun kendi sunucusu için ve yalnızca büro bilerek seçtiyse true olur; bağlantı şifreli kalır, doğrulanan tek şey karşı tarafın kimliği değildir.';

-- Readable by the API: the panel has to be able to draw the box ticked, and a
-- firm that turned this on is entitled to see that it is on. Not a secret - the
-- secret is the password beside it, which mr_app still cannot select.
GRANT SELECT (smtp_allow_invalid_cert) ON email_accounts TO mr_app;
