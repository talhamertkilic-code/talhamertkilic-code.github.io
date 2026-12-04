-- MASAK and the Hazine ve Maliye Bakanlığı go live, through the portal's API.
--
-- Both were filed under the browser channel: every page on both hosts returns a
-- 78-character application shell to a plain fetch. Rendering them showed what
-- the application itself reads - `/portal/v2/posts?category_name=…`, a public
-- JSON endpoint on the same host that answers a plain GET with no cookie. The
-- contract ranks a structured endpoint above a browser, so the browser is not
-- used, and here it is cheaper by a wide margin: each post arrives with its full
-- body, so one request reads a whole list, where a browser would have spent a
-- render of a dozen requests plus a request per item.
--
-- That is the third source in a row where "needs a browser" turned into "has
-- an API the browser was calling". The rule it suggests is worth writing down:
-- before a source goes on the browser channel, render it once and read the
-- network log. The application already knows the cheap way in.
--
-- Budgets are modest because a pass is small: one request per list, plus one
-- per new post that is only a wrapper around a PDF (HMB's press notices often
-- are - "Duyuruyu indirmek için tıklayınız." and a file on ms.hmb.gov.tr, which
-- is its own politeness bucket).

UPDATE sources
   SET status = 'active',
       channel = 'structured',
       schedule_seed = '[{"daysOfWeek":[1,2,3,4,5],"startHour":8,"endHour":20}]'::jsonb,
       poll_interval_in_window_s = 3600,
       poll_interval_off_window_s = 3600,
       daily_request_budget = 40,
       updated_at = now()
 WHERE key IN ('masak', 'hmb');

UPDATE sources SET notes_tr = notes_tr ||
  ' AÇILDI 2026-09-12 (YAPISAL — API): sayfalar 78 karakterlik uygulama kabuğu; '
  'uygulama listeyi /portal/v2/posts?category_name=duyurular ucundan okuyor, uç '
  'çerezsiz düz GET ile JSON dönüyor ve _fields destekliyor. Her gönderi tam '
  'gövdesiyle geliyor — liste yanıtı içinden okunur, kalem başına istek yok. '
  'Genel URL /duyuru/<slug>; WordPress''in link alanı iç host olan '
  'api-masak.hmb.gov.tr''ye işaret ediyor, kullanılmaz.'
 WHERE key = 'masak';

UPDATE sources SET notes_tr = notes_tr ||
  ' AÇILDI 2026-09-12 (YAPISAL — API): MASAK ile aynı portal yazılımı. İki liste: '
  'basin-duyurulari (borçlanma stratejisi, ihale takvimi) ve bakanlik-duyurulari. '
  'Basın duyurularının çoğu "Duyuruyu indirmek için tıklayınız." + tek PDF; '
  'hat o tek eki izleyip okur. PDF''ler ms.hmb.gov.tr üzerinde — ayrı nezaket '
  'kovası.'
 WHERE key = 'hmb';

INSERT INTO org_sources (org_id, source_id)
SELECT o.id, s.id FROM organizations o CROSS JOIN sources s WHERE s.key IN ('masak', 'hmb')
ON CONFLICT (org_id, source_id) DO NOTHING;
