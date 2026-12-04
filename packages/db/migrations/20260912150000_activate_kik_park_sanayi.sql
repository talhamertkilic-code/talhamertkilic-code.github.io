-- KİK goes live through the endpoint its own page calls. Sanayi Bakanlığı does
-- not go live, because it said no.
--
-- ---------------------------------------------------------------------------
-- KİK
-- ---------------------------------------------------------------------------
--
-- `/TumDuyurular.aspx` draws its list with `$.ajax({ url: "DuyuruDataGetir.ashx",
-- data: "katID=0" })`. That endpoint answers a plain GET with JSON, so the
-- browser channel is not needed. Detail pages are server-rendered ASP.NET
-- WebForms.
--
-- robots.txt: measured again with `Accept: text/plain` and `Accept: */*`, and it
-- answers 406 with an HTML error page either way - so the 406 is not about our
-- headers. RFC 9309 §2.3.1.3 treats a 4xx on robots.txt as "unavailable", after
-- which a crawler may access the site; it is 5xx that means "assume everything
-- is disallowed". So this is not a refusal. It is also not permission, and our
-- own contract - one request at a time, five seconds apart, inside a window,
-- under a daily ceiling - is what governs the host, as it does every host with
-- no robots file.

UPDATE sources
   SET status = 'active',
       channel = 'structured',
       schedule_seed = '[{"daysOfWeek":[1,2,3,4,5],"startHour":8,"endHour":19}]'::jsonb,
       poll_interval_in_window_s = 3600,
       poll_interval_off_window_s = 3600,
       daily_request_budget = 40,
       notes_tr = notes_tr ||
         ' AÇILDI 2026-09-12 (YAPISAL — API): liste DuyuruDataGetir.ashx?katID=0 '
         'ucundan geliyor (sayfanın kendi $.ajax çağrısı), çerezsiz düz GET ile JSON. '
         'Uç TÜM geçmişi döndürüyor (262 kalem) — yalnızca ilk 30 okunur, yoksa hat '
         'yıllar öncesine geri yürür ve yeni aboneye 2019 taslakları düşer. Detay '
         'URL''i KİK''in kendi DuyuruOpen fonksiyonuyla aynı: /Duyuru/<id>/<link>.html. '
         'robots.txt 406 — Accept text/plain ve */* ile de 406, yani başlıkla ilgili '
         'değil. RFC 9309''a göre 4xx "kullanılamaz" (erişilebilir), 5xx "tamamen '
         'yasak" demektir; bu ret değil, ama izin de değil — kendi sözleşmemiz geçerli.',
       updated_at = now()
 WHERE key = 'kik';

INSERT INTO org_sources (org_id, source_id)
SELECT o.id, s.id FROM organizations o CROSS JOIN sources s WHERE s.key = 'kik'
ON CONFLICT (org_id, source_id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- Sanayi ve Teknoloji Bakanlığı: stays paused, on the letter list
-- ---------------------------------------------------------------------------
--
-- Its list is readable - `api.sanayi.gov.tr/api/Duyuru/GetDuyurular` answers a
-- plain GET with JSON. Its documents are not. Measured 2026-09-12, requests to
-- www.sanayi.gov.tr get one of two answers from an F5 WAF: a 245-byte
-- "Request Rejected … Your support ID is: …" page, or a 46-kilobyte JavaScript
-- challenge. The "245-byte shell" recorded by the first channel probe was the
-- rejection page all along.
--
-- A headless browser would pass the challenge, because passing it is what a
-- browser does. That is exactly why it is not used: the institution put a bot
-- defence in front of these files, and running a browser to get through it is
-- getting around the defence, whatever the User-Agent says. The honest identity
-- this project commits to (red line #4, and the reason there is no proxy
-- rotation) only means something if we also take no for an answer.
--
-- So: no further requests to www.sanayi.gov.tr. The route is a letter - who we
-- are, our fixed reverse-DNS'd IP, our request profile - asking for that IP to be
-- allowed. The same letter Rekabet Kurumu (418) is waiting for.

UPDATE sources
   SET status = 'paused',
       notes_tr = notes_tr ||
         ' ÖLÇÜLDÜ 2026-09-12 — KURUMA YAZILACAK: liste api.sanayi.gov.tr/api/Duyuru/'
         'GetDuyurular ucunda düz GET ile açık, AMA belgeler www.sanayi.gov.tr''de '
         'F5 WAF arkasında: ya 245 baytlık "Request Rejected … support ID" sayfası '
         'ya da 46 KB JS challenge dönüyor. İlk yoklamadaki "245 baytlık kabuk" '
         'aslında bu ret sayfasıydı. Tarayıcı challenge''ı geçerdi — tam da bu yüzden '
         'KULLANILMAZ: kurumun bot savunmasını aşmak olur. www.sanayi.gov.tr''ye başka '
         'istek atılmaz; sabit IP''mizin izin listesine alınması için kuruma yazılır '
         '(Rekabet Kurumu 418 ile aynı yazı).',
       updated_at = now()
 WHERE key = 'sanayi-bakanligi';
