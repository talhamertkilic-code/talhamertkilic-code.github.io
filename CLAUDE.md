# Mevzudar — Proje Sözleşmesi

Türkiye mevzuat takibi + AI özetleme + hedefli müvekkil e-postası SaaS'ı.
Hukuk büroları için çok kiracılı (multi-tenant) backend.

Tasarım dokümanları:

- `docs/specs/2026-09-08-hedefleme-onay-gonderim-zamanlayici.md` — hedefleme,
  onay, gönderim, zamanlayıcı; paket kararı ve uygulama durumu
- `docs/specs/veri-alim-dayanikliligi.md` — yedek plan zinciri, yoklama ritmi,
  ölü adam düğmesi
- `docs/canliya-cikis-kontrol-listesi.md` — üretimde sessizce bozulacak şeyler

---

## Kırmızı Çizgiler

Bunlar tartışmaya kapalıdır. Bir değişiklik bunlardan birini ihlal ediyorsa
değişiklik yanlıştır — kural değil.

1. **Claude'a asla kişisel veri gönderilmez.** Özetleme ve sınıflandırma girdisi
   yalnızca kamuya açık mevzuat metnidir. Alıcının e-postası gönderim anında,
   bizim tarafımızda şablon değişkeni olarak eklenir.
2. **Hukukçu onayı olmadan hiçbir e-posta gönderilmez.** Onay hem metni hem
   alıcı listesini kapsar.
3. **Hiçbir özet hedefleme kontrolünden geçmeden tüm alıcılara gönderilemez.**
   Yatırımcıyı ilgilendiren yatırımcıya, girişimciyi ilgilendiren girişimciye gider.
4. **User-Agent'a bot ismi yazılmaz.** Ölçüldü: Resmî Gazete WAF'ı UA içindeki
   "Bot" ifadesini string-match edip isteği düşürüyor. Kimlik `From` ve
   `X-Crawler-Info` başlıklarında taşınır. Ayrıntı: `docs/specs/` ve `packages/fetcher`.
5. **Proxy/IP rotasyonu yapılmaz.** Sabit, ters-DNS'li tek çıkış IP'si kullanılır.
   Rotasyon kaçınmadır; kurumlarla dürüst ilişki kurma tercihimize aykırıdır.
6. **Gerekenden fazla veri tutulmaz.** Alıcıdan (müvekkil) yalnızca e-posta,
   segment, onay kaydı ve **kapalı listelerden** oluşan profil (konu, sektör,
   lisans, dil — `packages/core/src/domain/profile.ts`, veritabanında CHECK ile
   de sınırlı; serbest metin profil alanı açılmaz).

   **Kullanıcıdan e-posta da tutulmaz** (2026-09-25, `20260925101000`): kimlik bir
   giriş adı ve şifrenin geri çevrilemez özetidir; `users.email` ve
   `users.auth_subject` düşürüldü. Bildirim adresi isteğe bağlıdır ve ayrı
   yerdedir (`notification_preferences.notify_email`) — kimlik değil, teslim
   adresidir; vermeyen kullanıcıya bildirim gitmez.

   **Unutulan şifrenin iki yolu var** (2026-10-05, `20261005100000`). Bildirim
   adresi veren üye, giriş adını yazıp o adrese **8 haneli, 15 dakikalık, tek
   kullanımlık** bir kod ister; kodu **işçi** üretir, yalnızca scrypt özeti
   veritabanına yazılır, kod kuyruğa da API'ye de hiç uğramaz (kuyrukta yalnızca
   `user_id`) ve bizim `SMTP_URL`'imizden gider — büronun posta kutusundan değil.
   Hesap başına dakikada 1 / günde 5 istek, kod başına 5 yanlış deneme; yanlış
   deneme giriş kilidine ve kurtarma koduna **dokunmaz** (`20260926130000`
   dersi). İstek ucu her durumda aynı 202'yi döner: "adres yok", "isim yok" ve
   "gönderildi" dışarıdan ayırt edilemez. Adres vermeyen ya da adresine
   ulaşamayan üye için kayıtta bir kez gösterilen **kurtarma kodu** durur.
   Adres yine kimlik değildir: giriş giriş adıyla yapılır, adres yalnızca kodun
   teslim yeridir.

   **Ad tutulmaz** — ne müvekkilin, ne kullanıcının, ne büronun
   (2026-09-13, `20260913140000_no_names`).
   Telefon (`20260913150000`), adres, vergi numarası, fatura bilgisi de
   tutulmaz; ödeme ve fatura ödeme kuruluşunda kalır. İmza da tutulmaz
   (`20260914140000`): büro kimliğinden sunucuda yalnızca marka rengi durur;
   logo, büro adı ve imza (antet) kullanıcının tarayıcısında kalır ve web/Word
   dışa aktarımı orada üretilir (`apps/web/lib/letterhead.ts`). Pazarlama e-postası yok. Şemaya da başka alan eklenmez ki sonradan doldurulamasın:
   tutulmayan veri çalınamaz.
7. **Posta kutusu okunmaz.** 2026-09-25'e kadar bu bir scope listesiydi
   (`gmail.send` evet; `gmail.readonly`, `gmail.modify`, `gmail.compose`,
   `https://mail.google.com/` asla). Artık **yapısal**: büro posta kutusunu
   SMTP ile bağlıyor (`20260925102000`) ve SMTP'nin okuma komutu yoktur. Bu
   kimlik bilgisi bir gelen kutusunu açamaz çünkü protokol bunu ifade edemiyor.

   OAuth'tan çıkma gerekçesi kapsam değil erişimdi: her sağlayıcı ayrı kurulum
   ister ve kendi alan adını kendi sunucusunda barındıran büro — Türkiye'de
   yaygın — hiçbir şey bağlayamıyordu. **Geri dönülmez:** bir OAuth adaptörü
   eklemek, kaldırılan scope denetimini ve tüm sağlayıcı kurulumunu geri getirir.
