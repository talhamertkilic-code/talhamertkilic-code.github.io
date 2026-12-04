-- A correction: "an account is needed" was an inference, not a measurement.
--
-- Migration 20260910100000 recorded that nsiws.tuik.gov.tr answers 401 and that
-- giris.tuik.gov.tr runs a Keycloak token endpoint, and then wrote HESAP
-- GEREKİYOR - which reads as "sign up and you are in". Nothing measured that.
-- 401 says the door is closed to us; it says nothing about whether there is a
-- door for us at all, and the go-live checklist then turned the inference into a
-- task somebody was supposed to go and do.
--
-- The distinction matters more here than it looks. A pending task waits. A
-- closed door needs a different route, and TÜFE is worth a different route: rent
-- increases are capped at the twelve-month average (TBK m.344), so the monthly
-- release is an operative number for any firm with tenants or landlords as
-- clients.
--
-- What is not yet measured, and should be before anyone plans around it: whether
-- TÜİK issues credentials for that service to anyone outside the public sector,
-- and whether the monthly bulletin - which is published openly, on an announced
-- calendar - is reachable by a structural path. The second is the likelier
-- answer and nobody has looked.

UPDATE sources
SET notes_tr = notes_tr ||
      ' DÜZELTME 2026-09-11: Yukarıdaki "HESAP GEREKİYOR" bir çıkarımdı, ölçüm ' ||
      'değil. Ölçülen tek şey 401 ve giris.tuik.gov.tr üzerinde bir Keycloak ' ||
      'token ucunun varlığı. Bu servisin kurum dışına kimlik verip vermediği ' ||
      'bilinmiyor; "hesap alınmalı" diye bir görev yazmak, olmayabilecek bir ' ||
      'kapıyı bekleyen bir iş üretti. Ölçülmesi gereken asıl yol: TÜFE haber ' ||
      'bülteni açık ve ilan edilmiş bir takvimle yayımlanıyor — yapısal bir ' ||
      'yoldan çekilebiliyor mu? Kimse bakmadı.',
    updated_at = now()
WHERE key = 'tuik';
