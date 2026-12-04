-- Coverage: the high courts' decisions and the Assembly's bills.
--
-- Asked for 2026-09-14 ("kapsam da olsun": Yargıtay HGK/İBK, Danıştay İDDK,
-- TBMM kanun teklifleri). Each measured before it was written, one request at a
-- time with our identity headers, and each through the institution's own
-- structured endpoint - none needs a browser, a cookie or a token:
--
--   yargitay-hgk       karararama.yargitay.gov.tr: POST /aramadetaylist (the
--                      search page's own call), GET /getDokuman?id=. robots.txt
--                      answers 200 with the Justice Ministry's HTML error page -
--                      absent, not permission. The page wires reCAPTCHA behind a
--                      server flag that was off; if it comes on, the list stops
--                      parsing and the source stops. We do not solve CAPTCHAs.
--   danistay-kurullar  karararama.danistay.gov.tr: the same platform; İDDK and
--                      VDDK. Parties' UETS e-notification codes are removed from
--                      the text before it is stored (red line #1).
--   tbmm-teklifler     www.tbmm.gov.tr: GET /Yasama/Kanun-Teklifleri-Sonuc-Sayfa,
--                      the results table's data endpoint. robots.txt answers 200
--                      with an empty body - absent. Bill texts are PDFs on
--                      cdn.tbmm.gov.tr (the default ten-a-day ceiling for a host
--                      with no source of its own is plenty).
--
-- İçtihadı Birleştirme decisions (Yargıtay and Danıştay) are published in the
-- Resmî Gazete's judicial section and already arrive through the Gazette.
--
-- Cadence: the courts put decisions into their databases in batches, months
-- after deciding them, so a look every three hours in a working day is more
-- than enough and costs a request each. The Assembly receives bills on working
-- days.

INSERT INTO sources (
  key, name_tr, domain, channel, default_audience, topics, schedule_seed,
  daily_request_budget, status, poll_interval_in_window_s, poll_interval_off_window_s, notes_tr
) VALUES
('yargitay-hgk', 'Yargıtay Hukuk Genel Kurulu', 'karararama.yargitay.gov.tr', 'structured', 'both',
 ARRAY['procedure_and_enforcement','corporate','labour','real_estate','consumer'],
 '[{"daysOfWeek":[1,2,3,4,5],"startHour":9,"endHour":18}]'::jsonb,
 30, 'active', 10800, 43200,
 'AÇILDI 2026-09-14 (YAPISAL — sayfanın kendi JSON çağrıları): POST /aramadetaylist '
 '(birimYrgKurulDaire=Hukuk Genel Kurulu, karar tarihine göre azalan), GET /getDokuman?id=. '
 'robots.txt 200 + Adalet Bakanlığı HTML hata sayfası → absent. reCAPTCHA sunucu bayrağıyla '
 '(isDisplayCaptcha) bağlı, ölçümde kapalı; açılırsa liste ayrıştırılamaz ve kaynak durur — '
 'CAPTCHA çözülmez. Usule ilişkin kısa kararlar (dosyanın daireye gönderilmesi) kaydedilir, '
 'özetlenmez. Kararlar veritabanına ~10 hafta gecikmeyle girer; ufuk 150 gün. İBK kararları '
 'Resmî Gazete Yargı Bölümü''nden gelir.'),

('danistay-kurullar', 'Danıştay', 'karararama.danistay.gov.tr', 'structured', 'both',
 ARRAY['administrative','tax','public_procurement','health','energy'],
 '[{"daysOfWeek":[1,2,3,4,5],"startHour":9,"endHour":18}]'::jsonb,
 30, 'active', 10800, 43200,
 'AÇILDI 2026-09-14 (YAPISAL — Yargıtay ile aynı platform): POST /aramadetaylist '
 '(daire=İdare Dava Daireleri Kurulu | Vergi Dava Daireleri Kurulu), GET /getDokuman?id=…'
 '&arananKelime= (ikinci parametre zorunlu; yanıt HTML, karar #hiddencontent içinde). '
 'Tarafların UETS e-tebligat kodları ve e-posta/KEP adresleri metinden silinir (kırmızı '
 'çizgi #1). Kararlar veritabanına aylar sonra girer; ufuk 365 gün.'),

('tbmm-teklifler', 'TBMM Kanun Teklifleri', 'www.tbmm.gov.tr', 'structured', 'both',
 ARRAY['tax','labour','corporate','consumer','administrative','it_and_telecom'],
 '[{"daysOfWeek":[1,2,3,4,5],"startHour":9,"endHour":20}]'::jsonb,
 20, 'active', 10800, 43200,
 'AÇILDI 2026-09-14 (YAPISAL): GET /Yasama/Kanun-Teklifleri-Sonuc-Sayfa (sonuç tablosunun '
 'kendi DataTables ucu; sayfanın gönderdiği TÜM parametreler olmadan boş tablo döner). '
 'robots.txt 200 + boş gövde → absent. Yalnızca en az 20 imzalı (grup teklifi) ya da '
 'komisyonu geçmiş teklifler okunur; kanunlaşanlar Resmî Gazete''den gelir. Metin PDF''i '
 'cdn.tbmm.gov.tr''de.');

-- Every firm follows every working source; new firms get these from app.sign_up.
INSERT INTO org_sources (org_id, source_id)
SELECT o.id, s.id
  FROM organizations o
 CROSS JOIN sources s
 WHERE s.key IN ('yargitay-hgk', 'danistay-kurullar', 'tbmm-teklifler')
ON CONFLICT (org_id, source_id) DO NOTHING;
