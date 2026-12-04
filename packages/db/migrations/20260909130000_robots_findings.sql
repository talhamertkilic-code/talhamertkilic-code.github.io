-- What each institution's robots.txt actually says, now that we read them.
--
-- The catalogue's robots notes were written from a first pass and three of them
-- turned out to be wrong or incomplete. They are notes an operator reads before
-- deciding whether a source can be crawled at all, so a wrong one is worse than
-- none: it answers a question that was never asked properly.
--
-- Measured 2026-09-09, through the crawler's own path.

-- resmigazete.gov.tr HAS a robots.txt - 1,582 bytes of it - and the catalogue
-- said nothing about it either way. It is a Googlebot-only list of `Noindex:`
-- lines naming archive PDFs. Nothing in it addresses us and nothing in it is a
-- rule about fetching, which is why the source went on working when the robots
-- gate was switched on. Had `Noindex:` been read as a prohibition, the one
-- source that works would have stopped that same day, silently.
UPDATE sources
SET notes_tr = notes_tr ||
      ' robots.txt VAR (1582 B, ölçüldü 2026-09-09): yalnızca Googlebot''a yazılmış ' ||
      '`Noindex:` listesi, arşiv PDF''lerini sayıyor. Bize hitap eden bir grup ve ' ||
      'çekmeye dair bir kural yok. `Noindex` bir çekme yasağı değildir.',
    updated_at = now()
WHERE key = 'resmi-gazete';

-- kvkk.gov.tr answers GET /robots.txt with **200 and its own home page**:
-- 115,524 bytes of HTML. This is the case the shape check exists for. Parsed as
-- a robots file it yields no rules, which is indistinguishable from a file that
-- permits everything - so without the check we would have recorded a permission
-- the institution never granted.
UPDATE sources
SET notes_tr = notes_tr ||
      ' robots.txt YOK ama 404 da dönmüyor: /robots.txt isteğine 200 + kendi ana ' ||
      'sayfası (115 KB HTML) dönüyor (ölçüldü 2026-09-09). Robots gibi ayrıştırılırsa ' ||
      '"kural yok" çıkar ve bu, her şeye izin veren bir dosyadan ayırt edilemez. ' ||
      '`absent` olarak kaydedilir; izin sayılmaz.',
    updated_at = now()
WHERE key = 'kvkk';

-- rekabet.gov.tr does the same with an HTML error page, and separately refuses
-- its own home page with 418 - a teapot, which here means a WAF that did not
-- like something about the request. Worth recording before anybody writes the
-- adapter and concludes the site is down.
UPDATE sources
SET notes_tr = notes_tr ||
      ' /robots.txt isteğine 200 + HTML hata sayfası dönüyor (ölçüldü 2026-09-09); ' ||
      'gerçek bir robots dosyası değil, `absent` olarak kaydedilir. Ayrıca ana sayfa ' ||
      'aynı ölçümde 418 döndü — WAF isteğin bir yanını beğenmemiş. Adaptör yazılmadan ' ||
      'önce bunun sebebi bulunmalı; site çalışıyor.',
    updated_at = now()
WHERE key = 'rekabet-kurumu';

-- TÜİK names the AI crawlers one by one - GPTBot, anthropic-ai, ClaudeBot and a
-- dozen others - and then allows them. It is the only institution in the
-- catalogue that has clearly thought about this question, and the answer is yes.
-- Its portal also publishes a sitemap and documents an SDMX web service, which
-- is a structured route and should be tried before anything else.
UPDATE sources
SET notes_tr = notes_tr ||
      ' robots.txt VAR ve açıkça izin veriyor: GPTBot, anthropic-ai, ClaudeBot dahil ' ||
      'on dört ajanı tek tek sayıp `Allow: /` diyor (ölçüldü 2026-09-09). ' ||
      'veriportali.tuik.gov.tr/sitemap.xml yayında ve bir SDMX web servisi ' ||
      'belgelenmiş — adaptör yazılırken önce o denenmeli.',
    updated_at = now()
WHERE key = 'tuik';
