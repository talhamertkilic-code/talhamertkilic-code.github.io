-- Retention policies that say what to do, not just how long to wait.
--
-- The table has held a number and a rationale since the beginning, and nothing
-- has ever read it. Writing the job that does exposed the gap: the periods were
-- data, but the *actions* were not, and docs/compliance/veri-yasam-dongusu.md
-- distinguishes three of them. A period without an action is not a policy.
--
--   delete    - the rows go
--   archive   - the body goes, the provenance stays. The important one: a
--               year-old summary's 300 words are volume, but which client was
--               told and when is evidence, and those have different lifetimes
--   protected - never swept, whatever number sits beside it. Delivery records
--               and the audit log are what a firm shows a regulator, and a
--               retention job that can reach them is a retention job that can
--               destroy the defence

CREATE TYPE retention_action AS ENUM ('delete', 'archive', 'protected');

ALTER TABLE retention_policies
  ADD COLUMN action retention_action NOT NULL DEFAULT 'delete',
  -- A ceiling per run. If a date calculation is ever wrong, this is what stands
  -- between one bad night and the customer's data. A sweep that hits its cap
  -- says so and runs again tomorrow; nothing is lost by being slow.
  ADD COLUMN max_rows_per_run integer NOT NULL DEFAULT 5000,
  ADD COLUMN enabled boolean NOT NULL DEFAULT true,
  ADD CONSTRAINT retention_cap_is_sane CHECK (max_rows_per_run BETWEEN 1 AND 100000),
  ADD CONSTRAINT retention_days_non_negative CHECK (retention_days >= 0);

--------------------------------------------------------------------------------
-- What must never be swept
--------------------------------------------------------------------------------
-- Marked in the data, and refused again in the code. Two locks on the same door,
-- because the thing behind it cannot be recreated.

UPDATE retention_policies SET action = 'protected'
 WHERE dataset IN ('deliveries', 'audit_log');

--------------------------------------------------------------------------------
-- The rules the lifecycle document describes and the table did not carry
--------------------------------------------------------------------------------

INSERT INTO retention_policies (dataset, retention_days, action, rationale_tr, max_rows_per_run) VALUES
  ('none_documents', 0, 'archive',
   'Kimseyi ilgilendirmeyen belgeler (audience=none) anında incelir: gövde gider, content_hash kalır. Hash kalmalı ki aynı belge tekrar işlenip tekrar model maliyeti çıkarmasın.',
   5000),

  ('superseded_documents', 0, 'archive',
   'Yerine yeni düzenleme gelen belge derhal arşive düşer ama SİLİNMEZ: hukukçunun "o tarihte hangi kural geçerliydi" sorusunu cevaplayabilmesi gerekir.',
   2000),

  ('expired_documents', 90, 'archive',
   'Uyum son tarihi (effective_until) geçtikten 90 gün sonra arşiv. Artık kimseye gönderilmeyecek bir yükümlülüğün tam metnini tutmanın anlamı yok.',
   2000),

  ('discarded_drafts', 30, 'delete',
   'Hukukçunun reddettiği taslaklar 30 gün. Gönderilmedi, kanıt değeri yok. discard_reason istatistik için ayrı yaşar.',
   5000),

  ('unused_summaries', 90, 'delete',
   'Üretilip hiçbir büro tarafından açılmamış stil varyantları (use_count = 0) 90 gün.',
   5000),

  ('document_bodies', 180, 'archive',
   'Belge gövdesi 180 gün sonra arşiv. Kaynak zaten kurumun sitesinde; source_url ile her zaman geri bulunur.',
   5000),

  ('summary_bodies', 365, 'archive',
   'Özet gövdesi 1 yıl sonra arşiv. Bir yıl sonra metnin kendisi değil, kime gönderildiği önemlidir.',
   5000),

  ('sent_draft_bodies', 1095, 'archive',
   'Müvekkile fiilen giden metin 3 yıl korunur (mesleki sorumluluk), sonra arşiv.',
   5000),

  ('crawl_runs', 365, 'delete',
   'Tarama turu kayıtları 1 yıl. Kişisel veri içermez; nezaket denetimi ve arıza analizi için tutulur.',
   20000),

  ('fetch_attempts', 365, 'delete',
   'İstek kayıtları 1 yıl. Kurum sorarsa ne yaptığımızı gösteren kayıt; sistemdeki en hızlı büyüyen tablo.',
   20000),

  ('operator_alerts', 365, 'delete',
   'Çözülmüş operatör alarmları 1 yıl.',
   5000)
