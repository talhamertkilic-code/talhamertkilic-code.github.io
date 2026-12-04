-- Three institutions go live: KVKK, SPK, SGK.
--
-- Each has a parser, a recorded fixture and tests
-- (`packages/sources/src/announcement.test.ts`), and each is read by the shared
-- announcement pass rather than a pipeline of its own. Un-pausing is the last
-- line of the work rather than the first, so a half-built adapter can never
-- start talking to an institution by itself.
--
-- ---------------------------------------------------------------------------
-- Why the windows are as wide as they are
-- ---------------------------------------------------------------------------
--
-- "They publish on Thursdays" is the assumption that loses a client a deadline.
-- Measured, from the thirty SPK bulletins listed for 2026 (07.05 – 09.09):
--
--     Pazartesi   2
--     Salı        2
--     Çarşamba    9
--     Perşembe    9
--     Cuma        4
--     Cumartesi   4
--
-- Wednesday and Thursday are indeed where most of them land - and they are only
-- eighteen of thirty. A crawler that trusted the pattern would have missed
-- twelve bulletins, forty per cent, including four that came out on a Saturday.
-- The gaps run from zero days to nine, so "weekly" is wrong in both directions
-- as well.
--
-- So the seed windows here cover every day including the weekend, over the hours
-- these institutions actually work. That is affordable now in a way it was not
-- last week: an index check is a conditional request, and an unchanged list
-- answers `304` for a few hundred bytes (20260911180000_index_fingerprints.sql).
-- A wide window full of 304s is a lighter visit than a narrow window full of
-- full-page downloads.
--
-- And the window is still only the frequent layer. Outside it the probe runs
-- hourly, so even a decision published at three in the morning is seen within
-- the hour. The window decides how often we look, never whether we look.

-- ---------------------------------------------------------------------------
-- KVKK — Kişisel Verileri Koruma Kurumu
-- ---------------------------------------------------------------------------
-- Two lists: İlke Kararları bind every data controller in the country, Kurul
-- Kararları are decided on individual complaints. A firm needs both - the first
-- changes what a client must do, the second shows how it is being enforced.
--
-- Board decisions appear after meetings with no announced calendar, and the ones
-- that go to the Resmî Gazete appear there on the Gazette's own schedule. There
-- is no pattern to narrow to, which is the honest reason this window is the
-- whole working day.
UPDATE sources
   SET status = 'active',
       channel = 'structured',
       schedule_seed = '[{"daysOfWeek":[],"startHour":8,"endHour":19}]'::jsonb,
       poll_interval_in_window_s = 3600,
       poll_interval_off_window_s = 3600,
       daily_request_budget = 40,
       notes_tr = notes_tr ||
         ' AÇILDI 2026-09-11: iki liste okunuyor (ilke kararları + kurul kararları), '
         'ortak ayrıştırıcı, fixture ve test var. Kararın kendi numarası başlığın '
         'içinde geçiyor (… 2026/1491 Sayılı Kararı) ve başlıktan çıkarılıyor; '
         'başlıkta önce atıf yapılan eski karar geçebildiği için SON eşleşme alınır. '
         'Resmî Gazete''de yayımlanan kararların bağlantısı RG''ye gider, olduğu gibi '
         'bırakılır.',
       updated_at = now()
 WHERE key = 'kvkk';

-- ---------------------------------------------------------------------------
-- SPK — Sermaye Piyasası Kurulu
-- ---------------------------------------------------------------------------
-- One item here is not one decision: the Board meets and everything it decided
-- appears together in a numbered bulletin as a single PDF. The bulletin list is
-- therefore the source, not the announcements page, where only press notices
-- live.
--
-- Saturday is in the window because the measurement above says four bulletins
-- came out on one.
UPDATE sources
   SET status = 'active',
       channel = 'structured',
       schedule_seed = '[{"daysOfWeek":[],"startHour":9,"endHour":20}]'::jsonb,
       poll_interval_in_window_s = 3600,
       poll_interval_off_window_s = 3600,
       daily_request_budget = 40,
       notes_tr = notes_tr ||
         ' AÇILDI 2026-09-11: /spk-bultenleri/YYYY-yili-spk-bultenleri listesi '
         'sunucu basımı; her kalem tek PDF ve bir haftalık kurul kararını birlikte '
         'taşıyor. Bülten numarası (2026/58) alan olarak basılı, tahmin yok. '
         'ÖLÇÜLDÜ: 2026''nın 30 bülteni Pzt 2 / Sal 2 / Çar 9 / Per 9 / Cum 4 / '
         'Cmt 4 dağılımında — "perşembe günleri çıkar" varsayımı 30 bültenin '
         '12''sini kaçırırdı. Yıl değişince liste URL''i de değişir: 2027 ocakta '
         'kayıt güncellenmezse kaynak sessizce susar, app.stalled_indexes bunu yakalar.',
       updated_at = now()
 WHERE key = 'spk';

-- ---------------------------------------------------------------------------
-- SGK — Sosyal Güvenlik Kurumu
-- ---------------------------------------------------------------------------
-- The list prints the issuing directorate under each title, and it is kept:
-- "Emeklilik Hizmetleri Genel Müdürlüğü" versus "Sigorta Primleri Genel
-- Müdürlüğü" tells a labour lawyer whether an announcement is about pensions or
-- about employer premiums before they read a word of it.
UPDATE sources
   SET status = 'active',
       channel = 'structured',
       schedule_seed = '[{"daysOfWeek":[1,2,3,4,5],"startHour":8,"endHour":18}]'::jsonb,
       poll_interval_in_window_s = 3600,
       poll_interval_off_window_s = 3600,
       daily_request_budget = 40,
       notes_tr = notes_tr ||
         ' AÇILDI 2026-09-11: /duyuru sunucu basımı, tarih gün/ay/yıl olarak ayrı '
         'elemanlarda, yayımlayan birim başlığın altında yazıyor ve saklanıyor. '
         'Duyurunun kendi karar numarası yok; başlıktaki kanun numarası (7594 Sayılı) '
         'uygulanan mevzuattır, bu belgenin referansı DEĞİLDİR ve öyle kaydedilmez.'
       ,
       updated_at = now()
 WHERE key = 'sgk';

-- ---------------------------------------------------------------------------
-- Every firm follows the new sources unless it has said otherwise
-- ---------------------------------------------------------------------------
--
-- `org_sources` is the firm's own "which institutions do I want" list, and a
-- firm that never opted out of a source it did not know existed has not chosen
-- anything. Defaulting to subscribed is the right way round here: the failure we
-- are guarding against is a firm not hearing that the law changed, and a firm
-- that finds KVKK noisy can switch it off in one click.
--
-- `ON CONFLICT DO NOTHING` so a firm that already made a choice keeps it.
INSERT INTO org_sources (org_id, source_id)
SELECT o.id, s.id
  FROM organizations o
 CROSS JOIN sources s
 WHERE s.key IN ('kvkk', 'spk', 'sgk')
ON CONFLICT (org_id, source_id) DO NOTHING;
