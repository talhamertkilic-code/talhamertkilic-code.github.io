-- The three accepted texts were rewritten, so everybody is asked again.
--
-- Until today the consent dialog linked to /yasal/..., which was React written
-- separately, while `POST /yasal/kabul` hashed apps/api/legal/*.md. The two had
-- drifted apart - the page capped liability at twelve months of fees, the file
-- at one period; the page left the court blank, the file named one - so the
-- SHA-256 in `legal_acceptances` fingerprinted a text the person had not been
-- shown. The web pages now render the files themselves.
--
-- The files also changed in substance after a legal review (SMTP instead of
-- OAuth, no forum clause a lawyer could not be bound by, unsubscribe erases,
-- professional secrecy in the DPA). A changed text under the same version label
-- would make "2026-09-25" mean two different documents in the register, which
-- is exactly what the hash exists to prevent. A new label makes
-- `app.pending_legal_documents` put the new text in front of everybody.

UPDATE app_settings
   SET value = '2026-09-28'
 WHERE key IN (
   'legal_version.kvkk_aydinlatma',
   'legal_version.kullanim_kosullari',
   'legal_version.veri_isleme_sozlesmesi'
 );
