-- BDDK, TÜİK and EPDK go live. All three were filed as closed; all three were
-- open, and each for a different reason that is worth keeping.
--
-- ---------------------------------------------------------------------------
-- BDDK: the whole failure was a DNS record
-- ---------------------------------------------------------------------------
--
-- "Connection failed" for a week, measured 2026-09-13: `bddk.org.tr` has no
-- address at all and `www.bddk.org.tr` serves the site. robots.txt is a 404.
-- Everything behind it is server-rendered HTML.
--
-- The same finding exposed a bug that affected every source: robots.txt was
-- fetched from the www-stripped politeness key rather than from the host the
-- request goes to, so on BDDK every robots check would have failed to connect
-- and recorded "absent" about a host we never reached. Fixed in the pipeline;
-- robots files are now read and cached per host, as RFC 9309 scopes them.
--
-- Four lists. The first two exist nowhere else we read: board decisions never
-- published in the Resmî Gazete, and licences granted and revoked.
--
-- Rhythm: the decision list is 575 KB and runs back years, and BDDK decides a
-- few times a month. Three-hourly inside the window and six-hourly outside it
-- is several times faster than BDDK publishes and a fraction of what hourly
-- polling of these pages would cost the host.

UPDATE sources
   SET status = 'active',
       channel = 'structured',
       schedule_seed = '[{"daysOfWeek":[1,2,3,4,5],"startHour":9,"endHour":19}]'::jsonb,
       poll_interval_in_window_s = 10800,
       poll_interval_off_window_s = 21600,
       daily_request_budget = 40,
       notes_tr = notes_tr ||
         ' AÇILDI 2026-09-13: "bağlantı kurulamadı"nın tamamı DNS''miş — bddk.org.tr '
         'hiç çözülmüyor, www.bddk.org.tr sitenin kendisi. robots.txt 404. Dört liste: '
         '/Mevzuat/Liste/56 (RG''de YAYIMLANMAYAN kurul kararları — Gazete hattının '
         'göremeyeceği), /Duyuru/Liste/48 (kuruluş: lisans verme/iptal), '
         '/Mevzuat/Liste/58 (taslaklar), /Duyuru/Liste/40 (mevzuat duyuruları). '
         'DokumanGetir uzantısız ama PDF döner — ayrıştırıcı isPdf işaretler. '
         'Başlık öneki "(30.07.2026- 11537)" karar tarihi ve sayısıdır; tire '
         'etrafındaki boşluk satırdan satıra değişir.',
       updated_at = now()
 WHERE key = 'bddk';

-- ---------------------------------------------------------------------------
-- TÜİK: the account was for something else
-- ---------------------------------------------------------------------------
--
-- Filed as "needs an account" after the SDMX statistics service answered 401.
-- Press releases are a different API on the data portal - `/api/tr/press/*` -
-- and need no login; the portal only adds a bearer token when a user happens to
-- be signed in. The one requirement is the portal's own
-- `X-Requested-With: XMLHttpRequest`, without which the same URL answers 404.
-- robots.txt on veriportali allows every agent by name, ours included.
--
-- TÜİK publishes at 10:00 on release days. Half-hourly polling from nine to
-- noon sees a release within half an hour of it appearing, and the hourly
-- probe outside the window catches the day they publish at another time.
-- Each poll is one 10 KB JSON request.

UPDATE sources
   SET status = 'active',
       channel = 'structured',
       schedule_seed = '[{"daysOfWeek":[1,2,3,4,5],"startHour":9,"endHour":12}]'::jsonb,
       poll_interval_in_window_s = 1800,
       poll_interval_off_window_s = 3600,
       daily_request_budget = 40,
       notes_tr = notes_tr ||
         ' AÇILDI 2026-09-13 (YAPISAL — API): "hesap gerekir" SDMX istatistik '
         'servisi içindi. Haber bültenleri veriportali''nin /api/tr/press/latest ve '
         '/api/tr/press/{id} uçlarında, GİRİŞSİZ; tek şart portalın kendi '
         '"X-Requested-With: XMLHttpRequest" başlığı (onsuz aynı URL 404). robots.txt '
         'bizi adıyla davet ediyor. Yalnız typeId=1 (haber bülteni) okunur; tablolar '
         've yayınlar databrowser''a gider, metinleri yok. TÜFE bülteni TBK m.344 kira '
         'artış tavanını ("on iki aylık ortalamalara göre") alıntılanabilir cümleyle '
         'veriyor. Yayın saati 10:00.',
       updated_at = now()
 WHERE key = 'tuik';

-- ---------------------------------------------------------------------------
-- EPDK: single quotes, and a CAPTCHA that guards something else
-- ---------------------------------------------------------------------------
--
-- The announcement list at /Detay/Icerik/4-0-1/duyurular is server-rendered.
-- It measured as empty because its links are written href='…' and the first
-- pattern only knew double quotes.
--
-- The page loads Google reCAPTCHA. It guards the keyword search, which posts a
-- token; the default list is in the HTML every visitor gets. Reading that list
-- goes around nothing. Neither search endpoint is used - there is a token-free
-- twin beside the guarded one, and calling it to get the guarded answer would be
-- exactly what the guard is there to stop.
--
-- /Detay/Rss resets the connection, twice, while every other path on the host
-- answers - a broken handler, not a signal about us. Not used.

UPDATE sources
   SET status = 'active',
       channel = 'structured',
       schedule_seed = '[{"daysOfWeek":[1,2,3,4,5],"startHour":8,"endHour":19}]'::jsonb,
       poll_interval_in_window_s = 3600,
       poll_interval_off_window_s = 10800,
       daily_request_budget = 40,
       notes_tr = notes_tr ||
         ' AÇILDI 2026-09-13: duyuru listesi (/Detay/Icerik/4-0-1/duyurular) sunucu '
         'basımı; boş görünmesinin sebebi bağlantıların tek tırnaklı olmasıydı '
         '(href=''…''). Sayfa reCAPTCHA yüklüyor ama yalnız anahtar kelime aramasını '
         'koruyor; varsayılan liste herkese giden HTML''de. Arama uçları KULLANILMAZ — '
         'korunan ucun token''sız ikizini çağırmak korumayı dolanmak olur. /Detay/Rss '
         'bağlantıyı iki kez kopardı (diğer yollar sağlıklı) — kullanılmaz.',
       updated_at = now()
 WHERE key = 'epdk';

INSERT INTO org_sources (org_id, source_id)
SELECT o.id, s.id FROM organizations o CROSS JOIN sources s
 WHERE s.key IN ('bddk', 'tuik', 'epdk')
ON CONFLICT (org_id, source_id) DO NOTHING;
