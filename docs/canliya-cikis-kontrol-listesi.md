# Canlıya Çıkış Kontrol Listesi

Geliştirme ortamında çalışan ama üretimde **sessizce** bozulan şeylerin listesi.
Buradaki maddelerin çoğu unutulduğunda hata vermez — sadece çalışmaz.

Son güncelleme: 2026-09-22.

---

## 0. Önce bunlar — yoksa ürün açılmaz

Aşağıdaki dört madde "iyi olur" değil, **kapı**. Biri eksikse ilk müşteri giriş
yapar ve hiçbir şey göremez.

| # | Yapılacak | Neden bu kadar kritik |
|---|---|---|
| 0.1 | **Alan adı alınmalı** (`mevzudar.com`) ve DNS'i yönetiliyor olmalı | Aşağıdaki maddelerin çoğu buna bağlı: `PUBLIC_BASE_URL`, ret linki, hukuki metinlerin adresi, `CRAWLER_INFO_URL`, SPF/DKIM/DMARC, davet bağlantısı |
| 0.2 | `AUTH_JWT_SECRET` üretilmiş (`openssl rand -base64 48`) ve **parola yöneticisinde** | Boşsa bütün ürün uçları 501 döner. Bu anahtarı eline geçiren herkes herhangi bir büronun herhangi bir kullanıcısı adına jeton üretebilir; değiştirmek bütün oturumları kapatır (veri kaybı yok) |
| 0.3 | `DATABASE_URL_APP` dolu ve `mr_app` rolüne bakıyor | Boş kalırsa `createDatabase` sessizce owner bağlantısına düşer, owner'da `BYPASSRLS` var ve **bütün kiracı izolasyonu etkisiz** olur. `apps/api` açılışta bunu kontrol edip üretimde başlamayı reddeder — yani hata verir, ama açılmaz |
| 0.4 | `TOKEN_ENCRYPTION_KEY` üretilmiş ve **yedeklenmiş** | Kaybolursa kayıtlı SMTP şifreleri bir daha çözülemez ve her büronun posta kutusunu yeniden bağlaması gerekir |

---

## 1. Giriş ve posta kutusu

25 Eylül 2026'da bu bölüm kısaldı. Giriş Google'dan alındı ve büroların posta
kutusu OAuth'tan SMTP'ye taşındı; birlikte, üretime çıkarken yapılacak sekiz
sağlayıcı işi ortadan kalktı: Google Cloud projesi, onay ekranı, "Testing → In
production", doğrulama başvurusu, Azure uygulama kaydı, yayımcı doğrulaması,
istemci gizli dizisinin son kullanma tarihi ve iki ayrı redirect URI.

Kalan tek liste bu:

| # | Yapılacak | Not |
|---|---|---|
| 1.1 | `AUTH_JWT_SECRET` üretimde **farklı** olsun | Geliştirme anahtarıyla aynıysa, geliştirme ortamında üretilen bir jeton üretimde geçerlidir |
| 1.2 | `PUBLIC_BASE_URL` üretim adresi | Abonelikten çıkma bağlantısı, hukuki metinlerin adresi ve bildirim e-postalarındaki bağlantılar buradan üretiliyor |
| 1.3 | `TOKEN_ENCRYPTION_KEY` yedeklenmiş | Büroların SMTP şifreleri bununla mühürlü (0.4) |
| 1.4 | İlk büro bağlandıktan sonra bir deneme gönderimi yapıldı | Bağlantı kaydedilirken deneniyor, ama bir de gerçek bir ileti gönderip SPF/DKIM/DMARC üçünün de PASS olduğunu gör: `docs/bildirim-e-postasi-kurulumu.md` bunun nasıl okunacağını anlatıyor |

> **Sağlayıcı tuzakları koda taşındı.** Google'ın uygulama şifresi, Microsoft
> 365'in posta kutusu başına açılan SMTP AUTH'u, Yandex'in istemci erişimi
> ayarı — hepsi `apps/web/lib/mailbox-guides.ts` içinde adım adım ve büro
> adresini yazdığı anda panelde yazıyor. Burada tekrarlanmıyor: aynı cümlenin
> iki yerde durması, birinin eskimesi demektir.

| # | Yapılacak | Not |
|---|---|---|
| 1.5 | **Microsoft 365 takvimi izleniyor** | Şifreyle SMTP 2026 sonuna kadar çalışır, sonra varsayılan kapalı gelir; kesin kaldırma tarihi 2027'nin ikinci yarısında duyurulacak. O gün Microsoft 365 büroları için OAuth gerekir — kırmızı çizgi #7'nin "geri dönülmez" kararı yeniden konuşulmalı. Outlook.com/Hotmail kişisel hesaplar **bugün** bağlanamıyor; pencere bunu söylüyor |
| 1.6 | Videolu anlatım güncel | `apps/web/public/videolar/posta-kutusu-baglama.mp4`, bağlama penceresinin ekranlarından çekildi. Pencerenin adımları değişirse video eskir: depo dışındaki `mevzudar-tanitim` projesinde `npm run rehber:audio && npm run rehber:render` |

---

## 1T. Uyum takvimi

| # | Yapılacak | Not |
|---|---|---|
| 1T.1 | Site `API_ORIGIN` ile çalışıyorsa `/takvim/ics/:token` API'ye yönlendiriliyor mu, dene | Abonelik adresi sitenin alan adıyla verilir (`PUBLIC_BASE_URL/takvim/ics/…`); yönlendirme yoksa Outlook ve Google aboneliği 404 alır ve bunu senkronizasyon hatası olarak gösterir |
| 1T.2 | `extract-deadlines` cron işi çalışıyor mu: `select deadlines_scanned_version, count(*) from documents where body_text is not null group by 1` | Boş sürüm kalan belge varsa iş çalışmıyor demektir; takvim sessizce eksik kalır |
| 1T.3 | `deadline-reminders` işi 06:00 UTC'de (09:00 İstanbul) çalışıyor mu | Hatırlatmalar hukukçu bildirimleriyle aynı SMTP'den çıkar; SMTP yoksa hatırlatma da yoktur |
| 1T.4 | `watched-law-notices` işi saat başı 45'te çalışıyor mu: `select * from cron.job_run_details where jobid = (select jobid from cron.job where jobname = 'watched-law-notices') order by start_time desc limit 5` | Takip listesi bu iş olmadan yalnızca bir işaretleme aracıdır; kanunun metni değişti diye kimseye haber gitmez |
| 1T.5 | En az bir üyenin `notification_preferences.notify_email` alanı dolu mu: `select count(*) from notification_preferences where notify_email is not null` | 2026-09-25'ten beri kimlik kullanıcı adıdır: üye adresini kendisi yazmazsa elimizde adres yoktur ve **hiçbir** bildirim gönderilmez. Sıfır çıkıyorsa sistem çalışıyor, kimse duymuyor demektir |


---

## 1M. Model harcaması

| # | Yapılacak | Not |
|---|---|---|
| 1M.1 | `npm run ops:status` → "Model harcaması" bölümü okunuyor mu ve eşikler makul mü | Uyarı alarm üretir, iş durmaz; kesme yalnızca bir hatanın ulaşabileceği yerde olmalı. Meşru yoğun bir ay sigortayı attırıyorsa eşik yanlış, sistem değil |
| 1M.2 | İlk gerçek haftadan sonra `select * from app.ai_spend_by_source(30)` ile kaynak başına maliyete bakıldı mı | Ölçüm: BDDK belge başına $0,23, ortalama $0,0522 — 13 katı. Pahalı olan hacim değil belge uzunluğu; batch API ve uzun belge bölme kararları bu tablodan verilir |
| 1M.3 | `mr_app` ve `postgres` rollerinde zaman aşımları duruyor mu: `select rolname, rolconfig from pg_roles where rolname in ('mr_app','postgres')` | Üçü de ayrı bir arıza: 2 dakikalık sorgu API'nin 3 bağlantısını tüketir; açık kalan transaction autovacuum'u bütün veritabanında durdurur; kilit beklemesi migration'ın arkasına bütün okuyucuları dizer (20260926160000'de ölçüldü) |

---

## 2. Crawler kimliği — kuruma verdiğimiz sözün karşılığı

Nezaket sözleşmesi, kurumların bizi tanıyıp ulaşabilmesine dayanıyor. Bu maddeler
eksikse crawler dürüst değil, sadece dürüst görünüyor demektir.

| # | Yapılacak | Not |
|---|---|---|
| 2.1 | `CRAWLER_INFO_URL` adresi **gerçekten yayında olmalı** | Her istekte bu adresi gönderiyoruz; açılmıyorsa kimlik iddiamız boş. **Sayfa yazıldı** (2026-09-11, `GET /bot`), ama hâlâ `https://mevzudar.com/bot`'a bakıyor ve o alan adı kayıtlı değil (madde 0.1). Alan adı alınıp API yayına girdiği anda çalışır |
| 2.2 | ~~`/bot` sayfası~~ **yazıldı** | `apps/api/src/bot-page.ts`. Sayıları elle yazılmadı: gecikme, eşzamanlılık, User-Agent ve kaynak listesi çalışan sistemden üretiliyor — hızı değiştirirsen sayfa da değişiyor. User-Agent'ı ve neden "bot" yazmadığını açıkça yayımlıyor, çünkü kimliği taşıyan başlıklar ancak istek düşürülmezse ulaşır |
| 2.2b | **IP hâlâ yazılmıyor** — sabit çıkış IP'si yok (madde 2.4) | Sayfaya olmayan bir IP yazmak, kimlik sayfasının tek işini bozar. IP sabitlendiğinde sayfaya eklenmeli |
| 2.2c | Sayfadaki söz: durdurma talebi **aynı iş günü** içinde uygulanır | Bu bir taahhüt ve madde 2.3'e bağlı: kutu izlenmiyorsa söz tutulamaz |
| 2.3 | `CRAWLER_CONTACT_EMAIL` kutusu **izlenmeli** | İtiraz gelirse görmemiz gerekiyor. Şu an `infomevzudar@gmail.com` — gerçekten posta alan bir adres. Önceki değer `bot@mevzudar.com` idi ve o alan adı kayıtlı değil: cevap yazan kuruma bounce dönerdi, yani kimlik başlığı cevapsız bir adres gösteriyordu |
| 2.4 | Sabit çıkış IP'si + ters DNS (`crawler.<alanadi>`) | Kurumun whitelist'lemesi için |
| 2.5 | Kurumların BİM birimlerine yazılı bildirim | Kim olduğumuz, IP, istek profili |

| 2.6 | `robots.txt` kontrolü açık ve çalışıyor | Ölçüldü 2026-09-09: her domain için günde bir kez çekiliyor, `robots_cache`'e yazılıyor, yasak yol `robots_excluded` olarak kaydedilip **alarm üretiyor**. Diğer bütün ret sebepleri kendi kendine düzelir, bu düzelmez |

---

## 2A. Kaynaklar — bugün ne çalışıyor

**26 kaynağın 22'si aktif** (ölçüldü 2026-09-19; 21'i yapısal uç, 1'i tarayıcı).
Sitenin gösterdiği liste (`apps/web/lib/catalogue.generated.ts`, 2026-09-14
dökümü) veritabanıyla kaynak kaynak aynı durumda. Aktif 22 kaynağın hepsi
ölçüm anında son 4 saat içinde başarılı istek yapmıştı; 21'i belge üretiyor,
Mevzuat Bilgi Sistemi ise `documents`'a değil `legislation_updates`'e yazar
(hangi konsolide metnin değiştiği; 16 kayıt).

Aktif olmayan dört kaynak ve nedeni:

| Kaynak | Durum | Neden |
|---|---|---|
| KAP | ⏸ duraklatıldı | Adaptör yok |
| Rekabet Kurumu | ⏸ duraklatıldı | Adaptör yok; `/tr/Rss` hata sayfası dönüyor |
| Ticaret Sicili Gazetesi | ⏸ duraklatıldı | Adaptör yok |
| SEDDK | ⛔ askıda | robots.txt kök dizini bütün ajanlara kapatıyor; kurumdan yazılı izin alınmadan açılmaz |

> **Veri robotları fazına bırakılan iki gözlem (2026-09-19):**
> 1. mevzuat.gov.tr "bugün güncellenenler" tablosu 19 Eylül sabahından beri
>    işçiye boş geliyor (parmak izi `sha256("[]")`), oysa aynı gün tek bir
>    elle istekte tabloda 18 Eylül'ün 8 kalemi vardı. Sunucular farklı cevap
>    veriyor olabilir.
> 2. Tekilleştirme anahtarı (tür, no, tertip, **tarama günü**). Sayfa önceki
>    günün listesini ertesi gün de gösterirse aynı kalemler "bugün güncellendi"
>    diye ikinci kez kaydedilir — dünkü bilgi bugünkü gibi sunulur. Henüz
>    olmadı (çift kayıt: 0); düzeltme sitenin davranışı ölçülmeden yapılırsa
>    gerçek yeni güncellemeleri bastırabilir.

---

## 3. Altyapı

