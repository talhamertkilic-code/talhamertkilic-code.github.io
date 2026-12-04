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
   de sınırlı; serbest metin profil alanı açılmaz); kullanıcıdan yalnızca e-posta. **Ad tutulmaz** — ne
   müvekkilin, ne kullanıcının, ne büronun (2026-09-13, `20260913140000_no_names`).
   Telefon (`20260913150000`), adres, vergi numarası, fatura bilgisi de
   tutulmaz; ödeme ve fatura ödeme kuruluşunda kalır. İmza da tutulmaz
   (`20260914140000`): büro kimliğinden sunucuda yalnızca marka rengi durur;
   logo, büro adı ve imza (antet) kullanıcının tarayıcısında kalır ve web/Word
   dışa aktarımı orada üretilir (`apps/web/lib/letterhead.ts`). Pazarlama e-postası yok. Şemaya da başka alan eklenmez ki sonradan doldurulamasın:
   tutulmayan veri çalınamaz.
7. **Gmail okuma ve taslak scope'ları istenmez** — `gmail.readonly`, `gmail.modify`,
   `gmail.compose`, `https://mail.google.com/`. Sadece `gmail.send` (Google
   sınıfı: sensitive) ve Microsoft Graph `Mail.Send` kullanılır. `gmail.compose`
   restricted'tır ve yıllık CASA güvenlik denetimi gerektirir.
8. **Kullanıcının şahsi e-Devlet/GİB kimliğiyle hiçbir sisteme giriş yapılmaz.**
9. **Kuyruk mesajları kişisel veri taşımaz, yalnızca kimlik (id) taşır.** pgmq
   mesajı silmez, **arşivler**; kuyruğa yazılan bir e-posta adresi ait olduğu
   `recipients` satırından uzun yaşar ve hem saklama politikasını hem silme
   talebini geçersiz kılar. `pgmq.send` doğrudan çağrılmaz — her zaman
   `app.enqueue()` kullanılır, o da payload'ı denetleyip reddeder. API'nin rolü
   (`mr_app`) kuyruklara hiç erişemez; yalnızca `app.enqueue_from_app()`
   üzerinden, o firmanın kendi teslim çalıştırmasını ve kendi taslağının
   çevirisini isteyebilir (20260914111000).

---

## Paketler

Üç kademe: **Solo**, **Büro**, **Partner** (Partner teklif usulü —
`plans.pricing_mode = 'contact'`).

Sınırı taşıyan tek bir yetki anahtarı vardır: **`client_delivery.enabled`**.
Kapalıyken büro müvekkil kaydedemez, hedefleme çalışmaz, gönderim kuyruğu
dolmaz; açıkken üçü birden açılır. Üç ayrı anahtara bölünmez — bölünmüş bir
kapının yarısı açık kalır ve bunu kimse fark etmez.

**Solo kısıtlı bir sürüm değildir.** Ürünün tamamını taşır: tüm kaynaklar, sekiz
özet stilinin hepsi, ham metin, provenans, düzenleme, onay, arşiv. Yapmadığı tek
şey büronun kendi müvekkillerine e-posta göndermek — ki bu da büroyu başkasının
kişisel verisi üzerinde veri sorumlusu yapan tek kısımdır. Çizgi, değerin
bittiği yerden değil, yükümlülüğün başladığı yerden geçer.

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
  fonksiyonlar (`close_account`, `accept_dpa`, `erase_recipient`) istekten
  çağrıldığında parametreye değil oturumdaki kullanıcıya bakar
  (`app.called_by_app()`, `20260919150000`). Faturalama ve KVKK durumu —
  `subscriptions`, `organizations`, `suppression_list`, `usage_counters`,
  `org_sources` — mr_app'e **hiç yazılamaz**; bunları yalnızca SECURITY DEFINER
  fonksiyonlar ve worker yazar. Mühürlü posta kutusu token'ı mr_app'e okunamaz.

  Ayrım bilinçli: bağlam değişkenlerini bağlantıyı tutan belirler, dolayısıyla
  tetikleyici uygulama hatasına karşı korur (rol kontrolünü unutan bir route),
  yetki ise kendi SQL'ini çalıştırabilen birine karşı. Bu tablolara mr_app
  yazma yetkisi geri verilmez; bir şey kırıldıysa doğru yol bir SECURITY
  DEFINER fonksiyondur. Kanıtlar: `red-lines.live.test.ts` → "who may do what".
- **İstekten gelen her kimlik, sorguda kiracıya karşı da doğrulanır** — RLS
  birincil kontrol, açık `org_id` koşulu emniyet ağıdır. Worker zaten owner
  bağlantısıyla koşar ve orada RLS hiç devrede değildir, dolayısıyla `withTenant`
  tek başına yeterli değildir.

---

## Nezaket Sözleşmesi (crawler)

`packages/fetcher` bunları zorunlu kılar; adaptörler atlayamaz.

- Domain başına eşzamanlılık **1**, istekler arası **>= 5 sn + jitter**. Bir domain
  bir kez 429/503 dediyse gecikme o gün için ×2 olur (en fazla ×8), gece yarısı
  1.0'a döner. Tek bir `Retry-After`'ı unutmak, aynı sınırı gün boyu yeniden
  keşfetmek demektir.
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
npm run typecheck   # tip kontrolü
npm run test        # vitest
npm run lint        # eslint
npm run db:generate # drizzle migration üret
npm run db:migrate  # migration uygula
npm run db:audit    # canlı şemayı güvenlik açısından denetle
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
