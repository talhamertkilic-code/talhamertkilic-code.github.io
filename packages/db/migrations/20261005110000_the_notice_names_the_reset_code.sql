-- The notice and the terms name the reset code.
--
-- 20261005100000 gave the notification address a second purpose: a member who
-- forgets their password can have a one-time code mailed there. A purpose the
-- notice does not name is a purpose nobody was informed of (KVKK m.10), so the
-- notice says it - the address, the code's hash and how long it lives - and the
-- terms, which said the recovery code was "the only way back", say there are two.
--
-- Both texts changed, so both labels change: the register's hash would
-- otherwise fingerprint a text nobody under the old label was shown. The DPA did
-- not change.
--
-- The API reads the texts once at start-up; it has to be restarted with this
-- migration, or it would hand out the new label with the old text.

UPDATE app_settings
   SET value = '2026-10-05'
 WHERE key IN ('legal_version.kvkk_aydinlatma', 'legal_version.kullanim_kosullari');
