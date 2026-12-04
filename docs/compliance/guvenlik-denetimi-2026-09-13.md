# Güvenlik Denetimi — 2026-09-13

## Kapsam ve yöntem

**Kapsam:** bu depo (`apps/api`, `apps/worker`, `apps/web`, `packages/*`), Supabase
projesi (`arcbxiywnlmrlqwoiftr`), Google OAuth yapılandırması, Telegram alarm
kanalı.

**Kapsam dışı:** kurum siteleri ve diğer üçüncü taraf sistemler — onlara tarama
ya da saldırı denemesi yapılmadı. Üretim altyapısı henüz olmadığı için
denetlenmedi.

**Yöntem:**

- Kod incelemesi (elle, saldırı yüzeyi ve güven sınırları üzerinden)
- Bağımlılık taraması (`npm audit`)
- Git geçmişinin tamamında sır taraması
- Supabase veri API'sine herkese açık (anon) anahtarla canlı deneme; tablo,
  fonksiyon ve şema yetkilerinin veritabanından okunması
- Supabase güvenlik denetleyicisi (advisors)
- Yerelde (yalnızca 127.0.0.1) çalıştırılan API'ye 17 dinamik kontrol
- Tarayıcı kanalının gerçek Chromium ile sınanması

## Özet

| # | Bulgu | Önem | Durum |
|---|---|---|---|
| 1 | Tarayıcı iç ağ adreslerine istek atabiliyordu (SSRF): sayfa bağlantıları, yönlendirmeler, render edilen sayfanın betikleri; ilk düzeltme DNS rebinding ile atlatılabiliyordu | **Orta** | Düzeltildi (`2eaf629` + bağlantı anı kontrolü) |
| 2 | Yanıt boyutuna sınır yoktu; tek bir dev yanıt işçinin belleğini tüketebilirdi | Düşük | Düzeltildi (`2eaf629`) |
| 3 | Vekil (proxy) arkasında istek sınırı, sahte `X-Forwarded-For` ile aşılabiliyordu | Düşük (`TRUST_PROXY=true` iken Orta) | Düzeltildi (`2eaf629`) |
| 4 | Erişim token'ında yayıncı (`iss`) kontrol edilmiyordu | Düşük | Düzeltildi (`2eaf629`) |
| 5 | Bozuk yüzde kodlamalı abonelik bağlantısı 500 hatası ve hata kaydı üretiyordu | Düşük | Düzeltildi (`2eaf629`) |
| 6 | Google OAuth client secret bu oturumda sohbet kaydına düştü (IDE seçimi yoluyla) | **Yüksek** (operasyonel) | **Sizde** — secret yenilenmeli |
| 7 | Başka bir projenin bot token'ı (`Etkinliktarih21_bot`) BotFather geçmişinde açıkta; ekran görüntüleri üzerinden sohbet kaydına düştü | Orta (başka proje) | **Sizde** — `/revoke` |
| 8 | `drizzle-kit` → `esbuild` geliştirme sunucusu uyarısı (GHSA-67mh-4wv8-2f99), 4 orta seviye | Düşük | Kabul — yalnızca geliştirme aracı, üretimde çalışmıyor |

Aynı gün düzeltilen ilgili bir kusur: Gmail bağlama dönüş adresi kod ile Google
konsolu arasında farklıydı (`redirect_uri_mismatch`), kimse posta kutusu
bağlayamazdı — `092289d`.

## Sağlam bulunanlar (kanıtlarıyla)

- **Kiracı izolasyonu.** RLS her kiracı tablosunda açık; API açılışta
  `assertRlsIsEnforced` ile doğruluyor ve üretimde `BYPASSRLS` taşıyan
  bağlantıyla başlamayı reddediyor. Canlı testte açılış kaydı: "row-level
  security is enforced on the request connection". Canlı kırmızı çizgi testleri
  (`red-lines.live.test.ts`) geçiyor.
- **Supabase veri API'si kapalı.** 42 tablonun tamamı anon anahtarla `42501`
  (yetki yok) döndü. `public` şemasında çağrılabilir fonksiyon yok. `anon` ve
  `authenticated` rollerinin hiçbir tabloda yetkisi yok, `app` şemasını
  kullanma izinleri de yok. Google ile kayıt olan biri token alsa bile veriye
  doğrudan ulaşamaz; tek yol, kiracı kontrolü yapan API.