| # | Yapılacak | Neden |
|---|---|---|
| 3.1 | **Supabase ücretli plana geç** | Ücretsiz katman hareketsiz projeyi duraklatır; duraklamış veritabanında `pg_cron` çalışmaz ve tüm tarama sessizce durur. **Ve ücretsiz katmanda otomatik yedek yoktur** (2026-10-06 ölçüldü: organizasyon `plan: free`) — Pro günlük yedek alır; ayrıca taşınabilirlik için kendi `pg_dump`'ımız TR'de bir yere |
| 3.1b | **Canlı veritabanı geliştirme/testten ayrı bir proje olmalı** | 2026-10-06: tek proje hem geliştirme hem test hem "canlı". Canlı testler geri alınan işlemde koşar ve iz bırakmaz, ama `e2e:panel` gerçek büro yazıp kapatır — 43 büronun 42'si kapatılmış test kaydı ve `trial_claims` kalıcı olduğundan test giriş adları deneme hakkını da tüketti. Canlıya ayrı proje açılır, migration'lar oraya ayrıca uygulanır; testler canlıya **hiç** bağlanmaz. **2026-10-07 kararı:** kullanıcı Pro'ya geçince haber verecek; o gün proje açılır, migration'lar ve mr_app kurulur, testlerin o veritabanına bağlanmasını engelleyen koruma eklenir |
| 3.1c | Bastırma/deneme tuzlarının yeri | `suppression_salt` ve `trial_mailbox_salt` özetlerle aynı veritabanında (`app_settings`). Tam bir veritabanı sızıntısında bu, "şu adres abonelikten çıkmış mı" tahminini doğrulamaya izin verir (özet geri çözülmez, aday adres denenir). Aynı sızıntıda aktif müvekkil adresleri zaten düz metin olduğundan ek risk sınırlı; tuzu ortam değişkenine taşımak tetikleyicilerin özeti uygulamadan almasını gerektirir. **2026-10-07 kararı: şimdilik bırakıldı** — değişiklik gönderim kapısındaki ~10 sorguyu ve tetikleyicileri yeniden yazar, hatası abonelikten çıkmış birine e-posta gitmesidir |
| 3.2 | Sırlar `.env` yerine secret manager'da | Diskte düz metin üretimde kabul edilemez |
| 3.3 | `TOKEN_ENCRYPTION_KEY` yedeklenmiş olmalı | Kaybolursa kayıtlı bütün Gmail token'ları çözülemez |
| 3.4 | Worker konteyneri: SSH kapalı, değişmez imaj | KVKK programı §1.1 |
| 3.5 | Yedekten geri dönüş **test edilmiş** olmalı | Test edilmemiş yedek yedek değildir |
| 3.6 | Worker ve API'yi **uyumayan** bir sunucuya taşı | Ölçüldü, aşağıda |
| 3.7 | **`PAID_WORK_PAUSED` kaldırılacak** | Lansmana kadar `true` (model çağrısı yok). Canlıda `true` kalırsa hiçbir kaynak taranmaz ve ürün sessizce çalışmaz |

### Bu PC neden sunucu değil — ölçüm (2026-09-21)

Gece boyunca worker ve API açıktı; makine uyudu. Kayıttaki iz üç uyanış
gösteriyor — 00:59, 05:59, 10:31 — ve aralarında **hiçbir satır yok**
(00:00–06:00 zaten sessiz saat, ama 06:00–10:30 arası kurumların yayın
penceresidir). Her uyanış aynı biçimde başlıyor: bütün kuyruklarda aynı anda
`read_failed`, Telegram yoklamasında `fetch failed`, sonra havuz yeniden
bağlanıyor ve iş normale dönüyor.

Süreç ölmüyor, yani **nöbetçi de bir şey görmüyor**; kaybedilen şey pencere.
Uyanışta 11 saatlik zamanlama mesajları `crawl_skipped · reason: stale` ile
atılıyor (doğru davranış: 11 saat önceki karara göre tarama yapılmaz), ama o
pencerede yayımlananlar ancak bir sonraki geçişte görülüyor. 2026-09-19'daki
~10 saatlik kesinti de aynı sebepti.

Sonuç: `HEALTHCHECK_PING_URL` (ölü adam düğmesi) tek başına yetmez — süreç
canlı görünürken de pencere kaçıyor. Gereken, uyumayan bir sunucu ve arıza
durumunda devreye giren ikincisi.

---

## 4. Alarm ve gözlem

| # | Yapılacak | Neden |
|---|---|---|
| 4.1 | `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_IDS` doldurulmuş — bot 2026-09-13'te kuruldu (`@mevzudar_alarm_bot`); sohbet kimlikleri ve uçtan uca deneme: `npm run telegram:kur` / `npm run telegram:kur -- --dene` | **Tek eksik bu.** Kanal 2026-09-10'da bağlandı: iki dakikada bir açık alarmlar gönderiliyor, "Üstlendim" düğmesi okunuyor, kapanış duyuruluyor. Token boşken worker açılışta uyarı basar ve hiçbir şey göndermez — `operator_alerts` dolar, kimse duymaz |
| 4.2 | `HEALTHCHECK_PING_URL` (healthchecks.io, ücretsiz) | Sistemin tamamı ölürse içerideki hiçbir alarm bunu bildiremez. 2026-09-10'da bağlandı: worker dakikada bir, **ancak veritabanı cevap verdikten sonra** ping atıyor. Sadece "süreç ayakta" diyen bir düğme, iş okuyamayan bir worker'ı sağlıklı gösterirdi. Kontrol başarısızsa `${url}/fail` gönderiliyor — susmak da işe yarardı ama izleyicinin bekleme süresi kadar geç kalırdı |
| 4.2b | Ping aralığı, izleyicideki **grace period**'dan belirgin olarak kısa olmalı | Ping 60 sn'de bir; healthchecks.io tarafında period 1 dk / grace en az 5 dk önerilir. Grace çok kısaysa tek bir yavaş sorgu sahte alarm üretir |
| 4.3 | Alarm sohbeti Rahatsız Etmeyin'i delecek şekilde ayarlı | P1 uyandırmalı |
| 4.4 | P1 alarmı uçtan uca denenmiş | Kanalın gerçekten çalıştığını olay anında öğrenmek geç olur |
| 4.5 | **Düğme denenmiş**: alarm gelsin, "Üstlendim"e bas, tekrarın durduğunu ve diğer telefona "X üstlendi" düştüğünü gör | Düğmenin görünüp hiçbir şey yapmaması, kanalı susturmanın en hızlı yolu — bu ürün ilk günlerinde tam olarak öyleydi |
| 4.6 | Bot **grup sohbetine değil**, her operatörün özel sohbetine bağlı | Yalnızca `TELEGRAM_CHAT_IDS`'teki sohbetlerden gelen basışlar kabul edilir; listede olmayan sohbet sessizce reddedilir ve log'a düşer |
| 4.7 | P3 günlük özeti geliyor mu — **09:00 (TR)** | P3 kesintiye değmez, ama hiç ulaşmaması ayrı bir arızaydı: 2026-09-10'a kadar her p3 hesaplanıp tabloya yazılıyor ve **kimseye iletilmiyordu**. Sessiz bir gün mesaj üretmez; her gün "bir şey yok" diyen bir kanal duvar kâğıdına döner |
| 4.8 | healthchecks.io'da bildirim kanalı olarak **kendi Telegram entegrasyonu** (ve e-posta) seçilmiş | Alarm kanalının B planı budur. Sistem ölünce `@mevzudar_alarm_bot` da susar; haberi bizim dışımızdaki izleyici kendi botuyla yazmalı. İki yol birbirine bağlı olmamalı |
| 4.9 | `TELEGRAM_CHAT_IDS`'te **en az iki telefon** (2026-09-13: yalnız kurucu) | Tek telefon, sessize alınmış ya da şarjı bitmiş bir telefonda p1'in kaybolması demek. Ortağın sohbet kimliği: `npm run telegram:kur` |
| 4.10a | ~~Runbook adımı~~ **yapıldı 2026-09-19** (kullanıcının onayıyla, değerler .env ile birebir aynıydı): `DELETE FROM app_settings WHERE key IN ('watchdog_telegram_bot_token', 'watchdog_telegram_chat_ids');` | Nöbetçi artık Telegram'a kendisi yazmıyor (`20260919120000`), o yüzden veritabanının bot token'ına ihtiyacı kalmadı. Migration bunu bilerek silmiyor: taze bir kurulumda satırlar zaten boş, çalışan bir kurulumda ise operatörün elle girdiği gerçek bir kimlik duruyor ve onu sessizce silmek migration'ın işi değil. **Önce** aynı değerin `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_IDS`'te olduğu doğrulanmalı — iki süreç de artık oradan okuyor |
| 4.10b | Nöbetçi notu uçtan uca denenmiş: worker'ı durdur, 20 dk bekle, Telegram'a **API üzerinden** düşsün | Nöbetçinin tek varlık sebebi bu: işçi öldüğünde haber veren yol işçiden geçmemeli. `app.watchdog_run` notu `watchdog_notices`'a yazar; hem API hem worker `SKIP LOCKED` ile alır, yani işçi yokken API taşır. Denemeden bilinmez |
| 4.10 | Devre kesici alarmı canlıda bir kez görülmüş | 2026-09-14'e kadar domain 24 saat dondurulurken **alarm üretilmiyordu** (`20260914170000`). Artık art arda 5 hatada p2 geliyor, site cevap verince kapanıyor; ilk hafta `operator_alerts`'ta `circuit:` ile başlayan satırlara bakılmalı |

> **Bilinen açık:** Üstlenilen bir alarm bir daha hiç ses çıkarmaz. Bu bilinçli
> ("üstlenmenin ödülü sessizliktir"), ama üstlenip unutulan bir p1 sonsuza kadar
> sessiz kalır. Kapanış duyurusu bunu kısmen görünür kılıyor; kalıcı çözüm,
> üstlenilmiş ama saatlerdir kapanmamış bir p1'i yeniden uyandırmak.

---

## 5. Hukuki — ilk müşteriden önce

| # | Yapılacak | Dayanak |
|---|---|---|
| 5.1 | **VERBİS kaydı** — ya da muafiyetin belgelenmesi: Kurul'un 2018/87 ve 2019/387 kararlarına göre yıllık çalışan sayısı 50'den az, mali bilançosu 100 milyon TL'den az ve ana faaliyeti özel nitelikli veri işlemek olmayan veri sorumlusu kayıttan muaftır. Muafiyet bir kararla kayda geçsin | KVKK m.16 |
| 5.2 | ~~DPA şablonu~~ **yazıldı** (`/yasal/veri-isleme-sozlesmesi`); Büro'ya geçişte ve ilk müvekkil kaydında panelde "Onaylıyorum" ile alınıyor — imza gerekmiyor | Büro veri sorumlusu, biz veri işleyeniz |
| 5.3 | ~~Aydınlatma metinleri~~ **yazıldı**: `/yasal/kvkk-aydinlatma` ve büronun müvekkile vereceği `/yasal/muvekkil-aydinlatma-sablonu` — hukukçu incelemesi bekliyor (6A.3) | KVKK m.10 |
| 5.4 | **Supabase, Google (Workspace) ve seçilecek uygulama barındırıcısı** ile Kurul'un standart sözleşmesi + imzadan itibaren **5 iş günü** içinde Kurula bildirim. Anthropic/OpenAI'ye kişisel veri gitmediği için bu kapsamda değiller (2026-09-28 düzeltmesi). Yasal metinler bu aktarımın *yapıldığını* söylüyor: yapılmadan canlıya çıkılırsa metin yanlış olur | KVKK m.9/4, 7499 s.K. |
| 5.5 | Alt işleyen envanteri | Supabase, Anthropic, OpenAI, ESP, log platformu |
| 5.6 | **İYS kaydı** — ilk gönderimden önce | ETK |
| 5.7 | Saklama ve imha politikası + imha cron'u çalışır durumda | KVKK |
| 5.8 | İlk sızma testi | KVKK programı §1.3.5 |
| 5.9 | KVKK/ETK avukatından görüş | Programın §10'u |
| 5.10 | ~~Saklama süreleri metinle uyumsuz~~ **2026-09-28'de kapatıldı**: metnin söylediği her süre artık bir süpürge (`packages/db/src/retention.ts`): oturumlar, deneme kaydı, kaldırılan posta kutusu, KVKK başvuruları, hukuki metin kabulleri (10 yıl) eklendi; gönderim ve denetim kayıtları "hiç silinmez"den "3 yıldan önce asla, sonra silinir"e geçti | KVKK m.4, m.7 |
| 5.12 | Başvuru ve iletişim adresi `infomevzudar@gmail.com` bir tüketici Gmail hesabı: KVKK başvuruları Google'ın tüketici hizmetinde duruyor. Alan adıyla bir Workspace adresine taşınmalı (`lib/product.ts` CONTACT ve `apps/api/legal/*.md`) | KVKK m.12 |
| 5.13 | Şirket kurulunca `lib/company.ts` **ve** `apps/api/legal/*.md` içindeki `[doldurulacak: …]` alanları doldurulur; md değişince yeni bir `legal_version.*` migration'ı gerekir (herkes yeniden onaylar). Yetkili mahkeme alanı bilerek kaldırıldı: avukat ve avukatlık ortaklığı tacir değildir, HMK m.17 yetki sözleşmesi onları bağlamaz | Aydınlatma Tebliği m.4 |

---

## 6. Ürün

