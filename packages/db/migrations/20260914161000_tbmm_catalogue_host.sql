-- The Assembly is scheduled on the host its list is read from.
--
-- 20260914160000 catalogued tbmm-teklifler as `www.tbmm.gov.tr`. The politeness
-- lease and its daily budget are keyed by `domainOf`, which strips www, so the
-- source's requests would have spent from `tbmm.gov.tr` - a host no active
-- source claims, ten a day by default - while `app.due_sources` looked at a
-- bucket nothing spends from. The live test that compares every registry list
-- with the catalogue (20260913100000) caught it before the source ran on a
-- schedule.
--
-- And a www-prefixed domain can no longer be catalogued: no request is ever
-- leased under one, so such a row could only ever be wrong.

UPDATE sources
   SET domain = 'tbmm.gov.tr',
       notes_tr = notes_tr ||
         ' DÜZELTME 2026-09-14: domain tbmm.gov.tr yapıldı — kiralama ve günlük bütçe '
         'www''siz host üzerinden alınır.',
       updated_at = now()
 WHERE key = 'tbmm-teklifler';

ALTER TABLE sources
  ADD CONSTRAINT sources_domain_without_www CHECK (domain !~ '^www\.');