8. **Kullanıcının şahsi e-Devlet/GİB kimliğiyle hiçbir sisteme giriş yapılmaz.**
   Panele giriş için de üçüncü taraf hesabı istenmez: ne Google, ne Microsoft.
   Kimlik bizimdir ve bu, kişisel verinin Türkiye'ye taşınabilmesi kuralının
   (aşağıda, Taşınabilirlik) kimliğe uygulanmış hâlidir.
9. **Kuyruk mesajları kişisel veri taşımaz, yalnızca kimlik (id) taşır.** pgmq
   mesajı silmez, **arşivler**; kuyruğa yazılan bir e-posta adresi ait olduğu
   `recipients` satırından uzun yaşar ve hem saklama politikasını hem silme
   talebini geçersiz kılar. `pgmq.send` doğrudan çağrılmaz — her zaman
   `app.enqueue()` kullanılır, o da payload'ı denetleyip reddeder. API'nin rolü
   (`mr_app`) kuyruklara hiç erişemez; yalnızca `app.enqueue_from_app()`
   üzerinden, o firmanın kendi teslim çalıştırmasını ve kendi taslağının
   çevirisini isteyebilir (20260914111000).
10. **Abonelikten çıkan müvekkilin kişisel verisi silinir.** Her müvekkil
    iletisinin altındaki bağlantı onaylandığında (`app.honour_unsubscribe`,
    `20260925105000`) çıkış kaydedilir, kuyruktakiler iptal edilir ve müvekkil
    yerinde silinir. Ayakta kalan iki şey: `deliveries` satırları (ETK ispat
    yükü, 3 yıl, içinde ad ve adres yok) ve `suppression_list`'teki **tuzlanmış
    özet** — adresin kendisi değil. Özet, aynı adresin yeniden eklenip
    yazılmasını engeller; bir yasağın, yasakladığı kişiyi saklamadan durabilmesi
    için başka yolu yoktur.

---

## Paketler

Üç kademe: **Solo**, **Büro**, **Partner** (Partner teklif usulü —
`plans.pricing_mode = 'contact'`).

Sınırı taşıyan tek bir yetki anahtarı vardır: **`client_delivery.enabled`**.
Kapalıyken büro müvekkil kaydedemez, hedefleme çalışmaz, gönderim kuyruğu
dolmaz; açıkken üçü birden açılır. Üç ayrı anahtara bölünmez — bölünmüş bir
kapının yarısı açık kalır ve bunu kimse fark etmez.

**Üç pakette de müvekkile gönderim açıktır** (2026-10-05, `20261005150000`);
paketler kişi ve müvekkil sayısında ayrılır:

| Paket | `users.max` | `recipients.max` |
|---|---|---|
| Solo | 1 (asistan yok) | 50 |
| Büro | 6 | 200 |
| Partner | sınırsız | sınırsız |

