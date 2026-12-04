-- An accepted legal text is kept as proof for ten years after it stops governing.
--
-- `deletion_conventions` said "silinmez" for `legal_acceptances`. KVKK m.4/2-ç
-- (kept only as long as the purpose needs) does not have an exception for
-- evidence: proving what somebody agreed to is a purpose, and it ends when no
-- claim about that agreement can still be brought. The general limitation period
-- is ten years (TBK m.146), so the clock starts when the acceptance stops
-- governing - a newer version accepted by the same person, or the account
-- closed. The current acceptance is never swept; it is the contract in force.
-- The sweep is `legal_acceptances` in packages/db/src/retention.ts.

INSERT INTO retention_policies (dataset, retention_days, action, max_rows_per_run, rationale_tr)
VALUES ('legal_acceptances', 3650, 'delete', 1000,
  'Hukuki metin kabulleri, yerini yeni sürüme bıraktıktan ya da hesap kapatıldıktan sonra 10 yıl (TBK m.146 genel zamanaşımı) saklanır. Yürürlükteki kabul hiç silinmez.')
ON CONFLICT (dataset) DO NOTHING;

UPDATE deletion_conventions
   SET rationale_tr = 'Hukuki metin kabulü kanıttır; yürürlükteyken silinmez. Yerini yeni sürüme bıraktıktan ya da hesap kapatıldıktan 10 yıl sonra saklama süpürgesi siler (TBK m.146).'
 WHERE table_name = 'legal_acceptances';

--------------------------------------------------------------------------------
-- The other periods the texts promised and nothing kept
--------------------------------------------------------------------------------
-- A line-by-line comparison of the KVKK notice with the database found four
-- more. Delivery records and the audit log were `protected` - never swept -
-- while every text said three years; sessions were never deleted while the
-- notice said thirty days; trial claims were kept for ever. Keeping evidence
-- past its purpose is not caution under KVKK m.4/m.7, it is the breach.
--
-- The protection that `protected` gave is kept in code: the sweep refuses
-- deliveries and audit_log younger than three years whatever these rows say
-- (EVIDENCE_FLOOR_DAYS). Three years is the ETK period for delivery and consent
-- records (Ticari İletişim ve Ticari Elektronik İletiler Hakkında Yönetmelik m.12).

UPDATE retention_policies
   SET action = 'delete',
       rationale_tr = 'ETK ispat yükü: gönderim kayıtları iletiden itibaren 3 yıl saklanır, sonra silinir (Yönetmelik m.12). Kod 3 yıldan kısa bir süreyi reddeder.'
 WHERE dataset = 'deliveries';

UPDATE retention_policies
   SET action = 'delete',
       rationale_tr = 'Denetim kaydı 3 yıl (KVKK m.12 hesap verebilirlik), sonra silinir. Kod 3 yıldan kısa bir süreyi reddeder.'
 WHERE dataset = 'audit_log';

INSERT INTO retention_policies (dataset, retention_days, action, max_rows_per_run, rationale_tr) VALUES
  ('ended_sessions', 30, 'delete', 5000,
   'Biten oturumlar (çıkış, yenileme, iptal, süre dolumu) son geçerlilik ya da iptal tarihinden 30 gün sonra silinir. Çalınmış jetonun yeniden kullanımı bu sürede hâlâ tespit edilir.'),
  ('trial_claims', 1095, 'delete', 5000,
   'Deneme hakkı kaydı (giriş adının tuzlanmış özeti) 3 yıl. Takma adlı kişisel veridir; süresiz saklanamaz.')
ON CONFLICT (dataset) DO NOTHING;

UPDATE deletion_conventions SET rationale_tr = CASE table_name
  WHEN 'audit_log'     THEN 'Denetim kaydı elle silinmez; 3 yıl dolunca saklama süpürgesi siler. Kod 3 yıldan kısa süreyi reddeder.'
  WHEN 'deliveries'    THEN 'Gönderim kaydı ETK ispat yüküdür; 3 yıl saklanır, sonra saklama süpürgesi satırı siler. Kod 3 yıldan kısa süreyi reddeder.'
  WHEN 'auth_sessions' THEN 'Oturum iptal edilir; satır, yeniden kullanım tespiti için son geçerlilik tarihinden 30 gün sonrasına kadar kalır.'
  WHEN 'trial_claims'  THEN 'Deneme hakkı kaydı 3 yıl kalır; hesap silinse de bu süre içinde deneme bir kezdir.'
END
 WHERE table_name IN ('audit_log', 'deliveries', 'auth_sessions', 'trial_claims');

-- A disconnected mailbox lost its password at once but kept its row for ever,
-- even after the firm closed. The address usually names a lawyer. It now goes
-- when the delivery records that point at it do.
INSERT INTO retention_policies (dataset, retention_days, action, max_rows_per_run, rationale_tr) VALUES
  ('revoked_mailboxes', 1095, 'delete', 1000,
   'Kaldırılan posta kutusunun şifresi hemen silinir; adres ve sunucu bilgisi, ona bağlı gönderim kayıtlarıyla aynı süre (3 yıl, ETK) kalır ve sonra silinir.')
ON CONFLICT (dataset) DO NOTHING;

-- KVKK applications were kept for ever. Three years after the answer is long
-- enough to show the Board how one was handled.
INSERT INTO retention_policies (dataset, retention_days, action, max_rows_per_run, rationale_tr) VALUES
  ('resolved_dsr_requests', 1095, 'delete', 1000,
   'Sonuçlanan KVKK başvuruları, cevap tarihinden 3 yıl sonra silinir. Açık başvuru silinmez.')
ON CONFLICT (dataset) DO NOTHING;

UPDATE deletion_conventions
   SET rationale_tr = 'KVKK başvurusu; durum alanı vardır. Sonuçlandıktan 3 yıl sonra saklama süpürgesi siler.'
 WHERE table_name = 'dsr_requests';