- **JWT doğrulama.** `jose` kullanılıyor; algoritma beyaz listesi ES256/RS256
  (algoritma karıştırma saldırısına kapalı), audience ve süre kontrolü var.
  Canlı testte `alg:none` ve rastgele sırla imzalanmış HS256 token'lar reddedildi.
- **Gmail bağlama (OAuth).** `state` 32 bayt, veritabanında hash olarak
  saklanıyor, tek kullanımlık, 10 dakika geçerli; PKCE var. Yenileme token'ı
  AES-256-GCM ile şifreli, AAD = büro kimliği (başka büronun satırına
  taşınırsa açılmaz).
- **Davetler.** 32 bayt rastgele token, SHA-256 hash, satır kilidi
  (`FOR UPDATE`), süre ve e-posta eşleşmesi kontrolü var.
- **E-posta.** Başlıklarda CR/LF temizleniyor (gizli `Bcc` eklenemez), Türkçe
  karakterler RFC 2047 ile kodlanıyor. HTML gövdede tüm model çıktısı ve
  başlıklar kaçırılıyor; bağlantılar yalnızca http(s).
- **HTTP katmanı.** CSP, HSTS, `X-Frame-Options`, `nosniff`, `no-referrer`,
  `no-store` başlıkları var. 64 KB gövde sınırı, zaman aşımları ve bağlantı
  tavanı tanımlı. 500 cevapları ayrıntı içermiyor. Başka kökenlere CORS izni yok.
- **Abonelikten çıkma.** GET yalnızca onay formu gösteriyor; e-posta
  tarayıcılarının bağlantıyı açması kimseyi listeden çıkarmıyor. İşlemi POST
  yapıyor. Bilinmeyen token da aynı cevabı alıyor, yani adresin listede olup
  olmadığı sızmıyor. Sayfaya betik enjekte edilemiyor.
- **Sırlar.** Git geçmişinde gerçek sır yok; bulunan bağlantı dizeleri yer
  tutucu. `.env` git dışında, commit öncesi sır koruması etkin.
- **Telegram.** Butona basışlar yalnızca tanımlı operatör sohbetlerinden kabul
  ediliyor; buton verisi UUID olarak doğrulanıyor. Deneme komutu token'ı
  ekrana yazmıyor.
- **Supabase Auth.** Yalnızca Google girişi açık; e-posta/şifre ve anonim giriş
  kapalı. "Testing" modunda yalnızca test kullanıcıları giriş yapabiliyor.
- **Supabase advisors.** Yalnızca bilgi seviyesinde bir uyarı var: 9 iç tabloda
  RLS açık ama politika yok. Bu bilinçli bir tasarım; o tablolara yalnızca işçi
  erişiyor ve politikasız RLS en kısıtlayıcı durum.
- **Supabase depolama ve yönlendirme.** Depolama alanı (bucket), depolama
  politikası ve dosya yok. Yönlendirme izin listesi boş, Site URL
  `http://localhost:3000`. Joker karakterli izin olmadığı için giriş sonrası
  token'ı başka bir alana yönlendirip çalma yolu açık değil. `auth.users` boş.

## Bulgu ayrıntıları

### 1. Tarayıcı iç ağ adreslerine gidebiliyordu (SSRF) — Orta, düzeltildi

**Ne:** İşçinin çektiği her kalem adresi bir kurum sayfasından okunuyor, ama
adresin nereye gittiği hiç kontrol edilmiyordu. Örneğin
`http://169.254.169.254/latest/meta-data/` (bulut sunucusunun kimlik
bilgilerini verdiği servis), `localhost` ya da ofis ağı. Böyle bir bağlantı
bir yönetmelik gibi çekilir, cevabı kaydedilip modele özetlettirilirdi.
Yönlendirmeler otomatik izlendiği için herkese açık görünen bir adresin
"302 → metadata" demesi yeterliydi. TCMB gibi render edilen sayfaların kendi
betikleri de aynı yerlere istek atabiliyordu.

