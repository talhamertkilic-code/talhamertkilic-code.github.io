-- The KVKK notice is read, not accepted.
--
-- The panel asked for the notice with "okudum ve kabul ediyorum". The Board's
-- principle decision of 18.02.2026 (2026/347) says what that wording does: a
-- data subject is asked only to confirm having read the notice and been
-- informed, never to approve it - an "accept" next to a notice reads as consent
-- and blurs the line the law draws between informing (art. 10) and explicit
-- consent (art. 5/1). The checkbox now says "okudum, bilgilendirildim", and the
-- notice says in its own words that nothing in it rests on explicit consent.
--
-- The text changed, so its label changes with it - the register's hash would
-- otherwise fingerprint a text nobody under the old label was shown. Only the
-- notice: the terms and the DPA are contracts, which are accepted, and their
-- text did not change.
--
-- `legal_acceptances` keeps its name. For this one document a row records an
-- acknowledgement rather than an acceptance; the evidence it holds - who, when,
-- which version, which bytes - is the same thing art. 10 needs proved.

UPDATE app_settings
   SET value = '2026-10-02'
 WHERE key = 'legal_version.kvkk_aydinlatma';
