-- What the remaining twenty-one institutions actually serve, measured 2026-09-11.
--
-- Recorded here rather than left in the live database because the alternative is
-- that a fresh clone knows nothing and somebody probes twenty-one government
-- hosts again to learn what we already know. Every probe is a request we have to
-- be able to justify, and asking twice for the same answer is the one kind of
-- request that is never justified.
--
-- Measured with `npm run probe:channels -w @mr/worker`: robots.txt first, then
-- the homepage, then sitemap.xml, five seconds apart, with our real identity
-- headers. Three requests per host.
--
-- The headline: eleven of the twenty-one serve their announcement list in the
-- HTML the server sends, which is more than the earlier spot-check suggested.
-- The rest split into four application shells, two hosts that refuse us, one
-- that is unreachable, and one that tells us not to come.

-- ---------------------------------------------------------------------------
-- Serve the list server-side. Adapters can be written against plain HTML.
-- ---------------------------------------------------------------------------

UPDATE sources SET channel = 'structured', updated_at = now()
 WHERE key IN ('btk', 'epdk', 'kik', 'kosgeb', 'kvkk', 'sgk', 'spk', 'tcmb',
               'ticaret-bakanligi', 'ticaret-sicil-gazetesi', 'turkpatent');

UPDATE sources SET notes_tr = notes_tr ||
  ' ÖLÇÜLDÜ 2026-09-11: liste sunucu tarafında basılıyor. Kurul kararları ve ilke '
  'kararları ayrı sayfalarda (/Icerik/5419/kurul-kararlari, /Icerik/7201/ilke-kararlari) '
  've bu kurumda asıl yayın bunlar — duyuru değil. robots.txt isteğine kendi HTML '
  'sayfasını döndürüyor, dosya yok sayıldı: yokluk izin değildir.'
 WHERE key = 'kvkk';

UPDATE sources SET notes_tr = notes_tr ||
  ' ÖLÇÜLDÜ 2026-09-11: /spk-bultenleri haftalık bülteni yayımlıyor, /duyurular '
  'ise tekil duyuruları. Bülten asıl kaynaktır: kurul kararları orada toplu çıkar. '
  'robots.txt yerine HTML döndü, dosya yok sayıldı.'
 WHERE key = 'spk';

UPDATE sources SET notes_tr = notes_tr ||
  ' ÖLÇÜLDÜ 2026-09-11: robots.txt var ve izin veriyor. Basın duyuruları '
  '/wps/wcm/connect/TR/TCMB+TR/Main+Menu/Duyurular/Basin altında, sunucu basımı. '
  'WebSphere Portal URL yapısı: yol uzun ama deterministik.'
 WHERE key = 'tcmb';

UPDATE sources SET notes_tr = notes_tr ||
  ' ÖLÇÜLDÜ 2026-09-11: /duyuru ve /haber sunucu basımı, robots.txt yerine HTML '
  'döndü (yok sayıldı).'
 WHERE key = 'sgk';

UPDATE sources SET notes_tr = notes_tr ||
  ' ÖLÇÜLDÜ 2026-09-11: robots.txt izin veriyor, ana sayfa 14 bin karakter sunucu '
  'basımı; /kanunlar mevzuat listesi, /haberler duyuru listesi.'
 WHERE key = 'btk';

-- KİK's robots.txt answers 406 rather than 200 or 404. Not the same as absent:
-- absent means the file is not there, 406 means the host refused to give it to
-- us. Recorded as unknown, and the adapter must ask again before the first real
-- crawl rather than treating a refusal as a clear path.
UPDATE sources SET notes_tr = notes_tr ||
  ' ÖLÇÜLDÜ 2026-09-11: liste sunucu basımı ama robots.txt isteği 406 döndü — '
  'dosya yok değil, VERİLMEDİ. İlk gerçek taramadan önce tekrar sorulmalı; 406 '
  'sürerse kuruma yazılmalı. Kurul kararları ayrı alan adında (ekapv2.kik.gov.tr), '
  'yani ayrı nezaket kovası.'
 WHERE key = 'kik';

-- TÜRKPATENT is a shell, but publishes a real sitemap. A sitemap with lastmod is
-- a change feed the institution did not mean to give us, and it is cheaper for
-- them than the list page would have been.
UPDATE sources SET notes_tr = notes_tr ||
  ' ÖLÇÜLDÜ 2026-09-11: ana sayfa JS kabuğu AMA sitemap.xml gerçek. Liste oradan '
  'okunur; tarayıcıya gerek yok.'
 WHERE key = 'turkpatent';