**Nasıl istismar edilir:** Tahrif edilmiş (defaced) bir kurum sayfası, ele
geçirilmiş bir DNS kaydı ya da tek bir kötü yönlendirme yeterli. Üretimde
bulut kimlik bilgileri sızabilirdi.

**Düzeltme** (`packages/fetcher/src/address-guard.ts`):
- İstekten önce yalnızca http(s) şemasına ve herkese açık adreslere izin
  veriliyor.
- Loopback, özel ağ, link-local, CGNAT, dokümantasyon, multicast ve ayrılmış
  aralıklar reddediliyor; IPv4-eşlenmiş IPv6 biçimleri de dahil.
- Bir alan adının çözüldüğü adreslerin **hepsi** herkese açık olmalı.
- Yönlendirmeler el ile, tek tek izleniyor ve her adım yeniden kontrol ediliyor.
- Kontrol anında çözülemeyen ad "bağlantı hatası" sayılıyor, geçirilmiyor.
- Tarayıcı kanalında sayfanın yaptığı her istek aynı kurala tabi.
- Reddedilen istekler `fetch_attempts`'e `blocked_address` olarak yazılıyor.

**Test:** `address-guard.test.ts` (aralıklar, eşlenmiş adresler, çözümleme);
`http.server.test.ts` (yerel sunucuya istek hiç gitmiyor; yönlendirme zinciri;
iç ağa yönlendirme reddi); `browser.server.test.ts` (gerçek Chromium, sayfa
betiğinin metadata isteğini engelliyor).

**İlk düzeltmedeki açık — DNS rebinding (kapatıldı):** İlk sürüm adresi
yalnızca bağlantıdan *önce* kontrol ediyordu. Kontrole "herkese açık",
bağlantıya "127.0.0.1" diyen bir alan adı bu kontrolü atlatıyordu. Rapor bunu
önce "DNS sunucusu kontrolü gerektiren nadir durum" diye yazmıştı; bu
değerlendirme yanlıştı:
- Tahrif edilmiş bir sayfaya bağlantı koyabilen kişi, bağlantının gittiği alan
  adının sahibidir.
- Herkese açık rebinding servisleri cevabı ücretsiz olarak değiştirir.
- Tekrar deneme kuralı saldırgana bir düzine şans verirdi.

Artık adres üçüncü kez, soketin kendi DNS çözümlemesinde, bağlantının açıldığı
anda kontrol ediliyor (`publicOnlyLookup` + undici `Agent`); arada ikinci bir
çözümleme olmadığı için yarış da yok. Sınandı:
- Gerçek Node `fetch`, kontrole "herkese açık", bağlantıya "127.0.0.1" diyen
  bir adla çağrıldı: `blocked_address`, sunucuya istek ulaşmadı.
- Tesisatın kendisi ayrıca doğrulandı: aynı havuz izin verildiğinde bağlantıyı
  gerçekten kuruyor.
- Canlı: `resmigazete.gov.tr/robots.txt` korumalı havuzdan 200 döndü;
  `169.254.169.254` ve `localhost` reddedildi.

**Kalan risk:** Tarayıcı kanalında (yalnızca TCMB) Chromium DNS'i kendi
çözüyor; sayfa içi istekler ad bazında kontrol ediliyor ama bağlantı anı
kontrolü yok. Bunu atlatmak için TCMB sayfasının ele geçirilmesi gerekir.

### 2. Yanıt boyutu sınırsızdı — Düşük, düzeltildi

Tek bir çok büyük ya da hiç bitmeyen yanıt işçinin belleğini tüketip tüm
kaynakları durdurabilirdi. Artık 50 MB tavan var; bildirilen boyut
(`Content-Length`) büyükse yanıt hiç okunmuyor, bildirilmemişse akış tavanda
kesiliyor. Bu durumlar `too_large` olarak kaydediliyor. Görülen en büyük meşru
yanıt 14 MB'tı.

### 3. Vekil arkasında istek sınırı atlatılabiliyordu — Düşük, düzeltildi

