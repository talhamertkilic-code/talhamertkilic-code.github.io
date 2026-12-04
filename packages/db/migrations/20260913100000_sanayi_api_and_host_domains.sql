-- Sanayi ve Teknoloji Bakanlığı goes live from its API, and two sources are
-- scheduled on the host their lists are actually read from.
--
-- ---------------------------------------------------------------------------
-- The catalogue domain has to be the host the list comes from
-- ---------------------------------------------------------------------------
--
-- The politeness lease and its daily budget are taken on the host a request
-- goes to (`domainOf`, www stripped). `app.due_sources` decides whether a source
-- is due by looking at `sources.domain`. When the two differ, the scheduler
-- reads a bucket nothing spends from, and the lease falls back to
-- `app.domain_daily_budget`'s default of ten a day, because no active source
-- claims the host the requests really go to.
--
-- Measured 2026-09-13: TÜİK was catalogued as `tuik.gov.tr` and read from
-- `veriportali.tuik.gov.tr`. Its half-hourly polling in a three-hour window
-- would have spent those ten requests by mid-morning on a release day - the one
-- day the polling exists for - and the 10:00 bulletin would have waited for the
-- next. A live test now compares every registry list with the catalogue.

UPDATE sources
   SET domain = 'veriportali.tuik.gov.tr',
       notes_tr = notes_tr ||
         ' DÜZELTME 2026-09-13: domain veriportali.tuik.gov.tr yapıldı — istekler oraya '
         'gidiyor; eski "tuik.gov.tr" değeriyle zamanlayıcı boş bir kovaya bakıyor, '
         'kiralama ise sahipsiz host için varsayılan günlük 10 isteğe düşüyordu.',
       updated_at = now()
 WHERE key = 'tuik';

-- ---------------------------------------------------------------------------
-- Sanayi ve Teknoloji Bakanlığı: the list, with its bodies, from the API
-- ---------------------------------------------------------------------------
--
-- Paused 2026-09-12 because its documents sit behind an F5 WAF on
-- www.sanayi.gov.tr. That has not changed and no request goes there - not for a
-- page, not for an annex. What changed is a measurement of the list itself:
-- `api.sanayi.gov.tr/api/Duyuru/GetDuyurular` - the API the site is drawn from,
-- no robots.txt (404), plain JSON to an identified client - returns each
-- announcement's full body inside the list answer. Ten announcements, 21 KB,
-- and the text is read from that one request.
--
-- The source's spec says `fetchItems: false`, so no parser change can turn into
-- a request to www: an item with no readable body there becomes a title notice
-- built from the list, marked as unread.
--
-- Dropped before anything reads them: provincial directorates' notices (the
-- İlanen Tebligat and Sanayi Sicil Belge İptali tables, full of owners' names,
-- addresses and fines - red line #1), tender notices and job adverts. A check on
-- the text itself stands behind that filter.
--
-- Rhythm: the ministry posts about one announcement a working day and none were
-- seen at weekends. Hourly inside the window is 21 KB an hour; the four-hourly
-- probe outside it catches an evening post.
--
-- The letter asking for our fixed IP to be allowed on www still goes: the
-- annexes - parcel lists, zoning plans - are where the detail is.

UPDATE sources
   SET status = 'active',
       channel = 'structured',
       domain = 'api.sanayi.gov.tr',
       schedule_seed = '[{"daysOfWeek":[1,2,3,4,5],"startHour":9,"endHour":18}]'::jsonb,
       poll_interval_in_window_s = 3600,
       poll_interval_off_window_s = 14400,
       daily_request_budget = 30,
       notes_tr = notes_tr ||
         ' AÇILDI 2026-09-13 (YAPISAL — API): liste yanıtı her duyurunun TAM METNİNİ '
         'taşıyor (pageContent.body) — metin listeyi getiren tek istekten okunur. '
         'www.sanayi.gov.tr''ye HİÇ istek atılmaz (sayfa da, ek PDF de); spec '
         'fetchItems:false, gövdesi okunamayan kalem başlık bildirimi olur. İl '
         'müdürlüğü ilanları (note = il: İlanen Tebligat, Sanayi Sicil Belge İptali — '
         'kişi adı/adres/ceza tabloları), ihale ve personel ilanları ayıklanır; arkasında '
         'metin üzerinde ad-soyad/T.C. kimlik kontrolü var. Ekler (parsel listeleri, imar '
         'planları) okunmuyor — IP izin yazısı hâlâ gönderilecek.',
       updated_at = now()
 WHERE key = 'sanayi-bakanligi';

INSERT INTO org_sources (org_id, source_id)
SELECT o.id, s.id FROM organizations o CROSS JOIN sources s
 WHERE s.key = 'sanayi-bakanligi'
ON CONFLICT (org_id, source_id) DO NOTHING;