2026-10-05'e kadar Solo'da gönderim kapalıydı ("çizgi yükümlülüğün başladığı
yerden geçer"); Solo yavan kaldığı için kullanıcı kararıyla açıldı. Anahtar yine
tektir ve artık onu kapatan tek şey canlı olmayan aboneliktir. Veri İşleyen
Sözleşmesi pakete değil ilk müvekkile bağlıdır: hangi pakette olursa olsun büro
ilk müvekkilini eklerken onaylar.

Deneme sırasında küçük pakete geçiş (`app.choose_trial_plan`) büronun o paketin
kişi ve müvekkil sınırına **sığmasını** ister; sığmayan büro geçemez. Sınırlar
yalnızca bir sonraki eklemeyi reddeder — sınırın üstünde oturan bir büro kimsenin
seçmediği ve hiçbir şeyin bildirmediği bir durumdur, kapıda engellenir.

Yetkinin **tek otoritesi `app.org_has_entitlement`** SQL fonksiyonudur.
TypeScript tarafındaki kopya yalnızca ekrana ne çizileceğini bilmek içindir ve
hiçbir kararın son merci değildir: uygulamada yaşayan bir izin kontrolü, tabloya
ikinci bir yol açıldığı gün baypas edilir.

---

## Mimari Değişmezler

- **Özet küresel önbelleklenir, kiracı başına üretilmez.** `summaries` tablosu
  (belge × stil × kitle × prompt sürümü) tüm kiracılar için ortaktır. Kiracı
  düzenlediğinde copy-on-write ile `drafts` kaydı oluşur. AI maliyeti O(belge)
  olmalı, O(belge × kiracı) değil.
- **Onaylanmış taslağın metni değişmez.** Onay metni de kapsar (kırmızı çizgi
  #2): `pending_review`/`edited` dışındaki bir taslağın Türkçe, İngilizce ya da
  Almanca metnini değiştiren her UPDATE veritabanında reddedilir
  (`drafts_text_frozen_after_approval`); tek istisna saklama süresi dolan
  arşivin gövdeyi boşaltmasıdır.
- **Çeviri de küresel önbelleklenir ve yalnızca makine özetinden yapılır.**
  `summary_translations` (özet × dil × prompt sürümü; dil `en` ya da `de`) tüm
  kiracılar için ortaktır ve her pakette okunur. Hukukçunun kendi düzenlemesi
  modele **gönderilmez** — içine ne yazdığını bilmiyoruz (kırmızı çizgi #1);
  Türkçeyi düzenleyen büro, o dili okuyan müvekkil için çeviriyi de gözden
  geçirip kaydetmeden onay veremez. Onay anında o dilin metni taslağa kopyalanır.
  Yeni bir dil `TRANSLATION_COLUMNS` (`packages/db/src/drafts.ts`), dondurma
  tetikleyicisi ve `app.enqueue_from_app` birlikte değiştirilerek eklenir.
- **`packages/delivery` tek bir taşıma bilir: SMTP.** Büronun posta kutusu da,
  bizim bildirim kutumuz da aynı yerden çıkar (`smtp.ts`); ikisi yalnızca
  kimlik bilgisinin nereden geldiğiyle ayrılır — biri `email_accounts` satırı,
  diğeri `SMTP_URL`. `EmailSender` arayüzü duruyor ama çokluk için değil:
  taşıma katmanının taslak, kiracı ve paket kavramlarından habersiz kalması
  için. Bağlantı **kaydedilmeden önce denenir** (`verifySmtpConnection`);
  denenmemiş bir posta kutusu, hukukçu bir mektubu onayladıktan saatler sonra,
  işçide patlar ve o noktada beş alandan hangisinin yanlış olduğunu kimse
  söyleyemez.

  **Kendi sunucusunu işleten büro için tek istisna sertifikadır.** Türkiye'de
  paylaşımlı hosting (cPanel/Plesk) çoğu zaman büronun değil sağlayıcının adına
  düzenlenmiş bir sertifika sunar; Node bağlantıyı reddeder. Bu bürolar dışarıda
  bırakılmaz ama sessizce de kabul edilmez: `email_accounts.smtp_allow_invalid_cert`
  yalnızca **bir doğrulama denemesi sertifika yüzünden başarısız olduktan sonra**
  sorulur, varsayılanı `false`'tur, satırda ve denetim kaydında durur
  (`20260925110000`). Bağlantı yine TLS'tir; vazgeçilen tek şey karşı tarafın
  adının doğrulanmasıdır. Google, Microsoft, Yandex ya da Zoho kullanan bir
  büroya bu soru **hiç sorulmaz**.

- **Bize ait bildirimler müvekkil postasıyla aynı yoldan gitmez.** Bekleyen
  taslak, süre hatırlatması ve takip edilen kanunun değişmesi — üçü de bizden
  hukukçuya gider, `SMTP_URL` ile, ETK kapsamı dışında ve abonelikten çıkma
  jetonu olmadan. Taşıdıkları tek şey kamuya açık mevzuat bilgisi ve sayılardır;
  müvekkil adı, adresi ya da özet metni **konmaz**. Dördüncüsü şifre sıfırlama
  kodudur (`apps/worker/src/handlers/password-reset.ts`): aynı yoldan gider ve
  koddan başka hiçbir şey taşımaz — giriş adı da, büro da yazılmaz.

  Üye hakkında elimizdeki tek adres `notification_preferences.notify_email`'dir
  ve onu üye kendisi yazar (kimlik kullanıcı adıdır — kırmızı çizgi #6). Boşsa
  doğru davranış sessizliktir; "adres yok" bir hata değil, varsayılandır.

  Aynı değişikliğin iki kez duyurulmasını `watched_law_notices` (kullanıcı ×
  kanun × tarih) engeller: konsolide metnin değişmesi bize ait bir satıra
  asılamaz, çünkü `legislation_updates` küresel ve bir kanun bir haftada iki kez
  değişebilir. Bildirim **neyin değiştiğini söylemez** — o metni henüz okumadık
  ve bir kanun hakkında emin konuşmak bu ürünün affedilmez hatasıdır.

- **Boş kuyruk gittikçe daha seyrek sorulur.** Ölçüldü (2026-09-26): `pgmq.read`
  468.879 çağrıyla veritabanı zamanının **%22,9'uydu**, yanındaki kalp atışı
  469.080 yazımla %6,4 daha — neredeyse tamamı boş bir kuyruğa sorulmuş soru.
  Altı kuyruk iki saniyede bir sorunca günde 259.000 soru eder ve bu hattın işi
  dakikalarla ölçülen cron tıklarıyla gelir. Sabit bir aralık ikisini birden
  yapamaz, o yüzden aralık sabit değildir: her boş okuma beklemeyi yarısı kadar
  büyütür (`QUEUE_IDLE_MAX_MS`, tavan 30 sn), ilk mesaj tabana döndürür.
  Bedeli açıkça söylenir — en kötü ihtimalle bir mesaj tavan kadar bekler; bu
  sistemde her üretici ya bir cron tıkı ya da onaya basan bir hukukçudur.

  Aynı ölçümün ikinci bulgusu: `cron.job_run_details` 22.009 satır ve 5,3 MB'la
  30 MB'lık veritabanının **en büyük tablosuydu** — zamanlayıcının günlüğü, ürünün
  bildiği her şeyden büyük. pg_cron kendi satırlarını hiç silmez; artık saklama
  süpürgesi siliyor (`cron_job_run_details`, 14 gün).

- **Harcamanın tavanı bütçe değil sigortadır.** Model çağrılarının önünde hiçbir
  şey yoktu: `sources.daily_request_budget` istek sayar, nezaket için; para
  saymıyordu. Artık her çağrı `ai_calls`'a yazılıyor (`20260926140000`) ve iki
  eşik var — **uyarı** alarm üretir, iş durmaz; **kesme** özetlemeyi durdurur.

  İkisinin farkı tasarımın kendisidir. Ay yoğun geçti diye özetlemeyi durdurmak,
  parasını ödeyen büronun aldığı şeyi elinden almaktır ve gerekçesi onun hizmeti
  değil bizim muhasebemizdir. O yüzden kesme eşiği bütçenin olduğu yere değil,
  **yalnızca bir hatanın ulaşabileceği** yere konur: ölçülen en yoğun gün $1,37
  ve en kötü makul ay ~$200 iken günlük kesme $60, aylık $600. Meşru bir $200'lık
  ay sigortaya hiç dokunmaz. Dördü de `app_settings` satırı, dağıtım gerektirmez.

  Sigorta attığında hiçbir şey kaybolmaz: duran geçiş kalemlerini
  `index_fingerprints.unread_items` ile işaretli bırakır, sonraki geçiş baştan
  okur. Maliyetin tek doğru toplamı `ai_calls`'tır; `summaries.input_tokens` o
  satırı üreten **çağrının** kullanımıdır, satırın payı değildir.

- **Dışa bağlantı açan tek uç, adresi de portu da denetler.** `POST
  /ayarlar/posta/dene` ve `PUT /ayarlar/posta` çağıranın seçtiği host:port'a
  bağlanır ve yanıtları "dinleyen yok", "şifre yanlış", "sertifika bozuk" diye
  ayırır — yani sınırsız bırakılırsa başkasının ağını haritalayan bir tarayıcıdır,
  hem de nezaket sözleşmesinin dayandığı sabit çıkış IP'mizden (kırmızı çizgi #5).
  Port yalnızca 25/465/587/2525 olabilir; loopback, link-local (169.254.169.254
  dahil) ve özel aralıklar reddedilir; saatte 12 deneme (`RATE_LIMITS.mailboxProbe`).
  Kural `packages/delivery`'de **değil** route'ta: kütüphane ne söylenirse ona
  bağlanır, testler 127.0.0.1'deki gerçek SMTP sunucusuyla böyle koşuyor. Gevşetme
  tek bir parametre (`allowUnsafeSmtpTarget`) ve üretimde asla true değildir.

- **`packages/fetcher` hiçbir iş mantığı bilmez.** Sadece "bu URL'i nazikçe getir".
  Kaynak, kiracı, özet kavramlarından haberi yoktur.
- **`packages/ai` hiçbir kiracı bilmez.** Sadece "bu metni bu stilde özetle".
- **Kaynaklar koda gömülmez.** `sources` tablosunda veri olarak yaşar; kod tarafında
  yalnızca adaptörleri bulunur.
- `org_id` taşıyan her tablo RLS ile kiracıya kilitlidir. Servis rolü yalnızca
  worker'da ve yalnızca kiracı bağlamı açıkça set edilerek kullanılır.
- **RLS'nin açık olduğu varsayılmaz, doğrulanır.** `apps/api` açılışta
  `assertRlsIsEnforced` çağırır ve `BYPASSRLS` taşıyan bir rolle bağlıysa
  üretimde başlamayı reddeder. Env değişkeni değil, **özelliğin kendisi**
  kontrol edilir; `DATABASE_URL_APP` dolu ama süper kullanıcıya bakıyorsa da
  reddeder.

  Bu kontrol bir açığın üzerine yazıldı: `DATABASE_URL_APP` boştu,
  `createDatabase` sessizce owner bağlantısına düşüyordu, owner'da `BYPASSRLS`
  vardı ve şemadaki bütün politikalar etkisizdi. Testte bir büro diğerinin
  müvekkilini dışa aktarabildi.
- **Rol kararları da veritabanındadır, yalnızca route'ta değil.** `withTenant`
  isteği yapan kullanıcıyı da taşır (`app.current_user_id`); `memberships`,
  `invitations`, `email_accounts` (sahip) ve `recipients` (sahip/avukat)
  tetikleyiciyle korunur ve kullanıcısı verilmemiş bir mr_app yazımı
  **reddedilir** (`20260919130000`). Kimlik parametresi alan SECURITY DEFINER
  fonksiyonlar (`close_account`, `accept_dpa`, `erase_recipient`,
  `choose_trial_plan`, `raise_partner_inquiry`) istekten çağrıldığında
  parametreye değil oturumdaki kullanıcıya bakar (`app.called_by_app()`,
  `20260919150000`, `20261006100000`); bu yüzden onları çağıran kod
  `withTenant`'a kullanıcıyı da verir ve owner bağlantısından çağırmaz. Yeni
  böyle bir fonksiyon aynı korumayla yazılır. Faturalama ve KVKK durumu —
  `subscriptions`, `organizations`, `suppression_list`, `org_sources` — mr_app'e **hiç yazılamaz**; bunları yalnızca SECURITY DEFINER
  fonksiyonlar ve worker yazar. Kimlik bilgisi kolonları mr_app'e okunamaz:
  mühürlü posta kutusu şifresi, `users.password_hash`/`recovery_code_hash`
  (`20261006130000` — o güne dek aynı bürodaki meslektaş okuyabiliyordu);
  `db:audit` → `credential-readable-by-app` bunu bekler.
- **Bir kişi tek bir büroda çalışır** (`20261006110000`,
  `memberships_one_firm_per_user`). `resolve_membership` iki büro arasında
  seçim yapamaz; ikinci üyelik kimsenin kullanamadığı bir koltuktur. Davetle
  kayıt `app.register_by_invitation`'dır: kişi ve üyelik tek işlemde, büro
  kurmaz, deneme hakkı harcamaz. Büro değiştirme yapılacağı gün indeks kalkar
  ve `resolve_membership` hangi büroyu soracağını öğrenir — ondan önce değil.
  Üyelik bittiğinde (ayrılma ya da çıkarılma) bildirim adresi de silinir
  (`20261006120000`).

  Ayrım bilinçli: bağlam değişkenlerini bağlantıyı tutan belirler, dolayısıyla
  tetikleyici uygulama hatasına karşı korur (rol kontrolünü unutan bir route),
  yetki ise kendi SQL'ini çalıştırabilen birine karşı. Bu tablolara mr_app
  yazma yetkisi geri verilmez; bir şey kırıldıysa doğru yol bir SECURITY
  DEFINER fonksiyondur. Kanıtlar: `red-lines.live.test.ts` → "who may do what".
- **Silme görünür olur: her satır ne zaman ve kim tarafından kaldırıldığını
  söyler.** Kural `deletion_conventions` tablosunda yazılı (`20260925104000`) ve
  `npm run db:audit` bunu şemaya karşı doğrular: listede olmayan kiracı tablosu
  denetimden geçmez. İşareti olmayan tablo da listededir — gerekçesiyle.

  İki gerekçe özellikle kaydedilmiştir. `memberships`'te **işaret yoktur**: üyelik
  bir erişim iznidir ve kaldırılan bir izin satır olarak kalsaydı, onu görmezden
  gelmeyi unutan tek bir sorgu erişimi geri verirdi; kim ne zaman çıkarıldı
  sorusunu `audit_log` yanıtlar. `relevance_rules`'ta da yoktur: `state` alanı
  zaten aynı şeyi söylüyor ve iki alan bir soruya iki cevap verir.

  Soft delete eklemek sütun eklemek değildir. Kolon işe yaramaz; işe yarayan,
  her okuyucunun işaretli satırı görmeyi bırakmasıdır. `20260925104000` bu yüzden
  dört SQL fonksiyonunu yeniden yazar ve `20260925107000` onlardan birinin
  **eski sürümden kopyalanarak bir yetki kontrolünü düşürdüğünü** kaydeder:
  fonksiyon, onu getiren migration'dan değil, veritabanının kataloğundan
  (`pg_get_functiondef`) yeniden üretilir.

- **Hukuki metin onayı kanıttır, günlük değil.** `legal_acceptances`
  (`20260925103000`) her kabulde metnin **SHA-256 özetini** saklar; sürüm etiketi
  sonradan değiştirilebilir, özet değiştirilemez. Özeti istemci göndermez —
  sunucu, sunduğu metinden hesaplar; istemcinin seçtiği bir özet hiçbir şeyi
  kanıtlamaz. Tek yazan `app.accept_legal_document`; `mr_app` okuyabilir,
  yazamaz, tıpkı `subscriptions` ve `suppression_list` gibi.

  KVKK Aydınlatma Metni ve Kullanım Koşulları **panele girmeden önce** kişi
  başına onaylanır ve kabul edilmeden her ürün ucu 451 döner
  (`app.pending_legal_documents`). Veri İşleyen Sözleşmesi burada değildir:
  müvekkil verisine kapı tutar, panele değil — müvekkil eklemeyen büro ona hiç
  ihtiyaç duymaz, ekleyen büroya (her pakette) ilk müvekkili eklerken sorulur.

- **Panelin kimlik/hukuki onay/abonelik durumu tek okumadır: `GET /ben`.**
  2026-09-27'ye kadar bu üçü `apps/web/lib/panel-data.ts`'teki sabit örnek
  veriydi ve onay kapısı **her tam sayfa yüklemesinde sıfırlanıyordu** — API
  gerçekten kabulü kaydediyordu ama ekran hiç sormuyordu, o yüzden aynı iki
  metni kişi tekrar tekrar onaylıyormuş gibi görünüyordu. `PanelContext.tsx`
  artık açılışta `GET /ben`'i okur; ekrandaki paket, `bekleyenMetinler` ve
  onay kaydı sunucudan gelir, mock'tan değil.

  Abonelik canlılığı da aynı yerden: `app.current_context`
  (`20260927110000`) artık `app.subscription_is_live`'ı **doğrudan çağırır** —
  `authenticate()`'in her gerçek uca uyguladığı otoritenin ta kendisi — çünkü
  bir durum metni (`'trialing'`, `'past_due'`) tek başına "şu an canlı mı"
  sorusuna cevap değildir: `past_due` on dört gün canlıdır, on beşinci gün
  değildir. İki ayrı kopya bu farkı bir gün unutup birbirinden ayrışırdı; tek
  fonksiyon ayrışmayı imkânsız kılar. Panel `abonelikCanli: false` görünce
  deneme/ödeme kilidini gösterir, çocuk ekranları hiç render etmez — kilit
  ekranının altında müvekkil listesi ya da taslak kutusu asla belirmez.

  Posta kutusu 2026-10-01'de bağlandı (`/ayarlar/posta`); müvekkil listesi ve
  taslaklar hâlâ `panel-data.ts` örnek verisiyle çalışır — ayrı ve büyük bir faz
  (panel↔API).

- **Posta kutusu bir form değil, bir rehberdir.** Hukukçu SMTP'yi bilmez ve
  bilmek zorunda değildir: pencere yalnızca adresi ve bir şifreyi sorar.
  Sağlayıcıyı adresin MX kaydından biz buluruz (`detectMailProvider`,
  `POST /ayarlar/posta/saglayici`), hostingde var olan sunucu adlarını sırayla
  deneriz, sağlayıcının istediği uygulama şifresinin adımlarını — her adımda o
  sayfayı açan düğmeyle — gösteririz (`apps/web/lib/mailbox-guides.ts`).
  Sunucu/port/şifreleme yalnızca "Gelişmiş" altındadır. Hata metni de
  sağlayıcıya göre seçilir: API sebebi `sorun` olarak geçirir
  (`classifySmtpFailure`), çünkü `describeSmtpFailure` `SMTP_URL`'yi düzenleyen
  bize yazılmıştır ve `smtps://` der.

  Ölçülen iki sağlayıcı gerçeği (2026-10-01): **Outlook.com/Hotmail kişisel
  hesapları hiçbir şifreyle SMTP'ye giremez** (Microsoft basic auth'u kapattı,
  "5.7.139") — pencere bunu şifre istemeden söyler. **Microsoft 365'te** şifreyle
  SMTP 2026 sonuna kadar olduğu gibi çalışır, sonra varsayılan kapalı gelir
  (yönetici açabilir); kesin kaldırma tarihi 2027'nin ikinci yarısında
  duyurulacak. O gün Microsoft 365 büroları için tek yol OAuth olur ve bu,
  kırmızı çizgi #7'nin "geri dönülmez" dediği karardır — önceden konuşulmalı.

  Zincirin tamamı `apps/worker/src/deliver.live.test.ts`'te kanıtlı: route'un
  mühürlediği gibi saklanan şifre işçide açılır, gerçek SMTP istemcisi
  127.0.0.1'deki sunucuya giriş yapıp mektubu büronun adresinden teslim eder;
  şifre sonradan değişirse mektup "gönderildi" sayılmaz ve panelde hata görünür.
  Videolu anlatım (`public/videolar/posta-kutusu-baglama.mp4`) depo dışındaki
  Remotion projesinde üretilir; pencerenin adımları değişirse video da yeniden
  çekilir (`lib/mailbox-video.ts`).

- **İstekten gelen her kimlik, sorguda kiracıya karşı da doğrulanır** — RLS
  birincil kontrol, açık `org_id` koşulu emniyet ağıdır. Worker zaten owner
  bağlantısıyla koşar ve orada RLS hiç devrede değildir, dolayısıyla `withTenant`
  tek başına yeterli değildir.

---

## Nezaket Sözleşmesi (crawler)

`packages/fetcher` bunları zorunlu kılar; adaptörler atlayamaz.

- Domain başına eşzamanlılık **1**, istekler arası **>= 5 sn + jitter** (taban
  üzerine %0–50 rastgele; robots.txt daha uzun bir `Crawl-delay` istiyorsa taban
  odur — `politeGapMs`). Bir domain bir kez 429/503 dediyse, 403 verdiyse ya da
  fihrist sayfası yerine boş/doğrulama sayfası döndüyse gecikme o gün için ×2
  olur (en fazla ×8), gece yarısı 1.0'a döner. Tek bir `Retry-After`'ı unutmak,
  aynı sınırı gün boyu yeniden keşfetmek demektir. (2026-10-09'a kadar jitter
  yoktu, `Crawl-delay` ayrıştırılıp uygulanmıyordu ve 403 yavaşlatmıyordu:
  `pipeline.politeness.test.ts`.)
- Günlük istek tavanı **domain başınadır**, kaynak başına değil
  (`app.domain_daily_budget`): aynı alan adında iki kaynak varsa kova ortaktır.
- **7/24 tarama yok.** Yalnızca öğrenilmiş yayın penceresinde tarama yapılır.
  Pencere dışında yapılan tek şey, penceresinin hâlâ doğru olup olmadığını ölçen
  **düşük frekanslı yoklamadır**: kaynak başına en seyrek 4 saatte bir, günlük
  bütçenin en fazla %40'ı, ve 00:00–06:00 arası hiç.

  Bu bir istisna değil, kuralın kendisini ayakta tutan mekanizma: pencere bir
  *tahmindir* ve kurumlar tahminin dışına çıkar (mükerrer sayı, akşam geç saatte
  çıkan tebliğ, tatil sonrası kayma). Yoklama olmasa bu yayınları kalıcı olarak
  kaçırır ve kaçırdığımızı da hiç öğrenemezdik — açılmayan bir pencere hata
  üretmez. Görülen her yayın pencereyi genişletir (`app.due_sources`,
  `learnWindows`); pencere günde **14 saati asla geçemez**, yoksa bozuk bir
  histogram bu kuralı 7/24 taramaya çevirirdi.
- `ETag`/`Last-Modified` varsa koşullu istek; yoksa içerik SHA-256 ile karşılaştır.
  (Resmî Gazete `no-store` döner ve ETag vermez — orada hash zorunlu.) Hash ham
  baytların değil **ayrıştırılmış listenin** hash'idir: ölçüldü (2026-09-13), RG
  fihristi her istekte değişen bir `__RequestVerificationToken` taşıyor; bayt
  hash'i hiç tutmuyor, her yoklama "değişti" sayılıyor ve sessizlik dedektörü
  kör kalıyordu.
- **Değişmemiş liste bitmiş liste değildir.** Geçiş başına kalem sınırı var;
  sınıra takılan, isteği/sınıflandırması başarısız olan kalemler kalırsa liste
  `index_fingerprints.unread_items` ile işaretlenir ve sonraki geçiş parmak izine
  bakmadan listeyi baştan okur. İşaret kalemler okunmadan konur, hepsi bitince
  kalkar (yarıda çöken geçiş de işaretli bırakır). Başarısız kalem sonsuza dek
  denenmez: 14 günde 3 "yok" (404/403/boş) ya da 12 herhangi hata → okunamadı
  olarak kaydedilir. RG'de mükerrer sayılar kendi fihristlerinden
  (`&mukerrer=N`) okunur, bitmeyen sayı 7 güne kadar sonraki günlerde tamamlanır.
- **Node `--use-system-ca` olmadan çalıştırılmaz.** resmigazete.gov.tr eksik
  sertifika zinciri sunuyor; bayrak olmadan istek TLS aşamasında
  `UNABLE_TO_VERIFY_LEAF_SIGNATURE` ile düşer ve bu, `fetch_attempts`'e
  `connection` hatası olarak yazılır — yani kurumun sitesi çalışıyorken bizde
  arıza varmış gibi görünür. `apps/worker` ve `apps/api` script'lerinde bayrak
  var; elle çalıştırılan her şeyde de olmalı. (Ölçüldü: bayraksız 96 ms'de
  bağlantı hatası, bayrakla 169 ms'de 200.)
- **HTTP 200 başarı demek değildir.** Kiralama, durum satırıyla değil ayrıştırma
  sonucuyla kapatılır: WAF challenge sayfası da, bakım sayfası da 200 döner ve
  boş ayrıştırılır (`empty_parse`). Bunu başarı sayan bir tarayıcı, kendisini
  engelleyen siteyi tam hızda dövmeye devam eder — ban'a giden en olası yol budur.
- `429`/`503` → `Retry-After`a uy, üstel backoff + jitter.
- Ardışık N hatada devre kesici domaini 24 saat dondurur ve alarm üretir.
- `robots.txt` varsa saygı duyulur (24 saat önbellek). **Yokluğu izin sayılmaz.**
  Kontrol `politeFetch` içinde, kiralamadan **önce** yapılır: yasaklı bir istek
  günlük bütçeden yer yemez, çünkü hiç yapılmaz.

  **200 dönmesi robots.txt geldiği anlamına gelmez.** Ölçüldü (2026-09-09):
  kvkk.gov.tr `/robots.txt` isteğine 200 + kendi ana sayfasını, rekabet.gov.tr
  200 + HTML hata sayfasını döndürüyor. Bunlar robots gibi ayrıştırılırsa
  "hiç kural yok" çıkar ve bu, her şeye izin veren gerçek bir dosyadan
  ayırt edilemez — yani verilmemiş bir izni kayda geçirmiş oluruz. Gövde
  ancak `text/plain` ise **ve** içinde robots direktifi varsa dosya sayılır;
  değilse `absent` yazılır. `absent` ile `allowed` aynı şey değildir ve
  veritabanında da aynı şey olarak durmaz.

  **`Noindex:` bir çekme yasağı değildir.** Hem resmigazete.gov.tr hem
  mevzuat.gov.tr robots dosyaları yalnızca Googlebot'a yazılmış `Noindex:`
  listeleridir. Bilinmeyen bir alanı `Disallow` saymak, çalışan iki kaynağı da
  sessizce durdururdu.

  Yasak tespit edilirse `fetch_attempts`'e `robots_excluded` yazılır **ve alarm
  üretilir**: diğer bütün ret sebepleri kendi kendine düzelir, bu düzelmez —
  kaynak hatasız biçimde susar.
- Her istek `fetch_attempts`'e yazılır — kurum sorarsa cevabımız hazır olmalı.
- Kill switch: `sources.status = 'suspended'` tek kayıtla kaynağı durdurur.

Kanal önceliği: **IMAP e-bülten > yapısal endpoint > Playwright.**
Bir kaynağı tarayıcıyla kazımadan önce diğer ikisinin mümkün olmadığı gösterilmelidir.

---

## Taşınabilirlik (KVKK: TR'ye taşınabilmeliyiz)

Supabase ile başlıyoruz ama kişisel veri TR'ye taşınabilmeli.

- Veri katmanı **saf PostgreSQL + Drizzle**. Supabase'e özgü API'ler (PostgREST,
  `supabase-js` sorguları) iş mantığında kullanılmaz.
- Auth, kendi `AuthProvider` arayüzümüzün arkasında durur.
- Dosya depolama S3-uyumlu arayüz arkasında.
- RLS zaten Postgres native — olduğu gibi taşınır.

---

## Test Kuralları

- **Testler canlı siteye istek atmaz.** Her kaynak adaptörü kaydedilmiş HTML/PDF
  fixture'ıyla test edilir (`packages/sources/**/fixtures/`).
- Her kaynak için en az bir "site HTML'i değişti" regresyon fixture'ı bulunur.
- Nezaket katmanı sahte HTTP sunucusuna karşı test edilir.
- Hedefleme (§7.2) için zorunlu regresyon testi: yatırımcı belgesi girişimci
  alıcının listesinde çıkmamalı.
- Alıntı doğrulaması başarısız olan özet üretime çıkamaz.
- **SMTP sahte bir sunucuya karşı test edilir, sahte bir `sendMail`'e değil.**
  `startSmtpSink` (packages/delivery) 127.0.0.1'de protokolün yeterince
  büyük bir kısmını konuşur; gerçek nodemailer istemcisi EHLO, AUTH ve DATA
  adımlarını bir sağlayıcıya karşı yapacağı gibi yapar ve hiçbir şey makineden
  çıkmaz. Posta kutusu bağlama uçları bunun üzerinde koşar: şifrenin kabul
  edilmediği durumda **hiçbir şeyin kaydedilmediği** ancak gerçek bir konuşmayla
  gösterilebilir.
- **Bir akış, uçlarından en az bir kez gerçekten yürütülür.** Sahte veritabanıyla
  yazılmış birim testi, akışın *kendi kurgusunu* doğrular; kurgu yanlışsa test
  de yanlışı onaylar. Ölçüldü (2026-09-26): şifre kurtarma birim testi
  "başarısız sıfırlamada da kodu harca" diye bir gereksinim yazmıştı ve geçiyordu;
  gerçek API'ye iki istek atınca (önce yanlış kod, sonra doğru kod) ikisi de 403
  döndü — yanlış tahmin gerçek kodu yok ediyordu ve büro sahibinin başka yolu
  yoktu. Sahte veritabanı bunu yakalayamaz, çünkü sahte olan tam da yanlış olan
  şeydi. Kimlik, posta kutusu bağlama ve gönderim gibi akışlarda birim testinin
  yanında ya canlı test (`*.live.test.ts`) ya da uçtan uca bir koşu bulunur.

- **Tarayıcıdan geçmeyen akış test edilmemiştir.** Ölçüldü (2026-09-26): 1.572
  birim testi geçerken üç hata birlikte duruyordu ve üçünü de tek bir tarayıcı
  geçişi buldu — `apiBase()` sitenin kendi kökenine düşüyordu, Next kendi sayfa
  route'una gelen POST'a **200 + HTML** dönüyordu, `api()` ayrıştırılamayan 200'ü
  boş başarı sayıyordu ve kayıt ekranı **hiç oluşturulmamış bir hesabın kurtarma
  kodunu** gösteriyordu; kökeni düzeltince de API'de CORS olmadığı için panelden
  çıkan her çağrı preflight'ta bloklanıyordu. Hiçbiri 404 değildi; kodun uydurduğu
  bir başarıydı.

  `npm run e2e:panel` (`apps/web/e2e/panel-akisi.mjs`) bu geçişi tekrar yapar; iki
  sunucu ayakta olmalı ve gerçek bir büro yazar, sonra `app.close_account` ile
  kapatılır. Aynı hata sınıfını sunucusuz sabitleyen birim testleri
  `apps/web/lib/api.test.ts`'te.

- **Kimlik testleri yavaştır ve öyle kalmalıdır.** scrypt, OWASP'ın önerdiği
  parametrelerde çağrı başına ~100 ms sürer; bu, işin kendisidir. Süiti
  hızlandırmak için parametre düşürmek, saldırganın maliyetini düşürmektir.
- **API'nin veri yolları üretimdeki rolle test edilir.** Diğer canlı testler owner
  bağlantısıyla koşar; o bağlantı RLS'yi atlar ve her yetkiye sahiptir, dolayısıyla
  mr_app'te patlayacak bir fonksiyonu yakalamaz. 2026-09-14'te üçü böyleydi:
  kayıt olma, `GET /ben` ve kritik taslağın onayı. `app-role.live.test.ts` bir
  büronun ilk gününü mr_app olarak yürütür; API'ye yeni bir veri fonksiyonu
  eklenince oraya da eklenir.

---

## Konvansiyonlar

- **Dil:** kod, tanımlayıcılar, kod yorumları ve commit mesajları **İngilizce**.
  Kullanıcıya görünen metinler, prompt çıktıları ve `docs/` **Türkçe**.
- TypeScript `strict`. `any` yasak; kaçış gerekiyorsa `unknown` + zod ile daralt.
- Dış dünyadan gelen her veri (HTTP yanıtı, webhook, AI çıktısı, env) **zod ile
  doğrulanır**. Doğrulanmamış veri iş mantığına girmez.
- Para birimi tam sayı kuruş olarak tutulur, asla float değil.
- Tüm zaman damgaları `timestamptz`, UTC saklanır; sunum katmanında TR saatine çevrilir.
- Log: `pino`, yapılandırılmış. Kişisel veri log'lanmaz (e-posta adresi dahil —
  gerekirse hash'lenir).
- Sırlar repoda tutulmaz; `.env.example` şablondur, `.env` git'e girmez.

## Komutlar

```
npm run build       # tüm workspace'leri derle
npm run typecheck   # tip kontrolü (apps/web dahil — kök tsconfig onu referans
                    # almıyor, o yüzden ayrıca `tsc --noEmit` ile koşar; eksikken
                    # web'deki iki tip hatası yalnızca `next build`'de görünüyordu)
npm run test        # vitest
npm run lint        # eslint
npm run db:generate # drizzle migration üret
npm run db:migrate  # migration uygula
npm run db:audit    # canlı şemayı güvenlik açısından denetle
npm run e2e:panel   # gerçek tarayıcıyla site+API akışı (iki sunucu ayakta olmalı,
                    # gerçek bir büro yazar — testten sonra close_account ile kapat)
npm run ops:status  # canlı sistem ne yapıyor: alarmlar, huni, kuyruklar, işçiler
```

**Her şema değişikliğinden sonra `npm run db:audit`.** RLS'siz kalmış tablo,
genişlemiş bir yetki, aranamayan bir yabancı anahtar — hiçbiri derleyicinin ya
da testlerin göreceği şeyler değil, çünkü testler migration *metnini* okur,
denetim veritabanının kendisini. Bilinçli kararlar `ACCEPTED` listesinde
gerekçesiyle durur; denetim yalnızca **yeni** bulguyu gösterir, ki her koşuda
yirmi satır üreten bir denetim kimsenin okumadığı bir denetimdir.

### Migration yazarken üç tuzak (üçü de ölçüldü)

- **`SET search_path = ''` olan bir fonksiyonda özel tipler şema ile nitelenir.**
  Boş search_path fonksiyonun *imzasını* da kapsar, dolayısıyla `RETURNS TABLE
  (tier crawl_tier)` "type crawl_tier does not exist" der — tip az önce
  oluşturulmuş olsa bile. `public.crawl_tier` yazın.
- **Uygulanmış bir migration'a hiç dokunulmaz — yorum satırına bile.** Depo
  genelinde yapılan bir yeniden adlandırma (`mevzuatradar` → `mevzudar`)
  uygulanmış bir migration'ın yorumundaki alan adını değiştirdi; şema aynı
  kaldı ama checksum tutmadı ve `db:migrate` haklı olarak çalışmayı reddetti.
  Toplu değiştirme yaparken `packages/db/migrations/` hariç tutulur; kural
  dışında kalan bir dosya varsa çözüm yeni migration'dır, eskisini düzeltmek
  değil. (Not: checksum artık satır sonlarını normalleştiriyor — aksi hâlde
  Windows'ta taze bir clone her migration'ı "değiştirilmiş" sanıyordu.)
- **Bir dosyadaki `CREATE TYPE`, aynı dosyanın devamında kullanılamaz.** Her
  migration tek bir batch olarak ayrıştırılır; tip, sonraki ifade *ayrıştırılırken*
  henüz yoktur. Yeni tip kendi migration dosyasına konur.

---

## Proje Agent'ları

`.claude/agents/` altında 15 agent tanımlı. Bu projede en çok işe yarayanlar:

| Agent | Ne zaman |
|---|---|
| `backend-architect` | Servis sınırları, kuyruk topolojisi, API tasarımı |
| `supabase-schema-architect`, `postgres-pro` | Şema, indeks, RLS politikaları |
| `typescript-pro` | Tip tasarımı, zod şemaları, karmaşık generic'ler |
| `prompt-engineer` | Özet stilleri ve sınıflandırıcı prompt'ları (§6) |
| `legal-advisor` | KVKK aydınlatma metni, DPA, ETK/İYS dokümanları |
| `security-auditor` | Kiracı izolasyonu, token saklama, webhook doğrulama |
| `code-reviewer` | PR incelemesi |
| `task-decomposition-expert`, `agent-organizer` | Büyük fazları parçalama |

`impeccable-*` agent'ları frontend/tasarım akışı içindir — backend fazlarında kullanılmaz.

**Yeni agent yazılmıyor.** Projeye özgü kurallar bu dosyada yaşar; agent'lar genel
mühendislik uzmanlığı sağlar.

---

## Test ve Deneme Dosyaları

**Deneme dosyaları asla depo içinde oluşturulmaz.** Geçici dosya gerekiyorsa
sistem geçici dizininde ayrı bir klasör (gerekiyorsa ayrı bir `git init`) açılır.

Bunun bedeli ödendi: hook testinde depo kökünde `.ENV` adlı bir dosya oluşturuldu.
Windows dosya sistemi büyük/küçük harf duyarsız olduğu için bu `.env` ile aynı
dosyadır — kullanıcının doldurduğu gerçek `.env` üzerine yazıldı ve sonra silindi,
API anahtarları kayboldu. Test edilen kuralın kendisi ("`.ENV` ile `.env` aynı
dosyadır") testi yapan komutu vurdu.

Ayrıca:

- `git reset --hard` deneme sırasında kullanılmaz; commit'lenmemiş çalışmayı yok
  eder. Aynı testte, test edilen hook'un kendisi bu şekilde eski sürümüne döndü
  ve sonraki testler yanlış sürümü ölçtü.
- Bir güvenlik kontrolünü test ederken kontrolün kendisi commit'li olmalı, yoksa
  test onu bozabilir.