| # | Yapılacak |
|---|---|
| 6.1 | **Kendi alan adımız için SPF, DKIM ve DMARC** — koşulsuz. Aşağıya bakın. |
| 6.1a | `NOTIFY_FROM_ADDRESS` kuruldu ve o kutudan gerçek bir test maili gönderildi |
| 6.1b | **Şifre sıfırlama kodu da aynı yoldan gider** (`SMTP_URL` + `NOTIFY_FROM_ADDRESS`, işçi). İkisi boşsa kod isteyen üye hiçbir şey almaz ve tek uyarı operatör alarmıdır (`password-reset:not-configured`). Canlıda bir kez gerçek bir hesapla dene: "Şifremi unuttum" → kod gelir → şifre değişir → eski oturum düşer. Kod spam'e düşerse 6.1 eksiktir |
| 6.2 | Ret (unsubscribe) linki uçtan uca test edilmiş |
| 6.3 | Her iletide gönderen kimliği görünüyor |
| 6.4 | Kiracı izolasyonu üretim verisiyle bir kez daha doğrulanmış — `npx vitest run packages/db/src/red-lines.live.test.ts` üretim `DATABASE_URL`'i ile |
| 6.5 | Kaynakların öğrenilmiş yayın pencereleri en az 2 hafta veri toplamış |
| 6.6 | `CONTACT_EMAIL` ve `CONTACT_INSTAGRAM_URL` **izleniyor** — Partner talebi buradan geliyor |
| 6.7 | Partner talebi uçtan uca denenmiş: talep → operatör alarmı → geri dönüş |
| 6.8 | Bir davet bağlantısı gerçek bir kişiyle denenmiş (kabul, süre dolması, yanlış adres) |
| 6.9 | Paket koltuk sayıları teyit edilmiş: Solo 1 (yalnız kaydolan hukukçu, 2026-09-15), Büro 6, Partner görüşmeyle |
| 6.10 | Fiyatlandırma **kararı verilmiş**: `plans.monthly_price_minor` boş, `pricing_mode='unpriced'` — ödeme entegrasyonu (PayTR/iyzico) canlıya çıktıktan sonra yapılacak, o zamana kadar abonelikler `trialing` kalır ve kimse ücret ödemez |

## 6A. Site ve panel — 2026-09-13 ön yüz turundan kalanlar

| # | Madde | Neden |
|---|---|---|
| 6A.1 | `API_ORIGIN` web uygulamasında dolu | Site `PUBLIC_BASE_URL`'i sunduğunda `/bot`, `/abonelik/<token>` ve `/auth/google/callback` API'ye bu değerle devredilir (`apps/web/next.config.ts`). Boşken kurumun kontrol ettiği kimlik sayfası da müvekkilin tıkladığı ret linki de 404 olur |
| 6A.1b | `NEXT_PUBLIC_API_ORIGIN` web **derlemesinde** dolu (API'nin adresi, örn. `https://api.mevzudar.com`) | Operasyon panosu varsayılan API adresini buradan alır. Boşken sayfanın kendi kökenine istek atar; gerçek sitede `/operasyon` bir HTML sayfası olduğu için pano JSON yerine HTML alır ve adres elle düzeltilene kadar çalışmaz. Derleme anında gömülür: değiştirmek yeniden derleme ister |
| 6A.1c | Operasyon paneli sitenin dışında (Vercel vb.) yayınlanıyorsa API'de `OPS_ALLOWED_ORIGINS` o adresi içeriyor | 2026-09-19'dan beri API `/operasyon` yanıtını yalnızca izinli kökenlere açıyor (sitenin kendi kökeni her zaman izinli). Listede olmayan bir panel doğru anahtarla bile yanıtı okuyamaz |
| 6A.2 | `apps/web/lib/company.ts` doldurulmuş: ticari unvan, adres, MERSİS, vergi dairesi/no, KEP, telefon, yetkili mahkeme | Yasal sayfalar boş alanı sarı `[doldurulacak: …]` olarak gösteriyor. Bunlar **bizim** şirketimizin sitede yayımlaması zorunlu künye bilgileri; müşteriden alınan veri değil |
| 6A.3 | Yasal metinler hukukçudan geçmiş, `LEGAL_REVIEW.status = 'reviewed'` | Geçene kadar her yasal sayfanın başında "Taslak" notu var |
| 6A.4 | Ödeme kuruluşu seçildiğinde: kart **ve fatura** bilgileri yalnızca onun sayfasında girilir, fatura onun üzerinden kesilir | 2026-09-13 kararı: fatura bilgisi (unvan, vergi no, adres) bizde tutulmaz. Fatura yasal olarak alıcı bilgisi ister (VUK m.230); o bilgi ödeme/e-fatura sağlayıcısında durur. Sağlayıcı alt işleyenler sayfasına eklenir |
| 6A.5 | Analitik ya da reklam aracı eklenecekse: `lib/consent.ts` → `CATEGORIES`'e çerezleriyle yazılır, script `<ConsentGate>` içine alınır, `CONSENT_VERSION` artırılır | Araç izin gelmeden yüklenmez; sürüm artınca bildirim herkese yeniden sorar. Kayıtsız eklenen araç Çerez Politikası'nda da görünmez |
| 6A.6 | Panel `GET /ben`'e bağlanınca rail'deki **paket önizleme** anahtarı kalkar | Şu an panel örnek veriyle çalışıyor; anahtar Solo/Büro/Partner ekranlarını görmek için |
| 6A.7 | ~~Veri İşleyen Sözleşmesi onayı için API ucu~~ | **Kapatıldı 2026-09-25:** `POST /yasal/kabul`, üç metin için tek kütük (`legal_acceptances`). Paket değiştirme ucu (`PATCH /paket`) de var |
| 6A.8 | ~~Supabase, Google'ın gönderdiği adı `auth.users` meta verisinde tutuyor~~ | **Kapatıldı 2026-09-25:** Google girişi kaldırıldı, kimlik doğrulama bizim. `auth.users` artık kullanılmıyor; Supabase yalnızca veritabanı barındırıyor |

### 6.1 neden koşulsuz

Eskiden bu satır "Mod 2 kullanılacaksa" diyordu — yani müvekkil e-postasını biz
gönderirsek. Artık koşulsuz, çünkü **hukukçu bildirimi her pakette bizim alan
adımızdan gidiyor:** Solo'nun bağlı posta kutusu yoktur ve bildirime en çok onun
ihtiyacı vardır.

İki ayrı gönderim yolu var ve karıştırılmamalı:

| | Kimden | Kime | Kayıt gereksinimi |
|---|---|---|---|
| **Hukukçu bildirimi ve şifre sıfırlama kodu** | bizim alan adımız (`NOTIFY_FROM_ADDRESS`) | büronun kullanıcılarına | **Bizim** SPF/DKIM/DMARC |
| **Müvekkil bülteni** | büronun kendi posta kutusu (SMTP) | müvekkile | **Büronun** kayıtları; sağlayıcıyı büro seçer ve çoğu zaten DKIM imzalar |

`mevzudar.com` için üçü de kurulmadan gönderilen bildirim büyük olasılıkla
spam klasörüne düşer. Sonucu sessizdir ve en kötü şekilde ortaya çıkar: taslak
bekler, hukukçu haberdar olmaz, müvekkil mevzuat değişikliğini kaçırır ve
kimse bir hata görmez.

- **SPF** — gönderim yapan SMTP sağlayıcısını yetkilendiren TXT kaydı.
- **DKIM** — sağlayıcının verdiği anahtarla imza; alıcı taraf içeriğin
  değişmediğini doğrular.
- **DMARC** — `p=none` ile başlayın ve rapor toplayın; iki hafta temiz rapordan
  sonra `p=quarantine`. Doğrudan `p=reject` ile başlamak, bir kayıt eksikse
  kendi postanızı kendiniz engellemenizdir.

Kurulduktan sonra gerçek bir Gmail ve bir Outlook hesabına test maili gönderip
başlıklarda `spf=pass` ve `dkim=pass` görün. Kayıtların "kurulu olması" değil,
alıcı tarafın onları görmesi önemlidir.

---

## 6A. Bilerek eksik bırakılanlar

Bunlar unutulmuş değil, **karar verilmiş**. Canlıya çıkarken "eksik" diye
panikleyip aceleyle eklenmemesi için burada duruyorlar.

| Ne | Neden bilerek eksik | Ne zaman |
|---|---|---|
| **Ödeme (PayTR / iyzico)** | Fiyat kararı verilmedi ve önce ürünün canlıda çalıştığını görmek gerekiyor | Canlıya çıktıktan sonra |
| **SMTP — hukukçu bildirimi** | Yeni bir yurt dışı relay KVKK gerekçesiyle reddedilmişti. **2026-09-22 kararı:** Google Workspace (Google zaten alt işleyen). Kod, kurulum komutu ve testler hazır (§6R) | Kullanıcı `mevzudar.com` Workspace adresini alınca: `docs/bildirim-e-postasi-kurulumu.md`. O zamana kadar bildirim kodu kapalı ve **tek bir alarm** üretiyor |
| **Davet e-postası** | Davet **bağlantı** olarak üretiliyor, büro sahibi kendi kanalıyla iletiyor | SMTP kararı verildi (§6R); gönderimi henüz yazılmadı |
| **Microsoft Graph gönderici** | `EmailSender` arayüzü hazır, Gmail çalışıyor | Talep gelince |
| **Playwright kaynakları** | Yukarıdaki karar | Sen karar verince |
| **Panel ↔ API** | Panel bugün `panel-data.ts` içindeki temsili veriyle çalışıyor; hiçbir ekran API'ye bağlı değil | Ödeme kararıyla birlikte |

---

## 6D. Hesap kapatma — yazıldı, panele bağlanmadı

`DELETE /hesap` çalışıyor (2026-09-18). Son yönetici değilseniz yalnızca
bürodan ayrılırsınız; son yöneticiyseniz büro kapanır. (2026-09-22'ye kadar
**her** yönetici büroyu kapatıyordu, iki yöneticili büroda da; bkz. §6R.) Geri alma ve bekleme süresi yok, bu
yüzden onay yazılarak verilir (`{"onay": "HESABIMI KAPAT"}`). Aboneliği bitmiş
büro da çağırabilir — silme talebi ödemeye bağlanamaz (KVKK m.7).

**Silinen:** müvekkil kayıtları (yerinde anonimleştirilir), onaylanmamış
taslaklar, gönderilmiş taslakların metni, takip listesi, takvim adresleri,
kaynak seçimleri, bildirim ve gönderim ayarları, davetler, posta kutusu
bağlantısı ve mühürlü şifresi, ve başka bürosu olmayan herkesin kimliği
(giriş adı ve şifre özeti) — yani kimse o hesaba bir daha giremez.

**Kalan ve nedeni:** denetim kaydı (KVKK hesap verebilirlik, 3 yıl), gönderim
kanıtı (ETK ispat yükü büroda, 3 yıl), abonelik geçmişi (kişisel veri yok),
deneme hakkı özeti (tuzlanmış hash; deneme her posta kutusu için bir kez ve bu
hesabın silinmesinden uzun yaşamak zorunda). Büro satırı silinmez: silinmesi
`audit_log` ve `deliveries` kayıtlarını cascade ile götürür — ölçüldü.

Kalan tek iş: panelin Hesabım sayfasını bu uca bağlamak (panel ↔ API ile birlikte).

---

## 6E. Veri İşleme Sözleşmesi kabulü — yazıldı, panele bağlanmadı

`POST /ayarlar/veri-isleme-sozlesmesi` gövde `{"kabul": true}` (2026-09-19).
Yalnızca büro sahibi, yalnızca kendi adına; ikinci kabul ilk tarihi korur.

**Neden kritik:** veritabanı DPA kabul edilmeden ilk müvekkili reddeder (KVKK
m.12/2, `recipients_require_dpa`). Bu uç yazılana kadar API'de kabulü
kaydedecek hiçbir yol yoktu — yani Büro paketinin asıl sattığı şey (müvekkile
e-posta) API üzerinden hiç açılamıyordu. Paneldeki `DpaDialog`'un "Kabul
ediyorum" düğmesi bu uca bağlanmalı (panel ↔ API ile birlikte).

---

## 6F. Kim neyi yapabilir — veritabanında da (2026-09-19)

Asistan olarak, API rolüyle ve kiracı bağlamıyla denendi; aşağıdakilerin hepsi
**yapılabiliyordu**, şimdi veritabanı reddediyor (`red-lines.live.test.ts` →
"who may do what"):

- kendini sahip yapmak; yeni bir sahip üyeliği eklemek
- ikinci hesabına avukat daveti kesip kabul ederek onay yetkisi kazanmak
- posta kutusu bağlamak (gönderimi kendi kutusuna çevirmek)
- müvekkil eklemek; müvekkil silmek — ve başka büronun müvekkilini silmek
- sahibin kimliğini vererek büroyu kapatmak
- sahibin kimliğini vererek DPA'yı "kabul etmek"
- sahip olarak bile: aboneliği 2099'a uzatmak, DPA tarihini elle yazmak,
  e-postayı durdurmuş müvekkili bastırma listesinden çıkarmak

**Hâlâ yalnızca API'de duran rol kapıları** (bilinçli, düşük risk — hiçbiri
gönderim, kişisel veri yazımı ya da ödeme durumu değil): taslak reddetme,
takvim aboneliği, gönderim ayarları, öncelik kuralları, KVKK başvuru kaydı.
Bunlardan birine yeni bir yol açılırsa önce buraya bakın.

---

## 6G. Faz 1 — yayımlanan kısmın kontrolü (2026-09-19)

Herkese açık site (45 sayfa, üç dil) ve girişsiz API uçları; üretim derlemesi
üzerinde, dışarıdan bir ziyaretçi ve saldırgan gözüyle.

**Doğrulandı:** 40 sayfanın hepsi 200, kırık iç bağlantı yok; üretim modunda her
sayfada güvenlik başlıkları tam (CSP, HSTS, X-Frame-Options, nosniff,
Referrer-Policy, Permissions-Policy); üçüncü taraf betik, yazı tipi ya da
analitik yok; XSS yüzeyi yok (tek `dangerouslySetInnerHTML` sabit bir
`<noscript>` stili, URL parametreleri beyaz listeyle okunuyor). Paket
rakamları veritabanıyla birebir (5 gün deneme Solo ve Büro'da, 1 / 6 kullanıcı,
0 / 50 müvekkil, müvekkil e-postası yalnız Büro+ — **2026-10-05'ten beri 50 / 200
müvekkil ve gönderim her pakette**, `20261005150000`), 8 özet stili, 26 kaynak / 22
aktif, "veriler Frankfurt'ta" iddiası, saklama süreleri tablosu ve 180 günlük
çerez. Girişsiz API: kimliksiz ürün uçları 401, sahte JWT reddediliyor, 2 MB
gövde 413, hız sınırı 429 + `Retry-After`, hiçbir yanıt yığın izi ya da SQL
sızdırmıyor, ret bağlantısı token tahminine izin vermiyor, hatalı girişin dört
farklı sebebi tek cümleyle cevaplanıyor. Üretim bağımlılıklarında bilinen açık yok.

