-- Four more institutions go live: Ticaret Bakanlığı, KOSGEB, TÜRKPATENT, BTK.
--
-- Each has a parser, a recorded fixture and tests, and each is read by the
-- shared announcement pass. Twelve of twenty-three sources are now active.
--
-- ---------------------------------------------------------------------------
-- What measuring the list page rather than the homepage changed
-- ---------------------------------------------------------------------------
--
-- The earlier probe judged sites by their homepage and called eleven of them
-- structured. Re-run against the actual list pages, that number is smaller and
-- the membership is different - in both directions:
--
--   TÜRKPATENT  homepage a JavaScript shell, list server-rendered React.
--               Filed as needing a browser; needed nothing of the kind.
--   TCMB        homepage server-rendered, /Main+Menu/Duyurular is a menu of
--               sub-pages and /Duyurular/Basin carries no list either.
--   KİK         /TumDuyurular.aspx returns no announcement links and no dates.
--   EPDK        /Detay/Icerik/17/basin-odasi is a real table, but every row is
--               titled "Basın Açıklaması" and links to href="#" with the
--               document behind an onclick data-id. No usable URL, no usable
--               title.
--
-- So three of the seven move to the browser channel and one needs a different
-- page found first.

UPDATE sources
   SET status = 'active',
       channel = 'structured',
       -- Announcements arrive through the working day, on weekdays. Outside
       -- that the hourly conditional probe still runs, which is what catches
       -- the exception - the window decides how often we look, never whether.
       schedule_seed = '[{"daysOfWeek":[1,2,3,4,5],"startHour":8,"endHour":19}]'::jsonb,
       poll_interval_in_window_s = 3600,
       poll_interval_off_window_s = 3600,
       daily_request_budget = 40,
       updated_at = now()
 WHERE key IN ('ticaret-bakanligi', 'kosgeb', 'turkpatent', 'btk');

UPDATE sources SET notes_tr = notes_tr ||
  ' AÇILDI 2026-09-12: /duyurular listesi ul.dizin-content içinde, başlık h5''te. '
  'Listede TARİH YOK — publishedAt null bırakılır, detay sayfasında var. '
  'Liste, bakanlığın alt alan adlarındaki duyuruları da taşıyor '
  '(ör. tagm.ticaret.gov.tr): bunlar atılmaz, çünkü bakanlığın kendi duyurusu; '
  'ama ayrı host oldukları için ayrı nezaket kovasına düşerler.'
 WHERE key = 'ticaret-bakanligi';

UPDATE sources SET notes_tr = notes_tr ||
  ' AÇILDI 2026-09-12: duyuru-item blokları; gün tarih div''inin içinde başıboş, '
  'ay ve yıl altındaki span''de. Gün konuma göre değil "div içindeki ilk sayı" '
  'olarak okunur — bir sarmalayıcı eklerlerse konum kuralı kırılırdı.'
 WHERE key = 'kosgeb';

UPDATE sources SET notes_tr = notes_tr ||
  ' AÇILDI 2026-09-12: ANA SAYFA JS KABUĞU AMA LİSTE DEĞİL — /duyurular sunucu '
  'tarafında basılmış React tablosu (27 tarih, 20 başlık). Ana sayfaya bakıp '
  '"tarayıcı gerekir" demek yanlıştı. Satırlar MuiTableRow-root ile eşleşir, '
  'jss14 gibi üretilmiş sınıf adlarıyla ASLA: onlar her derlemede değişir ve '
  'fixture testi sonsuza kadar geçerken canlı site sessizce kırılırdı.'
 WHERE key = 'turkpatent';

UPDATE sources SET notes_tr = notes_tr ||
  ' AÇILDI 2026-09-12: /haberler kart listesi (h3 başlık + span tarih). Sinyali '
  'zayıf — çoğu kurumsal haber, sınıflandırıcı düşürür. Yine de açık: BTK her '
  'telekom operatörünü düzenliyor ve düzenleyici adımlarını da bu sayfada '
  'duyuruyor; izleme maliyeti ~sıfır çünkü kalemler istekten ÖNCE URL ile '
  'ayıklanıyor ve özet küresel olarak bir kez ödeniyor.'
 WHERE key = 'btk';

-- ---------------------------------------------------------------------------
-- The three that moved the other way
-- ---------------------------------------------------------------------------

UPDATE sources
   SET channel = 'browser',
       notes_tr = notes_tr ||
         ' ÖLÇÜLDÜ 2026-09-12 (liste sayfası): /Main+Menu/Duyurular bir alt sayfa '
         'menüsü, liste değil; /Duyurular/Basin de liste taşımıyor. Ana sayfanın '
         'sunucu basımı olması yanıltıcıydı. Tarayıcı kanalı gerekir.',
       updated_at = now()
 WHERE key = 'tcmb';

UPDATE sources
   SET channel = 'browser',
       notes_tr = notes_tr ||
         ' ÖLÇÜLDÜ 2026-09-12 (liste sayfası): /TumDuyurular.aspx içinde duyuru '
         'bağlantısı da tarih de yok — liste postback/JS ile geliyor. Ayrıca '
         'robots.txt 406 dönüyor (verilmedi, yok değil). Tarayıcı kanalı ve '
         'öncesinde robots''un tekrar sorulması gerekir.',
       updated_at = now()
 WHERE key = 'kik';

UPDATE sources
   SET notes_tr = notes_tr ||
         ' ÖLÇÜLDÜ 2026-09-12 (liste sayfası): /Detay/Icerik/17/basin-odasi gerçek '
         'bir tablo ama her satırın başlığı "Basın Açıklaması" ve bağlantısı '
         'href="#"; belge onclick ShowDetail(data-id) ile açılıyor. Kullanılabilir '
         'URL ve kullanılabilir başlık yok. EPDK''nın asıl çıktısı kurul '
         'kararlarıdır; önce o listenin sayfası bulunmalı. Bu hâliyle AÇILMAZ.',
       updated_at = now()
 WHERE key = 'epdk';

-- Every firm follows the new sources unless it has said otherwise. A firm that
-- never opted out of a source it did not know existed has not chosen anything,
-- and the failure being guarded against is a firm not hearing that the law
-- changed.
INSERT INTO org_sources (org_id, source_id)
SELECT o.id, s.id
  FROM organizations o
 CROSS JOIN sources s
 WHERE s.key IN ('ticaret-bakanligi', 'kosgeb', 'turkpatent', 'btk')
ON CONFLICT (org_id, source_id) DO NOTHING;