`TRUST_PROXY=true` iken istemci adresi `X-Forwarded-For` başlığının **en
soldaki** değerinden alınıyordu; o değeri istemci yazar. Her istekte farklı
bir sahte başlık, tüm istek sınırlarını atlatmaya yetiyordu. Artık vekilin
eklediği en sağdaki değer esas alınıyor. Tek bir güvenilir vekil varsayılıyor;
iki vekil varsa vekilin başlığı eklemek yerine değiştirmesi gerekir. Varsayılan
`TRUST_PROXY=false` olduğu için bugün etkisi yoktu.

### 4. Token yayıncısı kontrol edilmiyordu — Düşük, düzeltildi

İmza zaten token'ı bu projenin anahtarına bağlıyordu; `iss` kontrolü ek bir
savunma katmanı olarak eklendi. Beklenen değer
`https://<ref>.supabase.co/auth/v1`; anahtar setinin (JWKS) adresinden
türetiliyor.

### 5. Bozuk kodlamalı abonelik bağlantısı 500 veriyordu — Düşük, düzeltildi

`/abonelik/%E0%A4%A` gibi bir istek, `decodeURIComponent` hatasıyla genel
hata yakalayıcısına düşüp 500 ve hata kaydı üretiyordu. Artık 404 dönüyor.
Bilgi sızıntısı yoktu; yalnızca günlük kirliliği.

### 6. Google OAuth client secret sohbet kaydına düştü — Yüksek, sizde

Bu oturumda `.env` dosyasında seçilen satır (client secret) IDE aracılığıyla
sohbete iletildi. Değer hiçbir yerde kullanılmadı; ancak artık Claude Code
oturum kaydında duruyor.

**Yapılacak:** Google Cloud Console → Clients → *Mevzudar Backend* → **Add
secret** → yeni secret'ı `.env` dosyasına ve Supabase Google sağlayıcısına gir
→ ikisini de doğrula → eski secret'ı devre dışı bırak. Doğrulama giriş
yapmadan yapılabilir (`docs/kurulum-adimlari.md` §2.4).

### 7. Başka projenin bot token'ı açıkta — Orta, sizde

BotFather sohbet geçmişinde `Etkinliktarih21_bot` token'ı düz metin olarak
duruyor ve Telegram Web ekran görüntüleri üzerinden sohbet kaydına düştü. Bu
projeyle ilgisi yok; bot hâlâ kullanılıyorsa BotFather'da `/revoke` ile
yenilenmeli.

### 8. Geliştirme bağımlılığı uyarısı — Düşük, kabul

`npm audit`: 4 orta seviye bulgu, hepsi `drizzle-kit` → `@esbuild-kit` →
`esbuild` zincirinde (GHSA-67mh-4wv8-2f99, esbuild geliştirme sunucusu). Bu,
yalnızca migration üretirken kullanılan bir geliştirme aracı; üretimde
çalışan kodda yok ve esbuild geliştirme sunucusu hiç başlatılmıyor. npm'in
önerdiği "düzeltme" drizzle-kit'i eski bir majör sürüme düşürmek; bu yüzden
uygulanmadı. drizzle-kit güncellendiğinde yeniden bakılmalı.

## Kalan riskler ve öneriler

- **Tarayıcı kanalında DNS rebinding** (bkz. bulgu 1). Düz isteklerde
  kapatıldı; Chromium'da bağlantı anı kontrolü yok.
- **Süreç içi istek sınırlayıcı.** Birden fazla API örneğinde etkin sınır
  katlanır. Bu tasarım gereği; hiçbir şey yalnızca bu sınıra güvenmiyor.
- **İstem enjeksiyonu.** Kurum metinleri modele gidiyor. Özetler birebir
  alıntı doğrulamasından ve avukat onayından geçmeden gönderilemiyor; modelin
  hiçbir aracı yok.
- **`app` şemasındaki fonksiyonlar.** Varsayılan olarak `PUBLIC`'e EXECUTE
  yetkisi var. Şemayı kullanma izni olmadığı için bugün erişilemiyor.
  Sertleştirme olarak `REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC`
  ve gerekenlerin `mr_app`'e açıkça verilmesi öneriliyor.
