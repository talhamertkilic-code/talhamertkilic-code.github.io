-- Seed data: retention periods, the provisional plan, and the source catalogue.
-- All of it is data on purpose - see CLAUDE.md. Adding the 24th institution is an
-- INSERT plus one adapter, and pricing a package is an INSERT, not a code change.

--------------------------------------------------------------------------------
-- 1. Retention periods (docs/compliance/kvkk-veri-guvenligi-programi.md §3.3)
--------------------------------------------------------------------------------
-- A scheduled job reads these rows and deletes what has aged out, so erasure is
-- automatic rather than remembered.

INSERT INTO retention_policies (dataset, retention_days, rationale_tr) VALUES
  ('recipients',    180,  'Abonelik sona erdikten sonra 6 ay. Hizmet ilişkisi kapsamında saklanır.'),
  ('deliveries',    1095, 'ETK ispat yükü nedeniyle 3 yıl. Ticari elektronik iletinin gönderildiğini kanıtlamak zorundayız.'),
  ('audit_log',     1095, 'KVKK hesap verebilirlik ilkesi gereği 3 yıl.'),
  ('raw_snapshots', 90,   'Ayrıştırma hatalarını çözmek için 90 gün. Kişisel veri içermez, kamuya açık mevzuat metnidir.'),
  ('security_logs', 365,  'Güvenlik izleme ve olay incelemesi için 1 yıl.')
ON CONFLICT (dataset) DO NOTHING;

--------------------------------------------------------------------------------
-- 2. Provisional plan
--------------------------------------------------------------------------------
-- Packages are not priced yet. Rather than invent limits, every firm runs on this
-- plan and every numeric entitlement is null, which the code reads as unlimited
-- (see withinNumericLimit in @mr/core). When the packages are decided, insert the
-- real plans and their entitlement rows - no migration of application code.

INSERT INTO plans (key, name_tr, monthly_price_minor, currency, is_active) VALUES
  ('provisional', 'Geçici Paket (fiyatlandırma bekleniyor)', NULL, 'TRY', true)
ON CONFLICT (key) DO NOTHING;

INSERT INTO plan_entitlements (plan_id, key, value)
SELECT p.id, e.key, e.value::jsonb
FROM plans p
CROSS JOIN (VALUES
  ('recipients.max',         '{"kind":"numeric","value":null}'),
  ('emails.daily',           '{"kind":"numeric","value":null}'),
  ('emails.monthly',         '{"kind":"numeric","value":null}'),
  ('sources.max',            '{"kind":"numeric","value":null}'),
  ('users.max',              '{"kind":"numeric","value":null}'),
  ('summary_styles.allowed', '{"kind":"set","value":null}'),
  ('auto_send.enabled',      '{"kind":"boolean","value":false}'),
  ('notification_channels',  '{"kind":"set","value":null}')
) AS e(key, value)
WHERE p.key = 'provisional'
ON CONFLICT (plan_id, key) DO NOTHING;

--------------------------------------------------------------------------------
-- 3. Source catalogue
--------------------------------------------------------------------------------
-- 23 institutions. `channel` records how we obtain the content, in the order of
-- preference set out in the design: imap (the institution's own newsletter, zero
-- scraping) > structured (deterministic URL, PDF, API) > browser (last resort).
--
-- Channels marked `browser` here are provisional: each adapter must first try to
-- find an IMAP or structured route and downgrade this column if it succeeds.
--
-- `schedule_seed` is a starting guess only; observed publication times refine it
-- into `learned_window` (design §5.3), so we poll when they actually publish.
--
-- Budgets are deliberately small. Resmî Gazete needs 1-3 requests a day because
-- its index is deterministic; nothing here needs to be crawled aggressively.

INSERT INTO sources (key, name_tr, domain, channel, default_audience, topics, schedule_seed, daily_request_budget, notes_tr) VALUES

-- Core eight, as specified by the client.
('resmi-gazete', 'Resmî Gazete', 'resmigazete.gov.tr', 'structured', 'both',
 ARRAY['tax','capital_markets','banking','data_protection','competition','labour','corporate'],
 '[{"daysOfWeek":[],"startHour":6,"endHour":11},{"daysOfWeek":[],"startHour":17,"endHour":21}]'::jsonb, 10,
 'Fihrist deterministik: /fihrist?tarih=YYYY-MM-DD&mukerrer=N. Akşam penceresi mükerrer sayı içindir. ETag/Last-Modified vermiyor, no-store dönüyor: içerik hash''i zorunlu.'),

