-- GİB goes live: circulars and private rulings, through the portal's own API.
--
-- The portal is a Next.js application. Its homepage carries no announcement
-- list, `/duyurular` is a 404, and the menu has no announcements section at all.
-- The legislation search page, rendered once with the network log open, reads
-- from `POST /api/gibportal/mevzuat/{sirkuler|ozelge}/list`, which answers a
-- plain request with JSON and no cookie. So no browser.
--
-- The earlier catalogue note - that GİB's robots.txt points its Sitemap at an
-- internal Kubernetes pod name - stays true and stays irrelevant: we do not need
-- the sitemap.
--
-- Volume is low and the items are heavy. Measured 2026-09-12: six rulings
-- published across June to September, and each list item carries the full text
-- (~8 KB). So the poll is three-hourly and the list is ten items, which is a few
-- dozen kilobytes a pass and more than enough to catch a month of publishing.
--
-- Rulings are published by GİB anonymised. They are public administrative text,
-- which is the only thing red line #1 permits sending to a model.

UPDATE sources
   SET status = 'active',
       channel = 'structured',
       schedule_seed = '[{"daysOfWeek":[1,2,3,4,5],"startHour":8,"endHour":20}]'::jsonb,
       poll_interval_in_window_s = 10800,
       poll_interval_off_window_s = 14400,
       daily_request_budget = 20,
       notes_tr = notes_tr ||
         ' AÇILDI 2026-09-12 (YAPISAL — API): portal Next.js; ana sayfada duyuru '
         'listesi yok, /duyurular 404, menüde duyuru bölümü yok. Mevzuat arama '
         'sayfası POST /api/gibportal/mevzuat/{sirkuler|ozelge}/list ucundan '
         'okuyor; uç çerezsiz düz POST ile JSON dönüyor. Gövde {status:2, '
         'deleted:false, ktype:99} — portalın kendi aramasının gönderdiği süzgeç. '
         'Her kalem tam metni (description), atıf bağlantısı (siteLink), kendi '
         'numarası ve ilgili kanunla geliyor: liste başına bir istek, kalem başına '
         'hiç. id''ye göre sıralanır, belge tarihine göre DEĞİL — 39055 sayılı özelge '
         '7 Ağustos tarihli ama 10 Eylül''de yayımlandı. Sirküler RG''de '
         'yayımlanmadığı için tek görebileceğimiz yer burası.',
       updated_at = now()
 WHERE key = 'gib';

INSERT INTO org_sources (org_id, source_id)
SELECT o.id, s.id FROM organizations o CROSS JOIN sources s WHERE s.key = 'gib'
ON CONFLICT (org_id, source_id) DO NOTHING;