- **Canlıya çıkarken:**
  - `TRUST_PROXY=true` yalnızca tek bir vekil varsa açılmalı.
  - Panel bağlanırken CORS yalnızca panelin kökenine açılmalı, asla `*`.
  - Yeni `TOKEN_ENCRYPTION_KEY` üretilip yedeklenmeli.
  - Supabase ücretli plana geçilmeli; ücretsiz planda duraklatılan projede
    zamanlayıcı durur.

## Dinamik test sonuçları (yerel API, 127.0.0.1)

17/17 geçti:
- Güvenlik başlıkları
- Token'sız istek → 401
- `alg:none` token reddi
- Rastgele sırla imzalanmış HS256 token reddi
- 64 KB üstü gövde → 413
- Bozuk JSON → 400
- Bozuk kodlamalı abonelik yolu → 404
- Abonelik GET yalnızca form gösteriyor
- Bilinmeyen token da aynı cevabı alıyor (kâhin yok)
- Abonelik sayfasına betik enjeksiyonu yok
- `Retry-After` başlığı
- İstek sınırı devrede ve sahte `X-Forwarded-For` ile aşılamıyor (31. istekte 429)
- Başka kökenlere CORS izni yok
- Eski OAuth dönüş yolu kaldırıldı
- Geçersiz `state` ile dönüş hata sayfasına gidiyor
- Bilinmeyen/traversal yol → 404
- Hata cevapları ayrıntı içermiyor

## Ek: Kontrol listesi incelemesi (aynı gün, `482a76e`)

Denetimden sonra 10 maddelik güvenlik kontrol listesi kodun tamamına uygulandı.

| Madde | Sonuç |
|---|---|
| Sırlar | ✅ Kodda ve git geçmişinde sır yok; `.env*` git dışında; ortam değişkenleri zod ile doğrulanıyor |
| Girdi doğrulama | ⚠️ → ✅ Taslak, müvekkil ve KVKK uçları elle kontrol yapıyordu; bozuk girdi 500 veriyordu. Artık zod ile doğrulanıyor |
| SQL enjeksiyonu | ✅ Tüm sorgular parametreli (drizzle `sql` şablonu); `sql.unsafe` yalnızca depodaki migration dosyalarını çalıştırıyor |
| Kimlik ve yetki | ✅ Rol kontrolü tüm hassas işlemlerde var; RLS açık. Asistanın taslak düzenleyip alıcı listesini değiştirebilmesi bilinçli bir tasarım; onay yalnızca avukat ve sahipte |
| XSS | ✅ API tarafı sağlam. ⚠️ → ✅ Site ve panelde güvenlik başlığı yoktu, eklendi |
| CSRF | ✅ Uygulanamaz: API çerez değil `Authorization` başlığı kullanıyor; abonelik POST'u gizli token istiyor; OAuth `state` ile korunuyor |
| İstek sınırı | ⚠️ → ✅ Posta kutusu bağlantısını kesme ucunda sınır yoktu, eklendi. Sınır IP bazlı; kullanıcı bazlı sınır yok (bkz. öneriler) |
| Hassas veri | ⚠️ → ✅ Kayıtlara tam istek adresi yazılıyordu (abonelik token'ı, OAuth kodu); artık maskeleniyor. Hata cevapları genel |
| Blokzincir | Kapsam dışı |
| Bağımlılıklar | ✅ Kilit dosyası commit'li; 4 orta seviye uyarı yalnızca geliştirme aracında. ⚠️ → ✅ Dependabot eklendi (GitHub'a push edilince devreye girer) |

**Panel bağlanırken dikkat edilecekler:**

- **Token saklama:** Supabase JS oturumu varsayılan olarak `localStorage`'da
  tutar; XSS ile çalınabilir. Panel gerçek API'ye bağlanırken oturum çerezle
  (`@supabase/ssr`) taşınmalı ve sıkı bir CSP (istek başına nonce ile
  `script-src`) eklenmeli.
- **CSRF:** Oturum çereze taşınırsa durum değiştiren isteklere CSRF koruması
  (SameSite + token) gerekir.
- **Kullanıcı bazlı istek sınırı:** Süreç içi IP sınırlayıcıya ek olarak,
  kimliği doğrulanmış kullanıcı başına sınır eklenmeli.
- **CORS:** Panel ile API farklı kökenlerdeyse CORS yalnızca panelin kökenine
  açılmalı, asla `*`.
