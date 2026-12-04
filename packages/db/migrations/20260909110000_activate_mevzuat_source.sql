-- The Mevzuat Bilgi Sistemi has an adapter, so it may run.
--
-- The catalogue rule from 20260908160000: a source is `paused` until its adapter
-- exists, and un-pausing is the last line of the commit that adds one. Twenty-two
-- sources are still paused, and the scheduler is right not to enqueue them.
--
-- Its route is the home page, which is a structured route in the sense the
-- channel priority means: server-rendered HTML we read directly, no browser.
-- That mattered enough to check before writing anything - TCMB and GİB, the two
-- other candidates the catalogue called `structured`, both turned out to be
-- JavaScript shells whose lists arrive by script after load, and neither offers
-- RSS or a usable sitemap. They stay paused.

UPDATE sources
SET status = 'active',
    notes_tr =
      'Konsolide/yürürlükteki metin. Ana sayfadaki "BUGÜN GÜNCELLENENLER" tablosu ' ||
      'sunucu tarafında basılır; tek GET yeterli, tarayıcı gerekmez. Resmî Gazete ' ||
      'değiştiren metni yayımlar, bu kaynak hangi konsolide metnin değiştiğini söyler ' ||
      '(ölçüldü: 2013 tarihli SGK Sağlık Uygulama Tebliği 2026-09-09''da güncellenmiş). ' ||
      'Satırdaki Resmî Gazete tarihi mevzuatın ilk yayımına aittir, bugünkü değişikliğe değil. ' ||
      'Sayfada her istekte değişen bir __RequestVerificationToken bulunur: ham sayfanın ' ||
      'hash''i her yoklamada farklı çıkar, bu yüzden tekrar tespiti ayrıştırılmış liste ' ||
      'üzerinden (mevzuat_tur, mevzuat_no, tertip, gün) yapılır.',
    updated_at = now()
WHERE key = 'mevzuat-bilgi-sistemi';
