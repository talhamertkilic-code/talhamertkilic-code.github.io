-- The types the next four migrations need, and nothing else.
--
-- Its own file because of the trap CLAUDE.md records twice: a migration is one
-- batch, so a type created here is not yet visible while the *next* statement in
-- the same file is parsed, and an enum value added inside a transaction cannot
-- be used until that transaction commits. Both rules are why this file creates
-- and renames only, and the tables that use these types arrive in the files
-- after it.

--------------------------------------------------------------------------------
-- 1. How a mailbox is secured
--------------------------------------------------------------------------------
-- The one SMTP setting that cannot be guessed from the port without being wrong
-- some of the time, and the one whose two failure modes are both silent: an
-- implicit-TLS port spoken to in the clear hangs until the timeout, and a
-- STARTTLS port treated as implicit TLS dies inside the handshake with an
-- error about record versions that means nothing to the person reading it.
--
-- An enum rather than a boolean because "secure = false" reads like "not
-- secure", and STARTTLS on 587 is not that: `requireTLS` makes the upgrade
-- mandatory, so the login never crosses the wire in the clear either way.

CREATE TYPE public.smtp_security AS ENUM (
  'tls',       -- implicit TLS, port 465: encrypted from the first byte
  'starttls'   -- port 587: upgraded before AUTH, and refused if the server will not
);

COMMENT ON TYPE public.smtp_security IS
  'SMTP şifreleme türü. tls = 465 doğrudan TLS, starttls = 587 yükseltmeli. İkisinde de şifre asla açık gitmez.';

--------------------------------------------------------------------------------
-- 2. What a firm and a person sign
--------------------------------------------------------------------------------
-- The register of acceptances is one table with a typed key rather than a
-- column per document, because the question asked of it in two years - "what
-- exactly did this firm agree to, and when?" - has to be answerable for a
-- document that did not exist when the schema was written.

CREATE TYPE public.legal_document AS ENUM (
  'kvkk_aydinlatma',          -- the KVKK notice, acknowledged by each person who signs in
  'kullanim_kosullari',       -- terms of use, accepted by each person
  'veri_isleme_sozlesmesi'    -- the DPA: the firm is controller of its clients' data, we are processor
);

COMMENT ON TYPE public.legal_document IS
  'Onaylanan hukuki metin. kvkk_aydinlatma ve kullanim_kosullari kişi başına, veri_isleme_sozlesmesi büro adına kabul edilir.';

--------------------------------------------------------------------------------
-- 3. The audit actions that change name, and the ones that arrive
--------------------------------------------------------------------------------
-- RENAME rather than ADD plus a dead value. The mailbox is no longer connected
-- over OAuth, so 'oauth.connected' would be a name for something that cannot
-- happen again - and dropping an enum value is not something PostgreSQL offers,
-- so the row that still carries it would have kept a name with no meaning.
-- Renaming keeps every historical row readable under the name the thing now has.

ALTER TYPE public.audit_action RENAME VALUE 'oauth.connected'  TO 'mailbox.connected';
ALTER TYPE public.audit_action RENAME VALUE 'oauth.revoked'    TO 'mailbox.disconnected';

-- Accepting a legal document. 'org.dpa_accepted' already exists and keeps its
-- meaning - the firm-wide DPA - while this covers every acceptance recorded in
-- the new register, including the per-person ones the DPA action cannot carry.
ALTER TYPE public.audit_action ADD VALUE IF NOT EXISTS 'legal.accepted';

-- Sign-in is ours now, so the events that used to happen at Google happen here
-- and have to be as visible. A password changed by somebody who should not have
-- is the first step of every account takeover, and an audit log that cannot show
-- it is one that answers the wrong question after the fact.
ALTER TYPE public.audit_action ADD VALUE IF NOT EXISTS 'auth.registered';
ALTER TYPE public.audit_action ADD VALUE IF NOT EXISTS 'auth.password_changed';
ALTER TYPE public.audit_action ADD VALUE IF NOT EXISTS 'auth.session_revoked';