('spk', 'Sermaye Piyasası Kurulu', 'spk.gov.tr', 'browser', 'investor',
 ARRAY['capital_markets','corporate'],
 '[{"daysOfWeek":[4,5],"startHour":9,"endHour":19}]'::jsonb, 20,
 'Haftalık bülten (genelde hafta sonuna doğru) + duyuru + mevzuat. robots.txt yok.'),

('bddk', 'Bankacılık Düzenleme ve Denetleme Kurumu', 'bddk.org.tr', 'browser', 'investor',
 ARRAY['banking','capital_markets'],
 '[{"daysOfWeek":[1,2,3,4,5],"startHour":9,"endHour":19}]'::jsonb, 20,
 'Kurul kararları ve duyurular. robots.txt yok.'),

('tcmb', 'Türkiye Cumhuriyet Merkez Bankası', 'tcmb.gov.tr', 'structured', 'both',
 ARRAY['banking','aml_and_fx','capital_markets'],
 '[{"daysOfWeek":[1,2,3,4,5],"startHour":9,"endHour":19}]'::jsonb, 20,
 'PPK takvimi önceden ilan edilir; o günlerde pencere daraltılır. robots.txt var ve izin verici (sadece */search+results yasak). EVDS API anahtarı ayrıca alınacak.'),

('kvkk', 'Kişisel Verileri Koruma Kurumu', 'kvkk.gov.tr', 'browser', 'both',
 ARRAY['data_protection'],
 '[{"daysOfWeek":[1,2,3,4,5],"startHour":9,"endHour":19}]'::jsonb, 20,
 'İlke kararları, veri ihlali bildirimleri, rehberler. Kendi ürünümüz için de birincil kaynak.'),

('gib', 'Gelir İdaresi Başkanlığı', 'gib.gov.tr', 'structured', 'both',
 ARRAY['tax'],
 '[{"daysOfWeek":[1,2,3,4,5],"startHour":9,"endHour":19}]'::jsonb, 20,
 'Sirküler, tebliğ, özelge. robots.txt var (Allow: /), ancak sitemap satırı iç ana makine adına işaret ettiği için kullanılamaz.'),

('ticaret-bakanligi', 'Ticaret Bakanlığı', 'ticaret.gov.tr', 'browser', 'both',
 ARRAY['foreign_trade','corporate','competition'],
 '[{"daysOfWeek":[1,2,3,4,5],"startHour":9,"endHour":19}]'::jsonb, 20,
 'Duyuru, mevzuat, dış ticaret. robots.txt yok (500 dönüyor).'),

('rekabet-kurumu', 'Rekabet Kurumu', 'rekabet.gov.tr', 'browser', 'both',
 ARRAY['competition','corporate'],
 '[{"daysOfWeek":[1,2,3,4,5],"startHour":9,"endHour":19}]'::jsonb, 20,
 'Birleşme/devralma izinleri ve kurul kararları. /tr/Rss hata sayfası döndürüyor, RSS yok.'),

-- Added during design: same audience, missing from the original list.
('masak', 'MASAK', 'masak.hmb.gov.tr', 'browser', 'both',
 ARRAY['aml_and_fx','banking'],
 '[{"daysOfWeek":[1,2,3,4,5],"startHour":9,"endHour":19}]'::jsonb, 15,
 'Suç gelirlerinin aklanması mevzuatı. Fintech ve yatırım yapılarında zorunlu uyum.'),

('kap', 'Kamuyu Aydınlatma Platformu', 'kap.org.tr', 'structured', 'investor',
 ARRAY['capital_markets','corporate'],
 '[{"daysOfWeek":[1,2,3,4,5],"startHour":8,"endHour":20}]'::jsonb, 40,
 'Özel durum açıklamaları. Yatırımcı için en yüksek frekanslı sinyal; gürültüyü sınıflandırıcı elemeli.'),

('mevzuat-bilgi-sistemi', 'Mevzuat Bilgi Sistemi', 'mevzuat.gov.tr', 'structured', 'both',
 ARRAY['tax','corporate','labour','competition'],
 '[{"daysOfWeek":[1,2,3,4,5],"startHour":10,"endHour":18}]'::jsonb, 15,
 'Konsolide/yürürlükteki metin. Resmî Gazete''deki değişikliğin nihai hâlini doğrulamak için kullanılır.'),

('turkpatent', 'Türk Patent ve Marka Kurumu', 'turkpatent.gov.tr', 'browser', 'entrepreneur',
 ARRAY['intellectual_property'],
 '[{"daysOfWeek":[1,2,3,4,5],"startHour":9,"endHour":18}]'::jsonb, 10,
 'Marka/patent tebliğleri ve ücret tarifeleri.'),