ON CONFLICT (dataset) DO UPDATE
  SET action = excluded.action,
      retention_days = excluded.retention_days,
      rationale_tr = excluded.rationale_tr,
      max_rows_per_run = excluded.max_rows_per_run;

--------------------------------------------------------------------------------
-- Erasing a client without destroying the proof they consented
--------------------------------------------------------------------------------
-- Two obligations point in opposite directions here. KVKK says personal data
-- goes when the purpose ends; ETK says the firm must be able to prove for three
-- years that a commercial message was sent and consented to. Deleting the
-- recipient row satisfies the first and destroys the second - and it cannot
-- happen anyway, because `deliveries` references it ON DELETE RESTRICT.
--
-- So the row survives and the person does not: the address and name are replaced
-- with values carrying nothing of the original, and everything that made it
-- personal data is gone while the delivery record still points at a real row.
--
-- The replacement is RANDOM, not a hash of the address. That distinction is the
-- whole thing. `pseudonymiseEmail` in @mr/core is an unsalted SHA-256, which is
-- right for correlating log lines and wrong here: the space of email addresses
-- is small enough to enumerate, so an unsalted hash can be reversed by anyone
-- holding a list of candidates. Under KVKK that is still personal data, and
-- calling it erasure would be false.

CREATE OR REPLACE FUNCTION app.erase_recipient(p_recipient_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_token text := encode(public.gen_random_bytes(16), 'hex');
BEGIN
  UPDATE public.recipients
     SET email = 'silindi-' || v_token || '@erased.invalid',
         full_name = NULL,
         -- The narrowing that made this person a target is personal data too.
         topic_interests = '{}',
         -- Kept: consent_source and consent_at are facts about the consent, not
         -- about the person, and ETK requires the firm to evidence them.
         consent_evidence = NULL,
         -- A fresh token, so an unsubscribe link printed in an old email cannot
         -- be used to look this record up again.
         unsubscribe_token = 'erased-' || v_token,
         deleted_at = COALESCE(deleted_at, now())
   WHERE id = p_recipient_id
     AND email NOT LIKE '%@erased.invalid';

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  -- The suppression entry has to go with it: it is keyed on the address, so
  -- leaving it behind would keep a copy of exactly what was just erased.
  DELETE FROM public.suppression_list s
   USING public.recipients r
   WHERE r.id = p_recipient_id AND s.org_id = r.org_id AND s.email <> r.email;

  RETURN true;
END;
$$;

COMMENT ON FUNCTION app.erase_recipient(uuid) IS
  'Erase a client in place: random replacement, not a hash. The row survives so the ETK delivery record still references something; the person does not.';

REVOKE ALL ON FUNCTION app.erase_recipient(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.erase_recipient(uuid) TO mr_app;

INSERT INTO retention_policies (dataset, retention_days, action, rationale_tr, max_rows_per_run) VALUES
  ('recipient_personal_data', 180, 'delete',
   'Abonelik bittikten (client_delivery_frozen_at) veya alıcı çıktıktan 180 gün sonra kişisel veri yerinde silinir. Satır kalır çünkü deliveries ona referans veriyor ve ETK ispat kaydı 3 yıl korunur; kişi kalmaz.',
   1000)
ON CONFLICT (dataset) DO UPDATE
  SET action = excluded.action, rationale_tr = excluded.rationale_tr;