-- ---------------------------------------------------------------------------
-- Application shells. A headless browser is the only route, and that is a
-- decision about infrastructure, not a missing afternoon of parser work.
-- ---------------------------------------------------------------------------

UPDATE sources SET channel = 'browser', updated_at = now()
 WHERE key IN ('aym-kararlar', 'masak', 'hmb', 'sanayi-bakanligi', 'gib', 'kap',
               'rekabet-kurumu', 'bddk', 'tuik');

UPDATE sources SET notes_tr = notes_tr ||
  ' ÖLÇÜLDÜ 2026-09-11: sunucu yalnızca uygulama kabuğu gönderiyor (100 karakterin '
  'altında metin). Liste yükleme sonrası JS ile geliyor — tarayıcı kanalı şart.'
 WHERE key IN ('aym-kararlar', 'masak', 'hmb', 'sanayi-bakanligi');

-- Rekabet Kurumu answers 418. Not a mistake on their side and not a transient
-- error: it is a WAF deciding we are automated. Retrying harder is how a soft
-- refusal becomes a hard block, so this waits for a letter to the institution,
-- not for a cleverer request.
UPDATE sources SET notes_tr = notes_tr ||
  ' ÖLÇÜLDÜ 2026-09-11: ana sayfa 418 döndü — WAF bizi otomatik sayıyor. Daha '
  'ısrarlı denemek yumuşak reddi kalıcı engele çevirir. Önce kuruma kimliğimizi '
  've istek profilimizi anlatan yazı gider; o cevaplanmadan taramaya açılmaz.'
 WHERE key = 'rekabet-kurumu';

UPDATE sources SET notes_tr = notes_tr ||
  ' ÖLÇÜLDÜ 2026-09-11: bağlantı kurulamadı (robots.txt ve ana sayfa, ikisi de). '
  'Alan adı ya da TLS tarafında bir sorun var; adaptör yazmadan önce erişimin '
  'kendisi çözülmeli.'
 WHERE key = 'bddk';

UPDATE sources SET notes_tr = notes_tr ||
  ' ÖLÇÜLDÜ 2026-09-11: ana sayfa sunucu basımı ama duyuru/karar listesine giden '
  'bağlantı yok — KAP bildirimleri kendi uygulaması içinde. Liste ucu elle '
  'belirlenmeli.'
 WHERE key = 'kap';

-- ---------------------------------------------------------------------------
-- The one that said no.
-- ---------------------------------------------------------------------------

-- SEDDK's robots.txt disallows the root for every agent. That is the clearest
-- answer an institution can give without writing to us, and the politeness
-- contract has one response to it.
--
-- `suspended` rather than `paused`, because the two mean different things and
-- the difference is the whole point: paused is "we have not got to it yet" and
-- somebody will eventually pick it up, suspended is "this one is closed" and the
-- kill switch never clears itself. Leaving it paused would mean that the day
-- somebody writes the browser channel, this source quietly joins the crawl.
UPDATE sources
   SET status = 'suspended',
       suspended_reason =
         'robots.txt kök dizini bütün ajanlara kapatıyor (ölçüldü 2026-09-11). '
         'Kurum taranmak istemediğini açıkça yazmış. Bu kaynak, kuruma yazılıp '
         'yazılı izin alınmadıkça açılmaz.',
       updated_at = now()
 WHERE key = 'seddk';

-- ---------------------------------------------------------------------------
-- Polling rhythm
-- ---------------------------------------------------------------------------

-- Now that an index check can be a conditional request answered with `304 Not
-- Modified` (see 20260911180000_index_fingerprints.sql), the probe costs a few
-- hundred bytes instead of a page. The four-hour off-window interval existed
-- because looking was expensive; it is not any more.
--
-- Four hours was also a four-hour hole. An institution that normally publishes on
-- a Thursday and one week publishes on a Tuesday falls entirely outside the
-- learned window, and the only thing that catches it is this probe. At one hour
-- the longest such a publication can hide is one hour, and we are a *lighter*
-- visitor than we were at four hours with full downloads.
--
-- The Gazette keeps its own longer interval: it returns `no-store` and gives no
-- validators, so its probe still costs a full fihrist fetch. There the saving is
-- the content hash - no parse, no model calls - but not the bytes.
UPDATE sources
   SET poll_interval_off_window_s = 3600,
       off_window_budget_share = 0.5,
       updated_at = now()
 WHERE key <> 'resmi-gazete';