**Bulunup düzeltilen:**
- **Gece istekleri:** "gece 00:00–06:00 hiç istek yapmayız" sözü yalnızca
  zamanlamada uygulanıyordu; 10 günde 45 istek atılmıştı. Kural artık alan adı
  kilidinde ve robots.txt'den önce (`20260919160000`).
- **`/bot` sayfası:** "hata alırsak 24 saat tamamen bırakırız" diyordu; yarı açık
  devre kesici 30 dk sonra deniyor. Metin gerçek davranışa göre düzeltildi.
- **Alt işleyenler:** OpenAI (her belgenin sınıflandırması) listede yoktu,
  Anthropic'e sınıflandırma yazılmıştı. Düzeltildi, yasal tarih 2026-09-19.
- **`/operasyon`:** CORS her kökeni yansıtıyordu → izin listesi
  (`OPS_ALLOWED_ORIGINS`, 6A.1c); anahtarsız isteğe iç ayrıntı dönmüyor.
- **Operasyon panosu** gerçek sitede kendi kökenine istek atıp HTML alırdı →
  `NEXT_PUBLIC_API_ORIGIN` (6A.1b).
- Telegram kimlik satırları `app_settings`'ten silindi (4.10a).

**Açık kalan — karar ya da sonraki faz:**
1. **Kayıt ve giriş gerçek** (2026-09-25): `/kayit` ve `/giris` giriş adı ve
   şifre alıp API'ye gidiyor, oturum jetonu saklanıyor. **Açık kalan:** `/panel`
   hâlâ örnek veriyle çalışıyor ve herkese açık — panel ↔ API fazının işi.
   Site bu hâliyle yayına çıkarsa ziyaretçi gerçek bir hesap açar ve sahte bir
   panele girer; o faz bitmeden ya yayına alınmaz ya `/panel` kapatılır.
2. ~~**"Microsoft 365 hesabından gönderim"**~~ **Kapatıldı 2026-09-25:** posta
   kutusu SMTP'ye taşındı; Microsoft 365, Google Workspace, Yandex, Zoho, iCloud
   ve büronun kendi hostingi aynı yoldan bağlanıyor. Açılacak bir sağlayıcı
   kalmadı.
3. **Fiyat tek kaynaktan gelmiyor:** site 2.400 / 4.800 ₺ (KDV dahil)
   gösteriyor, veritabanında fiyat yok (`pricing_mode = unpriced`). Ödeme
   bağlanırken tek kaynak seçilmeli (6C). Fiyat 2026-09-20'de KDV dahil olarak
   güncellendi: Solo aylık 2.400 ₺ / yıllık 24.000 ₺, Büro aylık 4.800 ₺ /
   yıllık 48.000 ₺, Partner teklif usulü.
4. **Yeni alt işleyenler:** DPA "yeni alt işleyen eklenmeden 30 gün önce
   bildirilir" diyor. Sunucu, SMTP ve ödeme sağlayıcıları canlıya çıkıştan
   **önce** listeye yazılmalı; sonra eklenirse bürolara 30 gün önceden bildirim
   gerekir.
5. `/bot` ve ret bağlantısı `API_ORIGIN` olmadan 404 (6A.1) — sunucu fazı.
6. Instagram bağlantısı (`instagram.com/infomevzudar`) — hesabın var olduğu
   doğrulanmalı.
7. Mobil görünüm bu turda yeniden gözle doğrulanamadı (pencere küçültülemedi;
   site çerçevelenmeyi doğru şekilde reddediyor).
8. Geliştirme bağımlılığı uyarısı (drizzle-kit içindeki eski esbuild) — yalnız
   esbuild'in geliştirme sunucusunda sömürülebilir, kullanılmıyor; kabul edildi.
9. Küçükler (panel fazı): `/operasyon`'da "içeriğe geç" bağlantısının hedefi
   yok; panelde `#muvekkil-epostalari` ve `#antet` çapaları yok; panel detay
   sayfalarının kendi başlığı yok.
10. mevzuat.gov.tr gözlemleri — veri robotları fazı (§2A).

---

## 6H. Faz 2 — takip listesi (2026-09-19)

Vaat: "Takip listenize kanunu numarasıyla eklersiniz. O kanuna atıf yapan ya da
onu değiştiren her yeni düzenleme gelen kutunuzda ayrıca işaretlenir ve hiçbir
öncelik filtresi onu geri plana atamaz." Üç iddianın üçü de ayrı ayrı denendi.

**Doğrulandı:** Kural gerçekten veritabanında — `app.demoting_rule`, belge takip
edilen bir kanuna atıf yapıyorsa hiçbir kural döndürmüyor; bu hem taslak
eklenirken (tetikleyici) hem liste değişince (`reprioritise_open_drafts`) hem de
atıflar sonradan bulunduğunda (`storeLawRefs`) uygulanıyor. Gelen kutusu her
taslakta `watchedLaws` taşıyor ve "yalnızca takip ettiklerim" süzgeci var.
Kiracı ayrımı sağlam: bir büronun listesi diğerinin taslaklarını işaretlemiyor,
API rolü başka büronun listesine satır yazamıyor (RLS reddediyor). Doğrulama üç
katmanda (zod, TS, veritabanı CHECK): 0 ve 10000 reddediliyor, aynı kanun iki
kez eklenmiyor. Hepsi `watch-list.live.test.ts` ile sabitlendi (7 test).

**Bulunup düzeltilen:**
- **Mahkeme yazımı kaçıyordu.** Atıf çıkarıcı `Kanunu'nun` / `Kanun'un`
  biçimini tanımıyordu. Ölçüldü: son 141 belgede **45 atıf kaçmış**, hepsi AYM
  ve Yargıtay kararlarında — yani 2577, 4721, 6100 gibi kanunları takip eden
  büro, tam da o kanunun tartışıldığı kararda işaret görmüyordu. Düzeltildi
  (`l2`), arşiv yeniden okundu: atıf kaydı 66 → 90, 6 belge daha işaretlendi.
  Ölçüm tekrarlandı: kaçan atıf 0.
- **Konsolide metin akışı takip listesine bağlı değildi.** mevzuat.gov.tr
  "bugün hangi yürürlükteki metin değişti" diyor; bu liste tarih sırasıyla
  dönüyordu ve büronun neyi takip ettiğini bilmiyordu. Artık her satırda
  `takipte` işareti, `?takip=1` süzgeci ve aralığın `takipEttiginiz` sayısı var.
  Eşleşme yalnızca `mevzuat_tur = 1` (Kanun) satırlarında: 6698 numaralı bir
  yönetmelik, 6698 sayılı Kanun değildir.

**Dördü de yapıldı (2026-09-19, aynı gün):**
1. **Üst sınır kondu:** takip listesi en fazla 200 kanun
   (`app.enforce_watch_limit`). Pakete bağlı bir sınır değil, bir korkuluk:
   her şeyi takip etmek hiçbir şeyi takip etmemekle aynı kapıya çıkar.
2. **Kanun adı artık atfın kendi cümlesinden okunuyor** (çıkarıcı `l3`,
   `document_law_refs.name_tr`). Ekranda gösterilen ad, o kanunu en çok belgenin
   yazdığı biçim; katalogdaki 64 kanun için küratörlü ad önceliklidir. Arşiv
   yeniden okundu: 91 atfın 55'i adlı. Örnekler gerçek belgelerden — "Sermaye
   Piyasası Kanunu", "Anayasa Mahkemesinin Kuruluşu ve Yargılama Usulleri
   Hakkında Kanun". Hiçbir ad elle yazılmadı; yanlış ad, numaradan beterdir.
3. **Ekleme ve çıkarma denetim kaydına yazılıyor**
   (`org.watched_laws_changed`): kim, hangi kanunu, ne zaman. "6102'deki
   değişikliği neden görmedik?" sorusunun aylar sonra bir cevabı olsun diye.
4. **Konsolide metin güncellemesi takip listesinde görünüyor:** her kanun için
   son 30 günde metninin kaç kez değiştiği ve son değişiklik tarihi. Bildirimin
   **gönderilmesi** bildirim fazına kalıyor — SMTP bilinçli olarak kapalı, TR'de
   sağlayıcı seçilmedi; veri hazır, kanal hazır değil.

---

## 6I. Faz 3 — uyum takvimi (2026-09-19)

Vaat (site ve panel): "Yürürlük ve son tarihler Outlook ya da Google
Takviminize düşer; 7 gün ve 1 gün önce hatırlatılır." Her tarih onu belirleyen
cümleyle gelir, hesaplanan tarih "hesaplandı" diye işaretlidir, metin tarih
vermiyorsa tarih yoktur, model kullanılmaz.

**Doğrulandı:**
- Tarihler modelden değil metinden okunuyor; her kaydın alıntısı kaynağın
  birebir dilimi (testli). Hesaplanan tarih hem panelde (`hesaplandi`) hem
  ICS'te ("süre hesabını teyit edin") işaretli.
- Takvim bir birleştirme: büronun taslağı olan belgenin tarihleri. Atılan
  taslağın tarihleri çıkıyor; taslak büro × belge başına tek, çift satır yok.
- ICS (RFC 5545): satır katlama UTF-8 baytıyla ve Türkçe harfi bölmeden,
  kaçış, kararlı UID, tüm gün etkinliği — bayt bayt testli.