('kosgeb', 'KOSGEB', 'kosgeb.gov.tr', 'browser', 'entrepreneur',
 ARRAY['incentives_and_grants'],
 '[{"daysOfWeek":[1,2,3,4,5],"startHour":9,"endHour":18}]'::jsonb, 10,
 'Destek programı çağrıları. Girişimci için doğrudan nakit anlamına gelir; aciliyeti genelde yüksek.'),

('sanayi-bakanligi', 'Sanayi ve Teknoloji Bakanlığı', 'sanayi.gov.tr', 'browser', 'entrepreneur',
 ARRAY['incentives_and_grants','intellectual_property'],
 '[{"daysOfWeek":[1,2,3,4,5],"startHour":9,"endHour":18}]'::jsonb, 10,
 'Teknopark, Ar-Ge ve tasarım merkezi, teşvik mevzuatı.'),

('btk', 'Bilgi Teknolojileri ve İletişim Kurumu', 'btk.gov.tr', 'browser', 'both',
 ARRAY['data_protection','foreign_trade'],
 '[{"daysOfWeek":[1,2,3,4,5],"startHour":9,"endHour":18}]'::jsonb, 10,
 'Elektronik haberleşme, internet ve veri lokalizasyonu düzenlemeleri.'),

('seddk', 'Sigortacılık ve Özel Emeklilik Düzenleme ve Denetleme Kurumu', 'seddk.gov.tr', 'browser', 'investor',
 ARRAY['insurance'],
 '[{"daysOfWeek":[1,2,3,4,5],"startHour":9,"endHour":18}]'::jsonb, 10,
 'Sigortacılık ve bireysel emeklilik düzenlemesi.'),

('epdk', 'Enerji Piyasası Düzenleme Kurumu', 'epdk.gov.tr', 'browser', 'both',
 ARRAY['energy'],
 '[{"daysOfWeek":[1,2,3,4,5],"startHour":9,"endHour":18}]'::jsonb, 10,
 'Enerji piyasası düzenlemeleri; yatırım projelerinde belirleyici.'),

('sgk', 'Sosyal Güvenlik Kurumu', 'sgk.gov.tr', 'browser', 'entrepreneur',
 ARRAY['labour','incentives_and_grants'],
 '[{"daysOfWeek":[1,2,3,4,5],"startHour":9,"endHour":18}]'::jsonb, 10,
 'İşveren genelgeleri, prim ve teşvik duyuruları.'),

('ticaret-sicil-gazetesi', 'Türkiye Ticaret Sicili Gazetesi', 'ticaretsicil.gov.tr', 'browser', 'both',
 ARRAY['corporate'],
 '[{"daysOfWeek":[1,2,3,4,5],"startHour":9,"endHour":18}]'::jsonb, 10,
 'Şirket kuruluş ve değişiklik ilanları.'),

('aym-kararlar', 'AYM Kararlar Bilgi Bankası', 'kararlarbilgibankasi.anayasa.gov.tr', 'browser', 'both',
 ARRAY['corporate','tax','labour','data_protection'],
 '[{"daysOfWeek":[1,2,3,4,5],"startHour":10,"endHour":18}]'::jsonb, 10,
 'İptal kararları mevzuatı doğrudan değiştirdiği için takip edilir.'),

('tuik', 'Türkiye İstatistik Kurumu', 'tuik.gov.tr', 'structured', 'both',
 ARRAY['tax','labour'],
 '[{"daysOfWeek":[1,2,3,4,5],"startHour":9,"endHour":12}]'::jsonb, 10,
 'Enflasyon verisi yeniden değerleme oranını, asgari ücreti ve kira artış tavanını belirler. Yayın takvimi önceden ilan edilir.'),

('hmb', 'Hazine ve Maliye Bakanlığı', 'hmb.gov.tr', 'browser', 'both',
 ARRAY['aml_and_fx','tax','banking'],
 '[{"daysOfWeek":[1,2,3,4,5],"startHour":9,"endHour":18}]'::jsonb, 10,
 'Kambiyo ve finansal düzenleme.'),

('kik', 'Kamu İhale Kurumu', 'kik.gov.tr', 'browser', 'entrepreneur',
 ARRAY['public_procurement'],
 '[{"daysOfWeek":[1,2,3,4,5],"startHour":9,"endHour":18}]'::jsonb, 10,
 'Kamu ihale mevzuatı. EKAP ayrı erişim gerektiriyor, adaptör yazılırken test edilecek.')

ON CONFLICT (key) DO NOTHING;
