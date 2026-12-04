-- What each remaining source actually offers, measured rather than guessed.
--
-- The catalogue's `channel` column was filled in from a first look. Probing the
-- five most promising sources properly changed the answer for most of them, and
-- the pattern is worth stating once: the two sources that work - Resmî Gazete and
-- mevzuat.gov.tr - are the two plainest, oldest sites. Almost everything else a
-- Turkish institution runs in 2026 is a single-page application whose list
-- arrives by script after load.
--
-- That matters because it turns "write more adapters" from a series of small
-- tasks into one decision: whether to run a headless browser. Recording it here
-- means nobody re-probes these hosts to learn it again - every probe is a request
-- against an institution, and the politeness contract counts them.

-- TÜİK: a real SDMX REST service exists, and it needs an account.
--
-- Found by reading the portal's own JavaScript bundle rather than by guessing
-- endpoints: https://nsiws.tuik.gov.tr/rest/dataflow/TR/all/latest, alongside a
-- Keycloak token endpoint at giris.tuik.gov.tr. Both robots.txt and the dataflow
-- list answer 401, so the service is real, documented and closed.
--
-- Worth having. TÜFE is not a statistic to a law firm, it is an operative number:
-- rent increases are capped at the twelve-month average (TBK m.344), so the
-- monthly release changes what a landlord may charge. But it is a number rather
-- than a document, so it does not fit the fetch/summarise/draft shape and needs
-- its own design.
UPDATE sources
SET channel = 'structured',
    notes_tr = notes_tr ||
      ' ÖLÇÜLDÜ 2026-09-10: veriportali ve data.tuik.gov.tr JavaScript kabuğu ' ||
      '(3.692 baytlık "JavaScript Gerekli" sayfası). Ancak gerçek bir SDMX REST ' ||
      'servisi var: https://nsiws.tuik.gov.tr/rest/... — portalın kendi JS ' ||
      'paketinden bulundu. Hem robots.txt hem dataflow listesi 401 dönüyor; ' ||
      'giris.tuik.gov.tr üzerinde Keycloak token ucu var, yani HESAP GEREKİYOR. ' ||
      'robots.txt (www) 404, veriportali robots.txt GPTBot/anthropic-ai/ClaudeBot ' ||
      'dahil on dört ajanı sayıp Allow: / diyor. Öncelikli hedef TÜFE: kira artış ' ||
      'tavanı 12 aylık ortalamaya bağlı (TBK m.344), yani belge değil sayı — ' ||
      'mevcut belge/özet/taslak akışına girmez, kendi tasarımı gerekir.',
    updated_at = now()
WHERE key = 'tuik';

-- TCMB: announcements arrive by script; no RSS, no sitemap.
UPDATE sources
SET channel = 'browser',
    notes_tr = notes_tr ||
      ' ÖLÇÜLDÜ 2026-09-09: /Duyurular sayfası bir menü, liste içermiyor; ' ||
      '/Duyurular/Basin listeyi .block-collection içine JS ile basıyor ' ||
      '(basin-duyurulari-filter.js yalnızca istemci tarafı filtre, veri ucu yok). ' ||
      'RSS 404, sitemap.xml 404. robots.txt izin verici. Yapısal yol yok: ' ||
      'tarayıcı kanalı gerekir.',
    updated_at = now()
WHERE key = 'tcmb';

-- GİB: the same, and its sitemap points somewhere unreachable.
UPDATE sources
SET channel = 'browser',
    notes_tr = notes_tr ||
      ' ÖLÇÜLDÜ 2026-09-09: Next.js SPA; liste yükleme sonrası geliyor. ' ||
      'robots.txt Allow: / diyor ama Sitemap satırı ' ||
      'gibportal-frontend-site-6886f85b74-n744m adlı iç Kubernetes pod adına ' ||
      'işaret ediyor — dışarıdan çözülemez, kullanılamaz. Yapısal yol yok.',
    updated_at = now()
WHERE key = 'gib';

-- KVKK and Rekabet: both answer /robots.txt with 200 and HTML.
UPDATE sources
SET notes_tr = notes_tr ||
      ' Sunucu tarafında basılıyor gibi görünüyor ama adaptör yazılmadan önce ' ||
      'liste sayfasının kendisi ölçülmeli (ana sayfa ölçüldü, liste değil).',
    updated_at = now()
WHERE key IN ('kvkk', 'rekabet-kurumu');
