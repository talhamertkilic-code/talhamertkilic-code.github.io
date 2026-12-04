-- The company details live on one page.
--
-- The KVKK notice listed the controller's address, MERSİS number, KEP address
-- and e-mail; the terms named the MERSİS number; the terms and the processing
-- agreement each carried the KEP address. Each law asks for something else:
--
--   KVKK m.10 and the Aydınlatma Tebliği      who the controller is - the name,
--                                             and an address a written
--                                             application can reach
--   Başvuru Tebliği m.5                       a written application, KEP, a
--                                             secure or mobile signature, or the
--                                             e-mail address on file
--   E-ticaret Yönetmeliği m.5 (2023)          on the site itself: KEP, e-mail,
--                                             telephone; for a merchant the
--                                             trade name, MERSİS number and head
--                                             office address
--
-- So the notice keeps the name, the address and the e-mail, and every other
-- company detail is on /iletisim#kunye, which the three texts now link to. The
-- e-commerce rules are met there, and a detail that changes - a KEP address,
-- a telephone number - changes on one page instead of in three texts that
-- every firm would then have to read and accept again.
--
-- All three texts changed, so all three labels change: the register's hash
-- would otherwise fingerprint a text nobody under the old label was shown.
-- The API reads the texts once at start-up and must be restarted with this
-- migration, or it would hand out the new label with the old text.

UPDATE app_settings
   SET value = '2026-10-09'
 WHERE key IN ('legal_version.kvkk_aydinlatma',
               'legal_version.kullanim_kosullari',
               'legal_version.veri_isleme_sozlesmesi');