- Abonelik adresi: 32 rastgele bayt, yalnızca SHA-256 özeti tutuluyor, bir kez
  gösteriliyor, yenisi eskisini geçersiz kılıyor, bilinmeyen ya da bozuk adres
  404 (çalışan API'de denendi), `Cache-Control: private`, `noindex`, hız sınırı
  var; asistan adres oluşturamıyor.
- Hatırlatma: kişi başına günde tek e-posta; aynı tarih için ikinci kez gitmez
  (okuyucu satırları yeniden yazsa bile); bildirimi kapatan ve büroda olmayan
  almaz.

**Bulunup düzeltilen:**
1. **Belgenin anlattığı tarih, koyduğu tarih sanılıyordu** (okuyucu `d2`).
   Ölçüldü: takvimdeki 34 kaydın 9'u yanlıştı, 1 doğru tarih eksikti —
   - Yargıtay HGK kararlarında oylama günleri (18.06, 01.07) ve karardan önce
     yürürlüğe girmiş bir hüküm "Yürürlük" olarak takvimdeydi (2 karar × 3).
   - SPK yaptırım tablosundaki "görevi 23.01.2026 tarihine kadar devam
     ettirmesi" (bültenden 6 ay önce) "Son tarih" olmuştu.
   - GİB sirkülerinde süresi **uzatılan** eski tarih (31/7), yeni tarihin
     (31/8) yanında son tarih olarak duruyordu — sirkülerin söylediğinin tersi.
   - SGK usul ve esaslarında kaldırılan eski metnin 2024 tarihi "Yürürlük"
     olmuştu; asıl yürürlük ("yayımı tarihi itibari ile") okunmamıştı.

   Kural artık dil bilgisinde: tarih, onu yürürlüğe koyan fiile bağlanmalı
   ("tarihinde yürürlüğe girer" ya da "…tarihinde, diğer hükümleri …" listesi);
   araya fiil giriyorsa ("tarihinde yapılan oylamada") başka bir olayın
   tarihidir. Yayımdan önce geçmiş bir gün, geriye yürüme açıkça yazılmadıkça
   ("tarihinden geçerli olmak üzere") anlatılan tarihtir. Uzatan cümlede
   "…tarihine kadar … gereken" eski yükümlülüktür. Ayrıca bentli yürürlük
   maddesi ("a) … 1/1/2027 tarihinde, b) diğer hükümleri yayımı tarihinde,
   yürürlüğe girer") artık okunuyor — ertelenmiş tarih takvimin en değerli
   satırı ve kaçıyordu (BDDK kaldıraç taslağının düzeninde görüldü). Gerçek
   belgelerle karşılaştırıldı: 25 kayıt aynen kaldı, 9 yanlış çıktı, 1 eksik
   eklendi (34 → 26).
2. **Arşivlenmiş belge düzeltmeyi alamıyordu.** Gövdesi silinen belgenin takvim
   satırı alıntısıyla kalıyor, ama okuyucu değişince okunacak metin yok. Artık
   saklanan cümleler yeniden okunuyor; yeni okuyucunun bulmadığı satır
   takvimden çıkıyor (`stillFound`). İlk çalıştırma: 4 arşivli belge, 3 yanlış
   satır.
3. **Bürodan çıkarılan avukat takvimi görmeye devam ediyordu.** Abonelik adresi
   oturum istemeyen bir kimlik bilgisi ve onu oluşturan kişi bürodan çıksa da
   çalışıyordu. Artık adres, oluşturan kişi büroda sahip ya da avukat olduğu
   sürece cevap veriyor; çıkarılınca, asistana indirilince ya da silinince 404,
   panel "abonelik yok" gösteriyor (`20260919210000`, okuma anında kontrol,
   canlı testle sabit).
4. **Takvim uyarıları gece yarısı çalıyordu.** Tüm gün etkinliğinde `-P1D`
   önceki günün 00:00'ı demek; artık 09:00 (`-PT15H`, `-P6DT15H`).
5. **Resmî Gazete PDF'lerinin 15'inden 13'ünün başlığı bozuktu** (kontrol
   karakterleri: başlık fontunda Unicode eşlemesi yok; biri de
   "Cumhurbaşkanlığından:"). Takvimde, panelde ve özet isteminde bu görünüyordu;
   sayı numarası da boştu. Artık PDF'in başlığı ve sayı numarası Gazete'nin
   kendi fihristinden alınıyor; okunamayan satır başlık sayılmıyor. Mevcut 14
   kayıt fihristten onarıldı (nezaket katmanından geçen 4 istek).
6. **Panel metni:** "her takvimde 7 ve 1 gün önce hatırlatma" Google için doğru
   değildi (Google, abone olunan takvimin uyarılarını kullanmaz). Düzeltildi;
   Google adımına "hatırlatmalar e-postayla gelir" eklendi.

**Açık kalan:**
- **"7 ve 1 gün önce hatırlatılır" bugün tutulmuyor:** e-posta hatırlatması
  SMTP'ye bağlı, SMTP bilinçli kapalı → bildirim fazı. ICS uyarısı Outlook ve
  Apple'da çalar, Google'da çalmaz.
- Ticaret Bakanlığı duyurularında yayın tarihi yok (liste tarih vermiyor,
  detay sayfası veriyor); yayımdan önceki tarih kuralı orada uygulanamıyor →
  veri robotları fazı.
- BDDK'da tarihsiz 6 belgenin 4'ü taslak (doğru: taslak yayımlanmamıştır), 2'si
  ilk canlı geçişten kalma, başlığında "(15.02.2024 – 10849)" öneki duran eski
  kararlar (sonraki kayıtlar temiz) → veri robotları fazı.
- Takvim bugün kimsede görünmüyor: veritabanında taslak yok, panel ↔ API
  bağlantısı bekleniyor.

---

## 6J. Faz 4 — haftalık derleme (2026-09-19)

İki ayrı vaat var, ikisi de kontrol edildi:

1. **Müvekkil bülteni:** "Siz seçersiniz: her akşam ya da haftada bir gün
   (varsayılan cuma). Haftalık seçerseniz müvekkiliniz o haftanın onaylı
   yazılarını tek bir derleme olarak alır. Kritik bir değişiklik ritmi
   beklemez, onayladığınız an gider."
2. **Web sitesi derlemesi:** "Haftanın yazıları tek bir derleme makalesi olarak
   da çıkar."

**Doğrulandı:**
- Ritim gerçekten veritabanında: `app.due_digest_bundles` her firmayı kendi
  saatinde, haftalıksa kendi gününde çağırıyor; ayar satırı hiç açılmamış firma
  varsayılanlarla (18:00, cuma) çalışıyor. Canlı testlerle sabit.
- Kritik belge ritmi beklemiyor: onay anında `immediate` paketleme kuyruğa
  giriyor ve günlük paketi engellemiyor (tekillik kuralı `is_immediate = false`
  satırlarında).
- Bir alıcıya bir paket: gruplama alıcı bazında; aynı alıcıya aynı gün ikinci
  paket veritabanınca reddediliyor.
- Rıza iki kez okunuyor: paketlerken ve gönderirken (çıkmış, silinmiş,
  bastırma listesindeki alıcı elenir), paket hakkı (`client_delivery.enabled`)
  gönderim anında yeniden sorulur, gönderim "claim" olmadan `sent` yazılamaz.
- Metin: haftalıkta konu ve giriş "bu hafta" diyor (TR/EN/DE), model çıktısı ve
  başlık HTML'e kaçışla giriyor, yalnızca http(s) bağlantı kalıyor, antetten
  sunucuda duran tek şey marka rengi.
- Panel derlemesi: hafta pazartesi–pazar ve **onay tarihine** göre; sıra
  düzenlenebilir, yazı çıkarılabilir; İngilizce/Almanca derleme ancak o
  haftanın **her** yazısının onaylı çevirisi varsa çıkıyor. Ayar ekranı
  (sıklık, gün, saat) API ile birebir.

**Bulunup düzeltilen — ikisi de sessiz arıza:**
1. **Kuyruğa yazılamadan kalan gönderim sonsuza kadar bekliyordu.** Paketleme
   önce `deliveries` satırını yazıyor, sonra gönderim mesajını kuyruğa koyuyor.
   İkisinin arasında işçi durursa (yeniden başlatma, kurulum, elektrik) ortada
   kimsenin göndermeyeceği bir mektup kalıyor: kalemleri `bundled` olduğu için
   sonraki paketleme de görmüyor, hata olmadığı için kimse duymuyor. Artık on
   dakikada bir `app.unsent_deliveries` bunları buluyor ve mesaj yeniden
   yazılıyor; ikinci kopya riski yok (`enqueue_once` + gönderim "claim"i).
2. **Onaylanmış müvekkil e-postasının gitmediğini kimse izlemiyordu.** Nöbetçi
   işçileri, kuyrukları ve tarayıcıyı kontrol ediyordu — hepsi bizim tarafımız;
   ürünün vaadi ise mektubun kendisi. İki bulgu eklendi: posta kutusu bağlıyken
   firmanın kendi ritmini çoktan geçmiş bekleyen kalemler (günlükte 36 saat,
   haftalıkta 8 gün) ve yarıda kalmış gönderimler. Posta kutusu bağlanmamış
   firma "kurulumu bitmemiş"tir, arıza değildir — bu yüzden sayılmıyor.
   (`20260919220000`, `20260919230000`; canlı testlerle sabit.)

**Açık kalan:**
- Müvekkil bülteni bizim SMTP bağlantımıza bağlı **değil**: büronun kendi posta
  kutusundan, büronun girdiği SMTP sunucusundan çıkar. Buradaki canlıya çıkış
  şartı, **gerçek bir posta kutusuyla uçtan uca bağlama ve gönderme denemesi**.
  Bağlantı kaydedilirken deneniyor (giriş kabul edilmezse kayıt yapılmıyor), ama
  o denemede ileti gönderilmiyor.
- Bir pakete girecek yazı sayısında üst sınır yok: posta kutusunu haftalar
  sonra bağlayan bir büro müvekkiline tek seferde çok uzun bir mektup
  gönderebilir. Bilinçli bırakıldı — hepsi büronun onayladığı işler.
- Panel derlemesi örnek veriyle çalışıyor (panel ↔ API bağlantısı).
- Gönderim başarısızlığı hukukçuya bildirilmiyor: kalıcı hata veritabanında
  duruyor, panelde gösterilecek — bildirim fazı.

---

## 6K. Faz 5 — müvekkiller (2026-09-20)

Vaatler: "Müvekkilden e-posta adresi, segment ve sabit listelerden seçilen
profil etiketleri; adını bile tutmayız", "müvekkil verisi yapay zekâya gitmez",
"çıkana bir daha yazılmaz", "'verimi verin' ya da 'silin' derse tek tıkla",
"DPA onaylanmadan müvekkil kaydı açılamaz", "50 müvekkile kadar liste;
Excel/CSV ile toplu yükleme".

**Doğrulandı (API rolüyle, canlı şemada denendi):**
- Şemada ad, telefon, adres alanı yok; profil kapalı listelerle CHECK'li.
- DPA tetikleyicisi, paket hakkı (RLS politikası), sahip/avukat kontrolü ve
  50'lik sınır **veritabanında**: sınıra gelince mesaj net, Solo hiç ekleyemiyor.
- Abonelikten çıkış: satırı işaretliyor, bastırma listesine yazıyor, kuyruktaki
  ve paketlenmiş kalemleri iptal ediyor, denetim kaydı düşüyor — hepsi tek
  işlemde. Çıkmış müvekkil yeniden eklenemiyor; içe aktarmada da atlanıyor.
- Çıkış bağlantısı GET ile kimseyi çıkarmıyor (tarayıcı/tarayıcı-koruma önden
  açar); onay formu POST'a gidiyor. Bilinmeyen ve bilinen adres aynı sayfayı
  görüyor, yani uç bir adres sorgulama aracına dönmüyor. İletide
  `List-Unsubscribe` + tek tık başlığı var.
- Silme (KVKK): adres `silindi-…@erased.invalid` oluyor, rıza kaydı (kaynak ve
  tarih) delil olarak kalıyor, koltuk boşalıyor. Büro kapanınca **her** müvekkil
  aynı yolla siliniyor.
- Toplu yükleme sunucuda önce paket hakkını, DPA'yı, sınırı, dosya içi
  tekrarları, bastırma listesini ve çıkmışları kontrol ediyor; hiçbiri sessizce
  geçmiyor.

**Bulunup düzeltilen — üçü de yüklemede, büronun listeyi teslim ettiği tek ekran:**
1. **Dosyanın başındaki başlık satırı her şeyi bozuyordu.** "MÜVEKKİL LİSTESİ –
   2026" ve boş bir satır (bir insanın tuttuğu listenin olağan hâli) başlık
   sayılıyor, gerçek başlık veri satırına dönüyor ve **hiçbir satır**
   yüklenemiyordu. Artık sütun adını taşıyan ilk satır başlık kabul ediliyor
   (en fazla 10 satır aşağıya kadar); satır numaraları Excel'deki gibi kalıyor.
2. **"Ali Veli &lt;ali@ornek.com&gt;" reddediliyordu** — oysa Outlook/CRM
   dışa aktarımlarının olağan biçimi. Artık adres alınıyor, ad tarayıcıda
   düşürülüyor ve sunucuya hiç gitmiyor (kırmızı çizgi #6).
3. **Yalnızca adres içeren dosya baştan sona yüklenemiyordu.** Segment zorunlu
   ve bunu ürün kendiliğinden dolduramaz (kırmızı çizgi #3: kime ne gideceğini
   segment belirler). Artık önizlemede büro bir kez söyleyebiliyor: "hepsi
   yatırımcı / hepsi girişimci / ikisi de / boş kalsın". Varsayılan yok;
   söylenmedikçe hiçbir şey doldurulmuyor, adresi bozuk satır yine reddediliyor.

**Sonradan düzeltilen ikisi (2026-09-20):**
4. **Abonelikten çıkan müvekkil kontenjanda yer tutuyordu.** Paket "yazabileceği
   müvekkil" satıyor; bir daha yazılamayacak adres için koltuk tutmak, listesi
   bir yıl yaşlanmış bir büroyu yeni müvekkil eklerken tavana çarptırırdı. Artık
   `recipients_in_use` silinmişlerin yanında çıkmışları da saymıyor
   (`20260920100000`); satır delil olarak duruyor ve yeniden eklenmeyi yine
   reddediyor. Panel de aynı sayıyı gösteriyor.
5. **"Yeniden eklemek için yeni onay gerekir" mesajı olmayan bir kapıyı
   gösteriyordu.** Sitedeki söz mutlak: "çıkana bir daha yazılmaz". Ürün de
   mutlak davranıyor — bastırma listesinden sahip bile satır silemiyor. Mesaj
   artık bunu söylüyor: "Çıkan bir adres listeye geri eklenemez." Bir müvekkil
   gerçekten geri dönmek isterse bu, sitedeki sözü değiştirmeyi gerektiren bir
   ürün kararıdır. 2026-09-21'den beri veritabanı da mutlak: iptali geri alan
   güncellemeyi sahip bağlantısına bile yaptırmıyor
   (`recipients_opt_out_is_final`). Geri dönüş yolu yapılacaksa yeni onay
   kanıtıyla, tetikleyiciyi değiştiren bir migration olarak yapılır.

---

## 6L. Faz 6 — ekip ve ayarlar (2026-09-20)

Vaat: "Büro'da altı kişiye kadar ekip: asistan taslağı hazırlar ve düzenler,
onayı avukat verir. Kimin neyi, hangi alıcı listesiyle onayladığı kayıtlıdır.
Solo tek kullanıcılıdır."

**Doğrulandı (API rolüyle ölçüldü):**
- Koltuk: Büro 6, Solo 1, Partner sınırsız (`users.max`). Bekleyen davet de
  koltuk tutuyor; iptal edilen, süresi geçen ve kabul edilen tutmuyor — mesajda
  yazan "bir daveti iptal ederek yer açabilirsiniz" gerçekten öyle çalışıyor
  (6 koltuk dolu → 7. davet reddedildi → bir iptal → koltuk 5 → yeni davet
  kabul edildi).
- Davet: 32 baytlık kod, veritabanında yalnızca özeti; 7 gün geçerli; yeni davet
  eskisini iptal ediyor; zaten üye olan adrese davet çıkmıyor.
- Kabul: başka adresle, ikinci kez ve süresi geçmişken reddediliyor; üçü de
  ayrı HTTP durumu ve Türkçe mesapla dönüyor.
- **Davet bağlantısı davet edene gösteriliyor** — ekip kurmak SMTP'ye bağlı
  değil; bağlantıyı meslektaşına kendisi iletiyor.
- Rol ve çıkarma kuralları veritabanında (§6F).

**Bulunup düzeltilen:**
- **Yetkiyi veren işlemler iz bırakmıyordu.** Bir e-postanın bürodan çıkmasını
  sağlayan şey onaydır ve onayı yalnızca avukat/sahip verebilir; dolayısıyla
  birini avukat yapan işlem o yetkiyi veren işlemdir — ve hiçbir yerde
  yazmıyordu: ne davet, ne katılma, ne rol değişikliği, ne üye çıkarma.
  Büro "bu mektubu kim onayladı" sorusunu cevaplayabiliyor, "ona bu yetkiyi kim
  verdi" sorusunu cevaplayamıyordu. Dört denetim kaydı eklendi
  (`membership.invited/joined/role_changed/removed`) ve **tetikleyiciyle**
  yazılıyor, yani hangi yoldan olursa olsun (davet akışı, sahibin ekranı, büro
  kapanışı, sonra yazılacak bir yol) deftere düşüyor. Metadata'ya adres
  yazılmıyor: adres davet satırında durur ve kendi saklama süresiyle silinir.
  (`20260920110000`, `20260920120000`; canlı testle sabit.)

**Ayarlar tarafında doğrulananlar:** bildirim tercihi kişinin kendisine ait
(rol kontrolü yok, olması da gerekmiyor) ve satırı yoksa ekran dürüstçe
"gönderilmiyor" diyor; bildirim e-postası yalnızca sayı taşıyor; gönderim
ayarları ve öncelik kuralları avukat/sahip kapılı ve denetim kayıtlı; DPA,
müvekkil aydınlatma şablonu, veri sahibi başvuruları ve posta kutusu bağlama
ekranları uçlarıyla yerinde.

**Açık kalan:**
- **Kaynaklar ekranının yazma ucu yok.** `org_sources` satırlarını yalnızca
  `app.sign_up` (SECURITY DEFINER) yazıyor; API rolünün yetkisi SELECT. Panel
  bağlanırken kaynak açma/kapama için bir SECURITY DEFINER fonksiyon gerekecek,
  yoksa ekran sessizce çalışmaz görünecek. (Panel ↔ API fazı.)

---

## 6M. Baştan sona güvenlik taraması (2026-09-20)

Fazlardan bağımsız, bütün sisteme tek seferde bakıldı: dışa açık uçlar, kimlik
doğrulama, günlükler, model sınırı, paket yetkisi.

**Bulunup düzeltilen dört açık:**
1. **Takvim abonelik kodu günlüğe olduğu gibi yazılıyordu.** `/abonelik/<kod>`
   yazılırken maskelenmişti, `/takvim/ics/<kod>` maskelenmemişti — oysa ikincisi
   daha kötüsü: süresi yok, oturum istemiyor ve büronun bütün uyum takvimini
   açıyor. Bir hız sınırı reddi bile kodu günlüğe düşürmeye yetiyordu.
2. **Hata veren sorgu, parametrelerini günlüğe yazıyordu.** `String(error)`
   drizzle'da ifadenin *ve parametrelerinin* kendisidir: mükerrer müvekkil
   kaydı bir adresi, başarısız bir abonelik çıkışı kodu günlüğe yazıyordu. Daha
   kötüsü, kuyruk tüketicisinde bu metin ölü mektup alarmına giriyor ve alarm
   **Telegram'a** çıkıyor. Artık hata "ne oldu" olarak yazılıyor (veritabanı
   kodu ve reddeden kısıt, ya da hatanın adı ve ilk satırı), adresler ve uzun
   anlamsız diziler ikinci kilit olarak ayrıca siliniyor (`loggableError`).
3. **Özet isteminde büronun kendi cümleleri için iki hazır alan vardı**
   (üslup profili ve son düzenlemeler). Bugün hiçbir yer doldurmuyordu — zaten
   bu yüzden ihlal olmamış. Hukukçunun düzenlemesi bizim okumadığımız, tek bir
   müvekkil için yazılmış ve onu adıyla anabilecek bir metindir (kırmızı çizgi
   #1); üstelik özet **küresel** önbelleklenir (anahtarda büro yoktur), yani bir
   büronun cümlesi bir sonraki büroya servis edilirdi. Alanlar kaldırıldı.
4. **`SENSITIVE_KEYS` listesi yazılmış ama hiçbir günlükçüye bağlanmamıştı**;
   `email` ya da `token` adlı bir alan olduğu gibi basılıyordu. İki uygulamada
   da pino'ya bağlandı.

**Temiz çıkanlar (tekrar bakmaya gerek yok):**
- E-posta başlığına satır sonu enjeksiyonu kapalı (`sanitiseHeaderValue`).
- Tarayıcıya kullanıcıdan URL geçmiyor; özel kaynak talebi e-postayla geliyor.
- Herkese açık her uç hız sınırlı; hem API hem site her yanıtta CSP, HSTS,
  nosniff, frame-deny ve referrer başlığı veriyor; yavaş bağlantı ve eşzamanlı
  soket tavanı var.
- JWT: algoritma sabitli (asimetrik yolda HS256 kabul edilmiyor), audience,
  issuer ve 5 sn saat toleransı.
- Supabase'in kendi güvenlik danışmanı: uyarı yok. On INFO kaydı, politikası
  olmayan ama RLS açık işçi tabloları — yani herkese kapalı, bilinçli.
- KVKK dışa aktarımında kiracı kontrolü sorguda da var; operasyon jetonu
  zaman-sabit karşılaştırılıyor; operasyon panosunda büro ve müvekkil verisi yok.
- Sitede izleyici/üçüncü taraf betik yok, web uygulamasında servis anahtarı yok,
  `.env` git'te değil, depoda sır izi yok.
- Modele giden her çağrıda yalnızca kamuya açık belge metni var; çeviri makine
  özetinden yapılıyor, onaylı taslaktan değil.
- Paket değiştirme deneme süresini uzatmıyor, satılmayan paketi vermiyor,
  aboneliği API rolü yazamıyor.

---

## 6N. SEO ve GEO — arama ve yapay zekâ motorlarında görünürlük (2026-09-20)

İki dış beceri kurularak (seo-geo, seo-audit) site ölçüldü. Ölçüm yerel
sunucuda yapıldı; adres yayına alınınca aynı kontroller canlı adreste
tekrarlanmalı.

**Zaten doğru olanlar:** her sayfanın kendi başlığı, açıklaması ve canonical
adresi var; üç dilde karşılıklı `hreflang` (x-default Türkçe) hem sayfa
başlığında hem site haritasında; Open Graph ve Twitter kartları görselleriyle
birlikte; `robots.txt` herkese açık (yapay zekâ tarayıcıları dahil) ama panel
kapalı, panel ve operasyon sayfaları ayrıca `noindex`; site haritası 18 sayfayı
`lastmod`/`changefreq` ile veriyor; her sayfada tek H1, altında H2'ler; her
görselin alt metni var; güvenlik başlıkları yerinde.

**Bulunan tek büyük eksik — yapısal veri (JSON-LD) hiç yoktu.** Arama motoru
zengin sonuç için, yapay zekâ motoru ise *kimi alıntılayacağına* karar verirken
bunu okur. Eklendi (`apps/web/lib/structured-data.ts`), üç dilde ve tek bir
`@graph` içinde:
- `Organization` (künye, logo, iletişim, Instagram),
- `WebSite` (dil),
- `SoftwareApplication` — **fiyatlar dahil**: Solo 2.400 ₺, Büro 4.800 ₺,
  `valueAddedTaxIncluded: true`, Partner teklif usulü olduğu için teklifsiz,
- `FAQPage` — sayfadaki 14 sorunun kendisi.

Kural: her değer sayfanın okuduğu yerden okunur (fiyatlar `PLANS`, sorular
locale'in kendi metni). Elle yazılmış bir JSON-LD bir ay içinde sayfayla
çelişir ve sayfayla çelişen yapısal veri, hiç olmamasından kötüdür. Test bunu
sabitliyor: teklifler `PLANS` ile aynı, sorular metinle aynı, çıktıda `<`
kalmıyor (script etiketini erken kapatamaz).

**Yan bulgu:** kök `npm run lint` `apps/web`'i hiç denetlemiyordu (eslint
yapılandırması onu dışlıyor, uygulama kendi kendini denetliyor ama kimse
çalıştırmıyordu). Üç React hatası orada birikmişti; ikisi düzeltildi
(türetilmiş durumu efektle kopyalayan kalıp kaldırıldı), biri gerekçesiyle
işaretlendi. Kök komut artık ikisini birden çalıştırıyor.

**Anahtar kelime ölçümü (2026-09-20).** Sayfanın *görünen metni* sayıldı:
"Resmî Gazete" 21 kez geçiyordu, **"mevzuat takip/takibi" sıfır**, "hukuk
bürosu" sıfır, "içtihat" sıfır. Metin ürünün kendi diliyle yazılmıştı, alıcının
arama kutusuna yazdığı dille değil. Düzeltildi:
- Başlık artık kategoriyi taşıyor: "Mevzudar — Mevzuat Takip ve Resmî Gazete
  İzleme Platformu".
- Kaynaklar bölümü, altındaki listenin kanıtı olduğu yerde, bir kez o
  kelimelerle ne olduğunu söylüyor (üç dilde).
- İnsanların birebir yazdığı iki soru SSS'ye eklendi — "Mevzuat takip programı
  nedir?" ve "Resmî Gazete nasıl takip edilir?" — ki FAQPage şeması sorularını
  oradan alıyor. İlk cevap ne *olmadığımızı* da söylüyor: aranan bir arşiv değil.
- `llms.txt`: ürünün ne yaptığı, ne yapmadığı (kırmızı çizgiler) ve ne
  tuttuğu, düz metin olarak. Sayfayla aynı değerlerden üretiliyor.
Ölçüm tekrarlandı: "mevzuat takip" 0 → 3, "mevzuat takibi" 0 → 1, şemadaki soru
14 → 16.

**Rakip manzarası (arama ile ölçüldü).** Pazarı iki grup tutuyor: arşiv/içtihat
bankaları (Kazancı, Lebib Yalkın, Sinerji, MevzuatTR, Dijital Mevzuat) ve dava
takip otomasyonları. Bizim kategorimize en yakın olan Regulfy (RG, SPK, BDDK,
GİB değişikliklerini sektöre göre skorlayan uyum platformu). Yapay zekânın
"mevzuat takip programı öner" sorusuna verdiği cevaplar, bu firmaları sayan
karşılaştırma yazılarından (avukatburada, adlikolay, ovekhukuk gibi) besleniyor.

**Yapay zekâ bizi önerir mi? Bugün hayır — ve sebebi işaretleme değil.**
`mevzudar.com` aramada hiç çıkmıyor: alan adı yayında değil, hiçbir yerde
adımız geçmiyor. Yapısal veri ve llms.txt bizi *alıntılanabilir* yapar,
*bilinir* yapmaz. Sıra şu: (1) alan adını yayına al, (2) Search Console ve Bing
Webmaster doğrulaması, (3) o karşılaştırma yazılarına gerçek bilgiyle gir,
(4) LinkedIn/Instagram'da marka adıyla düzenli varlık, (5) insanların sorduğu
soruyu gerçekten cevaplayan bir-iki rehber sayfa ("mevzuat takibi nasıl
yapılır", "Resmî Gazete'yi takip etmenin yolları"), (6) ilk müşteri referansı.
Anahtar kelime doldurmak yapılmaz — GEO araştırması bunun görünürlüğü
**düşürdüğünü** ölçmüş.

### İkinci geçiş — içerik ve iç sayfalar (aynı gün)

İlk geçiş işaretlemeyi düzeltti; ikinci geçiş **cevabı olmayan sayfayı**
düzeltti. Ölçüm: 20 sayfanın tamamı tek tek çekilip başlık/açıklama uzunluğu,
H1 sayısı, JSON-LD, canonical ve gövde kelime sayısı sayıldı.

**Düzeltilen ölçüm hataları (hepsi sonuç ekranında kesilen ya da hiç okunmayan
metinlerdi):**
- `/en` açıklaması 204, `/de` 247 karakterdi (sınır ~160) — ikisi de kısaldı.
- `/kayit` 183, `/guvenlik` 168, `/yasal` 179, `/yasal/kvkk-aydinlatma` 188 →
  hepsi sınırın altına indi. `/kayit` açıklamasındaki "22 kurum" elle
  yazılmıştı; artık katalogdan okunuyor.
- `/guvenlik` başlığı yalnızca "Güvenlik"ti; kimsenin aramadığı bir kelime.
- `/kayit` ve `/yasal` hiç yapısal veri taşımıyordu → `pageJsonLd` eklendi.
- Kalan uyarı: **0/20.**

**Asıl eksik: ürünü anlatan tek bir sayfa vardı, soruyu cevaplayan hiçbiri
yoktu.** İnsanlar "mevzuat takip programı" diye değil, "mevzuat takibi nasıl
yapılır" ve "Resmî Gazete nasıl takip edilir" diye de arıyor; ana sayfa bu iki
soruya cevap veren bir sayfa değil, bir satış sayfasıdır. İki rehber yazıldı
(`apps/web/components/marketing/GuidePage.tsx` çerçevesiyle):

- **`/mevzuat-takibi`** (~1.200 kelime) — takibin kapsamı, elle takibin
  koptuğu dört yer, dört yöntemin dürüst karşılaştırması (abonelikli
  veritabanı dahil; bizim sınırımız da tabloda: *yorum yapmaz*), satın alırken
  sorulacak yedi soru.
- **`/resmi-gazete-takibi`** (~1.150 kelime) — yayın düzeni, mükerrer sayılar,
  otomatik takibin ölçülmüş tuzakları (ETag yok, her istekte değişen form
  belirteci, ek sayıların kendi fihristi), Gazete'nin tek başına neden
  yetmediği.

Her rehberin üstünde **"Kısa cevap"** bloğu var: iki cümlelik, kendi başına
ayakta duran cevap. Üretken motorlar ilk bağımsız pasajı alıntılar; cevabını
dokuzuncu paragrafta kuran sayfa başkasının birinci paragrafından özetlenir.
Sayfa altındaki SSS ile JSON-LD'deki `FAQPage` **aynı diziden** üretiliyor:
ekranda olmayan bir soruyu işaretlemede göstermek her motorda manipülasyon
sayılır.

Rehberler `lib/guides.ts`'te tek listede duruyor; site haritası, footer
("Rehber" sütunu, yalnızca Türkçe), ana sayfadaki SSS ("Uzun cevaplar") ve
`llms.txt` aynı listeyi okuyor — linklenmemiş bir sayfa yazılamıyor.

**Anahtar kelime ölçümü (kök hâlleriyle, Türkçe eklerden bağımsız):**

| Kelime | Önce | Sonra |
|---|---|---|
| "mevzuat takibi" başlık/açıklamada | yok | ana sayfa + rehber |
| "mevzuat değişikliği" | 0 | ana sayfa açıklaması + rehber |
| "hukuk bürosu/büroları" | 1 (gövdede) | açıklama, H1/H2, gövde |
| "Resmî Gazete takibi" başlıkta | yok | rehber H1 |
| "mükerrer sayı" | 4 | 21 |

Ana sayfanın açıklaması artık şu cümle: *"Hukuk büroları için mevzuat takibi:
Resmî Gazete ve kurumları her gün okur, mevzuat değişikliğini hukukçu diliyle
özetler, onayınızla müvekkilinize yazar."* — dördü de doğal bir cümlenin
içinde. Kelime doldurma yapılmadı; GEO araştırması bunun görünürlüğü
**düşürdüğünü** ölçmüş, ve hukukçu okuyucuda güveni de düşürür.

**Yapay zekâ tarayıcıları:** `robots.txt` joker kuralla herkese açık, yani
GPTBot, ClaudeBot, PerplexityBot ve Google-Extended dahil. Bu bilinçli: bir
motorun bizi önerebilmesi için önce okuyabilmesi gerekiyor. Kapatmak
istenirse tek yer `apps/web/app/robots.ts`.

**Sonraki adımlar (yayına alınca):** Google Rich Results Test ve Search Console
doğrulaması; canlı adreste `site:mevzudar.com` ile dizinlenme kontrolü; üç ayda
bir rehberlerin güncellenmesi (tarihli sayfa, güncellenmeyen sayfadan iyidir) ve
insanların sorduğu yeni sorular için yeni rehber — bugünkü iki sayfa başlangıç,
bitiş değil.

---

## 6O. Supabase şeması ve kod kalitesi taraması (2026-09-21)

Canlı veritabanına üç yoldan bakıldı: projenin kendi `db:audit`'i, Supabase'in
güvenlik **ve performans** danışmanı (§6M yalnızca güvenliğe bakmıştı) ve
katalog üzerinden elle sorular. Kodda: bağımlılık açıkları, SQL enjeksiyonu,
ölü kod (`knip`), kalite işaretleri.

**Temiz çıkanlar (tekrar bakmaya gerek yok):** 50 tablonun hepsinde birincil
anahtar var; zaman damgalarının hepsi `timestamptz`; para kolonlarında float ya
da numeric yok (tam sayı kuruş); `anon`/`authenticated` hiçbir tabloda yetki
taşımıyor ve GraphQL kurulu değil — Supabase'in REST API'si açık olsa da
okunacak bir şey yok; SECURITY DEFINER fonksiyonların hepsinde `search_path`
sabit; üretim bağımlılıklarında **0 açık**; `sql.raw` yalnızca sabit
kolon haritasından besleniyor (dil kullanıcıdan değil adresten geliyor);
Gmail token'ları AES-256-GCM, her şifrelemede yeni IV; davet ve takvim kodları
256 bit; API gövdesi akış hâlinde 64 KB'da kesiliyor (içe aktarma 1 MB, oturumla);
kodda gerçek `any` sıfır, `@ts-ignore` sıfır, TODO sıfır, beş `eslint-disable`'ın
hepsi gerekçeli.

**Düzeltilenler** (`20260921110000_what_the_audit_did_not_ask`):
1. **Yanlış gerekçeyle kabul edilmiş indeks.** `db:audit`, `drafts.summary_id`
   anahtarını "(org_id, summary_id) benzersiz indeksi kapsıyor" diye kabul
   ediyordu; o indeks 9 Eylül'de kaldırılmıştı. Özetler gerçekten siliniyor
   (saklama işi `unused_summaries`) ve her silmede `drafts` baştan sona
   taranıyordu. `drafts (summary_id, document_id)` eklendi.
2. **Benim dünkü iki fonksiyonumda `REVOKE` unutulmuştu** —
   `audit_membership_change`, `audit_invitation_issued` (SECURITY DEFINER) anon
   dahil herkese çalıştırılabilir. Tetikleyici fonksiyonu oldukları için
   doğrudan çağrılamaz, yani kapı değildi; kural gereği kapatıldı.
3. **`org_delivery_settings` `FORCE ROW LEVEL SECURITY` taşımıyordu** (24
   kiracı tablosundan tek istisna). API rolü üzerinde RLS zaten işliyordu.
4. **`app.stalled_indexes` ölüydü** — 11 Eylül'ün ilk sessizlik dedektörü,
   19 Eylül'de `silent_sources` yerini almış; API rolüne hâlâ açıktı. Kaldırıldı.

**Denetim aracına üç soru eklendi** — üç bulgu da bu yüzden kaçmıştı:
`definer-callable-by-public`, `tenant-table-rls-not-forced` ve
`stale-acceptance` (artık hiçbir şeyle eşleşmeyen kabul kaydı sessizce yok
sayılıyordu; yanlış gerekçe 12 gün böyle yaşadı). Yeni kurallar düzeltmeden
önce 9 bulgu verdi, sonra 0.

**Kodda:**
- **`PAID_WORK_PAUSED`'ın yanında bir kapı vardı:** `run-once` ve
  `run-announcements` boru hattını kuyruk yerine doğrudan çağırıyordu; anahtar
  açıkken elle çalıştırılırsa model çağrısı yapardı. İkisi de artık reddediyor.
- `demo-draft.ts` silindi: hiçbir script'e bağlı değildi, canlı veritabanına
  demo büro yazıp siliyor ve model çağırıyordu.
- Kullanılmayan bağımlılıklar kaldırıldı: `motion` (site), iki pakette boş
  `@mr/core`/`@mr/fetcher`, Supabase CLI (kilit dosyasından 296 satır).

**Bilerek bırakılanlar:**
- Geliştirme araçlarında 4 orta seviye açık — tek zincir: `drizzle-kit` içindeki
  eski `esbuild`'in *geliştirme sunucusu* açığı. O sunucu burada hiç çalışmıyor,
  üretime girmiyor; "düzeltmesi" drizzle-kit'i geriye düşürmek.
- 12 "hiç kullanılmamış indeks" (performans danışmanı): canlıya çıkmamış,
  küçük tablolu bir veritabanında planlayıcı indeks kullanmaz; ölçüm canlıdan
  sonra anlamlı.
- `ConsentGate`: bugün kullanılmıyor, ama sitede bir analiz aracı eklenirse
  çerez onayı olmadan yüklenemesin diye belgelenmiş tek yol.
- `knip`'in 19 "kullanılmayan dışa aktarım" ve 30 tip bulgusu: çoğu yalnızca
  dosya içinde ya da testte kullanılan şeylerin `export` anahtar kelimesi.

**Ölü yetki ayarları — karara bağlandı:** kullanıcı "paket yetkileri aynen
uygulanmalı, kimse paketi aşamamalı" dedi; beş anahtar ve `usage_counters`
kaldırıldı, tablo artık yalnızca uygulanan anahtarları kabul ediyor. Ayrıntı §6P.

---

## 6P. Paket, vaat vaat (2026-09-21)

Kullanıcının kuralı: **"pakette ne diyorsak aynen çalışmalı; kimse paketi
aşamamalı."** Fiyat sayfasındaki her vaat, veritabanında onu tutan şeye kadar
izlendi — iki yönde: firma ödediğinden fazlasını alabiliyor mu, ya da söylenenden
azını mı alıyor.

**Zaten tutuluyordu:** Büro'da 50. müvekkil kabul, 51. ret; iptal eden (çıkan) ve
silinen müvekkil yer tutmuyor (`recipients_in_use`, 20 Eylül); koltuk Solo 1 /
Büro 6 / Partner sınırsız; müvekkile gönderim Solo'da kapalı (kısıtlayıcı RLS +
gönderim tetikleyicileri). *2026-10-05 güncellemesi (`20261005150000`): Solo 50,
Büro 200 müvekkil; gönderim üç pakette de açık, kapıyı kapatan tek şey canlı
olmayan abonelik; denemede küçük pakete geçiş ancak büro sığıyorsa — hepsi
`package-promises.live.test.ts`'te;* deneme 5 gün, yalnızca Solo/Büro, e-posta başına bir
kez, paket değiştirmek süre uzatmıyor; deneme bitince API varsayılan olarak
kapalı — açık kalanlar yalnızca hesabı kapatmak, KVKK başvuruları, Partner
görüşmesi istemek ve posta kutusunu ayırmak.

**Kapatılan delikler** (`20260921120000_the_package_is_what_the_page_says`):
1. **Solo, kendi Gmail/Outlook hesabını bağlayabiliyordu** — sayfada Büro
   özelliği; ayrıca hiç kullanılamayacak bir gönderim yetkisini saklıyorduk.
   Artık hem akışın başında hem kayıtta reddediliyor.
2. **Silinen müvekkil sınırı aşarak geri getirilebiliyordu** — sınır yalnızca
   eklemede sayılıyordu, silme işareti güncellemeyle kaldırılabiliyordu. Artık
   listeye geri dönen her satır sayılıyor.
3. **İptal (abonelikten çıkma) geri alınabiliyordu** — sayfada "çıkana bir daha
   yazılmaz" yazıyor. Artık kesin; yeniden abone olma yolu yapıldığında kendi
   onay kanıtıyla birlikte yapılacak.
4. **50/50'deki büro, zaten listede olan bir müvekkili yeniden ekleyemiyordu** —
   vaadin eksik çalıştığı yön: bu bir düzenleme, 51. müvekkil değil.
5. **Süresi dolmuş aboneliğin sınırı "sınırsız" okunuyordu** — sınır
   fonksiyonu "hiç yetki yok" ile "bilerek sınırsız"ı aynı NULL ile söylüyordu.
   Artık yetkisiz = 0, yalnızca Partner'ın bilerek yazılmış NULL'ı sınırsız.
6. **Uygulanmayan beş yetki anahtarı, `usage_counters` ve sınırsız koltuk/müvekkil
   taşıyan emekli `provisional` paketi** kaldırıldı. Tabloya bir CHECK eklendi:
   bir sınır ancak onu uygulayan kodla aynı migration'da yazılabilir.

**Sabitleyen testler:** `package-promises.live.test.ts` her vaadi API rolüyle
deniyor (düzeltmeden önce 6 kırmızı / 5 yeşil, sonra 11 yeşil);
`apps/web/lib/plan.live.test.ts` sitedeki rakamları (koltuk, müvekkil, gönderim,
satılan/teklif edilen paketler, deneme süresi) canlı veritabanıyla karşılaştırıyor
— eski test elle kopyalanmış bir değere bakıyordu ve bir migration'ı göremezdi.

**Bilinen sınır (açık değil):** Büro'dan Solo'ya geçen büronun bağlı posta kutusu
bağlı kalıyor; gönderim tetikleyicilerde kapalı olduğu için hiçbir şey gitmez,
deneme bitince saklama işi erişimi siler.

**Risk — doğrulanmalı:** "7 ve 1 gün önce hatırlatma" bugün takvim dosyasındaki
alarmlarla taşınıyor. Google Takvim, abone olunan takvimlerdeki alarmları
dikkate almıyor olabilir; gerçek hesapla denenmeli. E-posta hatırlatması
(bildirim fazı) vaadi takvim uygulamasından bağımsız hâle getirecek.

---

## 6Q. Arıza paneli — operasyonun beyni (2026-09-21)

Kullanıcının isteği: yalnızca veri robotlarının değil, **sitenin bütün
işleyişinin** görüldüğü; arıza çıktığında onun emriyle Claude'un da çözüme
ortak olduğu bir "beyin". `/operasyon` sayfası buna dönüştü.

**Göz** — tek ekranda, en üstte tek cümlelik hüküm, altında en acili önce
sorunlar:
- Sistem: işçi ve API'nin kendi bildirdiği yapılandırma (para anahtarı, SMTP,
  Telegram, ölü adam düğmesi, Google/Microsoft), **uyku kesintileri** (işçi
  kendi donduğunu `sleep-detector.ts` ile algılıyor), veritabanı oturumları
  (15'lik havuz), boyut, son migration, güvenlik bulguları.
- Bürolar ve gönderim, **yalnızca sayı**: bürolar, deneme/ödeyen/süresi dolan,
  müvekkil sayısı, inceleme bekleyen taslak, gönderim (gönderilen, başarısız,
  takılı, kuyruk dışı), KVKK başvuruları ve yasal süre.
- Veri: kaynaklar, kuyruklar, işçiler, ölü mektuplar, maliyet (yalnızca operatör).

**El** — `npm run ops:act`: sekiz beyaz listeli müdahale (alarm kapat, kaynağı
tara/askıya al/aç, devre kesiciyi sıfırla, ölü mektubu yeniden dene, bekleyen
gönderimi süpür, nöbetçiyi çalıştır). Her biri kendi işleminde çalışır ve
`ops_interventions`'a **kim, kimin sözüyle, neye, sonuç** olarak yazılır —
reddedilen ve başarısız olan da. Liste tabloda bir CHECK: yeni bir müdahale
türü migration ister. Panelden değil terminalden çalışır, bilerek: pano tek
paylaşımlı anahtarla okunuyor ve o anahtar sızarsa alarmları kapatıp sorunları
gizleyebilmemeli.

**Hafıza ve rehber** — panelde müdahale günlüğü; her sorun türü için "ne demek,
ilk nereye bakılır, hangi müdahale" (`apps/web/lib/ops-brain.ts`).

**Devir teslim** — her sorunda **"Claude'a gönder"**: bağlamı, kanıtı, rehberi,
hazır komutları ve kuralı (önce teşhis, müdahale yalnızca onayla, para yok)
kopyalar. Kullanıcı bunu Claude Code'a yapıştırır; Claude `--as claude
--why "<kullanıcının talimatı>"` ile müdahale eder, günlükte görünür.

**Bilinçli kararlar:** panelin içinde model çağrısı yok (para harcamaz); akıl
kullanıcının kendi Claude Code oturumunda. Kiracı verisi yok (sayılar, bayraklar,
saatler).

**İlk canlı okuma (2026-09-21):** "Acil bir şey yok; 6 sorun bugün bakılmalı."
Mevzuat Bilgi Sistemi, HMB ve SGK için sessizlik alarmı (üçü de bugün 11:10'da,
para anahtarı açıldıktan hemen sonra açılmış — MBS için "3 gündür, normal aralık
~9 gün" yazıyor; eşiğin altında görünüyor, dedektör incelenmeli), tarama
kuyruğunda 3 ölü mektup, Partner test talebi, ölü adam düğmesi yok.
İlk okumada bir de **yanlış ACİL** vardı ve sebebi yeni koddu: para anahtarı
kapalıyken çeviri kuyruğu bilerek okunmuyor, ama eski nabız satırı "4 saattir
haber vermiyor" dedirtiyordu. Duraklatılmış işçi artık o rolün satırını
kaldırıyor.

**Paneli açmak:** `npm run api:dev`, `npm run worker:dev`, sitede
`/operasyon` → API adresi (yerelde `http://localhost:3000`) ve `.env`'deki
`OPS_TOKEN`.

---

## 6R. Bildirim e-postası ve hesap kapatma (2026-09-22)

### Bildirim e-postası — iskelet hazır, posta kutusu bekleniyor

**Karar:** hukukçu bildirimleri `mevzudar.com` üzerindeki bir **Google
Workspace** hesabından çıkacak. Kullanıcı adresi alınca bağlanacak. Yurt dışı
relay itirazı (§6A) burada geçerli değil: Google zaten alt işleyen ve avukatın
adresini girişte zaten görüyor. Alt işleyenler sayfası ve KVKK aydınlatma
metni güncellendi, "sağlayıcı seçildiğinde" satırı kalktı.

**Bağlamak için kalan tek iş:** `docs/bildirim-e-postasi-kurulumu.md`. Adımlar:
uygulama şifresi → `.env`'de iki satır → SPF/DKIM/DMARC →
`npm run bildirim:kur -- --dene <adres>` → başlıklarda üçü de PASS → worker'ı
yeniden başlat.

**Yazılanlar:**
- `npm run bildirim:kur`: ayarları okur, girişi dener (ileti göndermeden), sık
  yapılan hataları söyler (465/587 ile şema uyuşmazlığı, boşluklu uygulama
  şifresi, Gmail'in gönderen adresini değiştireceği durum, `localhost`'a giden
  bağlantılar). `--dene` iki gerçek şablonu işaretli örnek içerikle gönderir.
  Şifreyi yazdırmaz, veritabanına yazmaz.
- `smtp-sink.ts`: bu bilgisayarda çalışan test SMTP sunucusu. Gerçek istemci
  onunla konuşur; dışarı bir şey çıkmaz.
- `notify.live.test.ts`: veritabanından SMTP'ye uçtan uca. Gerçek sorgular
  kime gideceğini seçer, gerçek işleyici gönderir. Doğrulananlar: müvekkil
  adresi iletiye girmiyor; değişmeyen durum yeniden gönderilmiyor; yeni taslak
  yeniden bildiriliyor; günlük saat ve "kapalı" tercihi uygulanıyor; yanlış
  şifrede tek alarm açılıyor ve ileti her saat yeniden denenmiyor; 7 gün önce
  hatırlatma gidiyor ve tekrarlanmıyor.

**Bulunan ve düzeltilen dört kusur (hiçbiri sahte gönderici ile görünmüyordu):**
1. **Message-ID uydurmaydı.** Nodemailer ham iletinin başlığını okumuyor ve
   kendi ürettiği, iletide hiç bulunmayan bir kimliği döndürüyordu. Artık
   dönen kimlik iletideki kimlik.
2. **Tek tıkla abonelikten çıkma iddiası boştu.** Bildirim `List-Unsubscribe-Post`
   taşıyordu ama adres giriş gerektiren bir ayar sayfası. Gmail'in düğmesi
   "çıkarıldınız" der, iletiler gelmeye devam ederdi. Bildirimlerde artık yalnızca
   bağlantı var (müvekkil bülteninde tek tık gerçek, o değişmedi).
3. **587 portunda şifre açık metin gidebiliyordu.** STARTTLS isteğe bağlıydı;
   sunucu önermezse (ya da aradaki biri öneriyi silerse) giriş şifrelenmeden
   yapılıyordu. Artık zorunlu (`requireTLS`). Yalnızca yerel test sunucusu
   bundan muaf.
4. **"SMTP yapılandırılmamış" alarmı hiç kapanmıyordu.** 2026-09-09'dan beri
   açık. Kurulumdan sonra da açık kalırdı. Artık gönderici olan ilk geçişte,
   gönderim hatası alarmları da ilk başarılı gönderimde kendiliğinden kapanıyor.

**Hâlâ bildirim fazına bağlı olanlar (bu turda yapılmadı):** davet e-postası
(davet bugün bağlantı olarak elden iletiliyor, §6L) ve takip listesindeki
kanunun konsolide metni değiştiğinde bildirim gönderimi (§6H). İkisi de aynı
SMTP'yi kullanacak.

### Hesap kapatma — panelde düğme var, gerçekte bir şey yapmıyor

- Düğme **Ayarlar**'da değil, **Hesabım** sayfasında (`/panel/hesap`,
  sol alttaki kullanıcı menüsünden; Paket sayfası da oraya bağlanıyor).
- Panel örnek veriyle çalıştığı için düğme API'ye gitmiyor. Onay yazılıp
  basılınca "Önizleme: hesap kapatılmadı" diyor. Gerçekten çalışması
  panel ↔ API + giriş bağlantısına bağlı (§6D, §6A).
- API tarafı (`DELETE /hesap`) çalışıyor: route testi + veritabanında
  `mr_app` rolüyle canlı testler.

**Bulunan ve düzeltilen:**
1. **İki yöneticili büroda biri hesabını kapatınca bütün büro kapanıyordu.**
   `mr_app` olarak, geri alınan işlemde ölçüldü: A, B'yi yönetici yapıyor, B
   kendi hesabını kapatıyor → büro kapandı, kurucu A'nın ve asistanın
   kimlikleri silindi, abonelik iptal oldu. Artık yanında başka yönetici olan
   yönetici yalnızca ayrılıyor, büroyu yalnızca son yönetici kapatıyor. İki
   yönetici aynı anda kapatırsa yöneticisiz büro kalmaması için karar kilit
   altında veriliyor (`20260922110000`, test: `red-lines.live.test.ts` → "one of
   two owners").
2. **Panel penceresi yanlış şeyler söylüyordu:** son yöneticiye "kapatamazsınız,
   bize yazın" diyordu, oysa API büroyu kapatıyor. Silmeyi "en geç 30 gün
   içinde" diye anlatıyordu, oysa silme anında yapılıyor. Pencere artık
   veritabanının yaptığını söylüyor: son yöneticiye büronun da kapanacağını,
   neyin silinip neyin kaldığını ve ekipte kaç kişinin erişimini kaybedeceğini
   gösteriyor; büroyu devretme yolunu da gösteriyor.

---

## 6C. Ödeme geldiğinde uyulacak kurallar

Ödeme ucu yazıldığında **bu üçü ihlal edilirse paket kapısı açılır.** Şema ve
yetki tarafı hazır; yapılmaması gerekenler burada duruyor (2026-09-18 güvenlik
turu).

- **Plan ve statü istemciden alınmaz.** `POST /baslangic` yalnızca `solo|buro`
  kabul eder ve `app.sign_up` bunu bir daha doğrular. Aynı disiplin abonelik
  ucunda da geçerli: `active` yazan tek şey ödeme kuruluşunun webhook'u olmalı,
  panelden gelen bir istek değil.
- **Webhook imzalı ve idempotent olmalı.** Tablo hazır (`provider_subscription_code`,
  webhook olay tablosu): olay kimliği bir kez işlenir, ikinci teslimat yok sayılır.
- **`current_period_end` her yenilemede ileri taşınır.** `app.subscription_is_live`
  `active` için de tarihe bakar; taşınmayan bir tarih, ödeme devam etse bile
  erişimi keser — ve taşınırken statü düşmezse tersi olur.
- **Webhook `subscriptions`'a mr_app ile yazmaz.** 2026-09-19'dan beri API rolü
  bu tabloya hiç yazamaz (`20260919150000`) — ölçüldü, önceden bir UPDATE ile
  deneme 2099'a kadar aktif yapılabiliyordu. Webhook ya owner bağlantısıyla ya
  da imzayı doğrulanmış olayı alan bir SECURITY DEFINER fonksiyonla
  (`app.record_payment_event` gibi) yazar. "Çalışmıyor" diye mr_app'e yetki geri
  vermek, bu açığı geri açmaktır.

**Hız sınırı:** bugünkü sınırlayıcı süreç içi ve IP başına
(`packages/core/src/util/rate-limit.ts`). Tek API örneğinde doğru çalışır; iki
örneğe çıkıldığı gün sınır ikiye katlanır ve tek NAT arkasındaki bir büro
kendi limitini yer. İkinci örnekten **önce** paylaşımlı sayaç (veritabanı ya da
Redis) ve org başına ikinci bir kova gerekir. Proxy arkasına konursa
`trustProxy` açılmalı, yoksa bütün trafik tek IP görünür.

---

## 6B. Canlıya alır almaz — ilk 48 saat

> **Önce `npm run ops:status`.** Aşağıdaki maddelerin çoğunu tek komut okuyor:
> açık alarmlar (ve hiç gönderilip gönderilmedikleri), uçtan uca huni
> (büro → belge → taslak → onay → gönderim), kaynakların son çıktısı, son 24
> saatteki istekler, kuyruk derinlikleri, işçi kalp atışları, son taramalar.
> Kişisel veri basmaz. `!!` bir kararı bekliyor, `?` bakmaya değer demektir.
>
> Elle tablo okumak yine de yararlı — ama her gün yapılmaz, ve yapılmadığı gün
> hiçbir şey söylemez.

| # | Yapılacak | Neden hemen |
|---|---|---|
| B.1 | İlk tarama turunu **canlı log'dan** izle: `crawl_done`, `robots_fetched`, `empty_parse` | `empty_parse` görürsen bir WAF bizi engelliyor demektir; devre kesici devreye girmeden fark etmek gerekir |
| B.2 | `fetch_attempts` tablosuna bak: `http_status`, `failure_kind`, `duration_ms` | Kurumun bizi nasıl gördüğünün tek kaydı bu |
| B.3 | Kuyruk derinliğini kontrol et (`pgmq.metrics_all()`) | Worker ölürse kuyruk büyür; `enqueue_once` tekrarı engelliyor ama derinlik hâlâ ilk göstergedir |
| B.4 | Kendi hesabınla **uçtan uca bir tur at**: kayıt → taslak → düzenleme → onay | Test edilmemiş yol, çalışmayan yoldur. Zincirin veritabanı tarafı artık otomatik: `packages/db/src/end-to-end.live.test.ts` fan-out → onay → kuyruk → paketleme → talep yolunu geri alınan bir transaction içinde koşuyor. Elle tur, bunun üstündeki HTTP ve kimlik katmanı için hâlâ gerekli |
| B.5 | İkinci bir hesapla davet akışını dene | Tek kullanıcılı bir üründe rol ayrımı hiç çalışmamış olur |
| B.6 | İlk gün bir kez `operator_alerts` tablosunu da elle oku | Telegram'a düşenle tabloda duran aynı olmalı; değilse kanal değil, gönderim bozuk demektir |
| B.7 | İlk müvekkil gönderiminden **önce** İYS kaydını doğrula | ETK; gönderim sonrası kayıt geç kalmış kayıttır |
| B.8 | `npm run db:audit` üretim veritabanına karşı bir kez | Şemanın canlıdaki hâli tek gerçektir |

---

## 7. Değişmemesi gerekenler

Canlıya çıkarken "kolaylık olsun" diye gevşetilmesi teklif edilebilecek, ama
gevşetilmeyecek olanlar:

- Hukukçu onayı olmadan e-posta gönderimi **açılmaz**
- Alıntı doğrulaması **atlanmaz**
- Crawler nezaket limitleri **yükseltilmez**
- Posta kutusuna okuma yolu **açılmaz**. SMTP'nin okuma komutu yoktur ve kural bu yüzden yapısaldır; bir IMAP ya da OAuth adaptörü eklemek onu yeniden bir söze çevirir
- Kuyruk mesajlarına kişisel veri **konmaz**
- Pre-commit sır koruması `--no-verify` ile **atlanmaz**
- Uygulanmış migration'a **dokunulmaz** — yorum satırına bile. Toplu yeniden
  adlandırmalarda `packages/db/migrations/` hariç tutulur; düzeltme her zaman
  yeni bir migration'dır
- Koltuk sınırı, son yönetici koruması ve davet kontrolleri **veritabanında**
  durur; uygulamaya taşınmaz. İkisi de yarış koşuludur ve ikinci bir kod yolu
  unutur
