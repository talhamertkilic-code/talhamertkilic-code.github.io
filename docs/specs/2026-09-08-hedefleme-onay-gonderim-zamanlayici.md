# Hedefleme, Onay, Gönderim ve Zamanlayıcı — Tasarım

**Tarih:** 2026-09-08
**Durum:** onay bekliyor
**Kapsam:** backend. Arayüz yok; bu belge arayüzün çağıracağı sözleşmeyi tanımlar.

Bu belge dört fazı ve bunları kesen bir beşinciyi kapsar:

1. Hedefleme ve fan-out — taslak hangi müvekkillere gidecek
2. Onay akışı — `pending_review` → `approved`, onaylayanın kaydı
3. Gönderim — büronun kendi Gmail hesabından, ret linkiyle
4. Zamanlayıcı — yayın penceresinde tarama, pencere dışını kaçırmadan
5. Paket kapısı — Solo / Büro / Partner

---

## 0. Ürün kararı: paketler

| Paket | Anahtar | Fiyat | Ne içerir |
|---|---|---|---|
| Solo | `solo` | belirlenecek | Kaynak takibi, özetler (8 stilin tamamı), düzenleme, ham metin ve provenans, girişimci/yatırımcı ayrımı, onay, arşiv |
| Büro | `buro` | belirlenecek | Solo + müvekkil listesi + hedefleme önerisi + müvekkile gönderim |
| Partner | `partner` | **teklif usulü** | Büro + çoklu koltuk, yüksek tavanlar, öncelikli destek |

Tek bir yetki anahtarı bu sınırı taşır: **`client_delivery.enabled`**. Kapalıyken
büro müvekkil kaydedemez, hedefleme çalışmaz, gönderim kuyruğu dolmaz. Açıkken
üçü birden açılır. Sınırı üç ayrı anahtara bölmüyoruz; bölünmüş bir kapının
yarısı açık kalır ve bunu fark etmek zordur.

Solo'da **onay akışı yine çalışır.** Hukukçu taslağı onaylar, onay kaydı düşer,
arşive girer — sadece kimseye e-posta gitmez. Onay, gönderimin ön koşulu değil,
başlı başına bir hukuki eylemdir.

### Fiyatlandırma kipi

`plans.monthly_price_minor = NULL` şu an iki farklı şeyi birden anlatıyor:
"henüz fiyatlamadık" ve "bilerek fiyatsız". Partner paketi ikincisi. Ayrım
`plans.pricing_mode` sütununa taşınır:

- `unpriced` — fiyat henüz belirlenmedi (Solo, Büro; bugünkü durum)
- `fixed` — `monthly_price_minor` geçerlidir
- `contact` — teklif usulü, ekranda "fiyat için bize ulaşın" (Partner)

`CHECK`: `pricing_mode = 'fixed'` ise `monthly_price_minor NOT NULL`.

### Kaldırılan anahtar: `auto_send.enabled`

`entitlementKeySchema` içindeki bu anahtar kırmızı çizgi #2 ile çelişiyor:
"hukukçu onayı olmadan hiçbir e-posta gönderilmez." Bir paketin satın alınarak
bu kuralı devre dışı bırakabildiğini ima eden bir anahtarın var olmaması gerekir.
Kaldırılıyor. Yerine gelen şey bir yetki değil, bir büro ayarı:
`org_delivery_settings.digest_hour_local` (bkz. §3.2).

### Yetki çözümü: `app.org_has_entitlement`

Yetki kararının **tek** otoritesi bir SQL fonksiyonudur, TypeScript değil:

```sql
app.org_has_entitlement(p_org_id uuid, p_key text) RETURNS boolean
```

Org'un aboneliğinden planına, oradan `plan_entitlements` satırına gider. Tetikleyiciler
ve RLS politikaları bunu çağırır; TypeScript tarafındaki `resolveEntitlements` yalnızca
ekrana ne çizileceğini bilmek için vardır ve **hiçbir kararın son merci değildir**.
Yetki kontrolü uygulamada kalırsa, uygulamadaki tek bir unutulmuş çağrı kapıyı açar.

Hangi abonelik durumu yetki verir:

| `subscriptions.status` | Yetki | Gerekçe |
|---|---|---|
| `active`, `trialing` | verir | normal hâl |
| `past_due` | **verir** | başarısız bir çekim, müvekkile giden hizmeti aynı gün kesmez; tahsilat sorunu ürün kesintisi değildir |
| `cancelled`, `expired` | vermez | Solo'ya düşer |
| abonelik satırı yok | vermez | Solo'ya düşer |

Bir org'un aynı anda birden fazla yetki veren aboneliği varsa (plan değişimi
sırasında olabilir) en geniş olan kazanır.

### Paket düşüşü

Yetki (`client_delivery.enabled`) "kullanabilir mi?" sorusunu cevaplar;
`organizations.client_delivery_frozen_at` ise "ne zaman kaybetti?" sorusunu —
saklama saatini başlatan şey odur, erişim kararını veren değil. İkisi ayrı
sütundur çünkü ayrı sorulardır.

Büro → Solo düşüşünde `recipients` satırları **silinmez, dondurulur**:
`organizations.client_delivery_frozen_at` dolar. Donmuş listede okuma da,
ekleme de, gönderim de yoktur. `retention_policies.recipients` (180 gün) saati
bu tarihten işler; süre dolunca saklama işi listeyi siler. Yükseltme, süre
dolmadan yapılırsa listeyi olduğu gibi geri getirir.

`deliveries` satırları donmadan etkilenmez: onlar ETK ispat kaydıdır ve kendi
3 yıllık saklama süresine tabidir.

---

## 1. Hedefleme (§7.2)

### 1.1 Saf fonksiyon

Karar mantığının tamamı `packages/core/src/domain/targeting.ts` içinde, veritabanı
görmeyen saf bir fonksiyondur:

```ts
selectRecipients(doc: TargetableDocument, recipients: TargetableRecipient[]): TargetDecision[]
```

Böyle olmasının sebebi zorunlu regresyon testidir: "yatırımcı belgesi girişimci
alıcının listesinde çıkmamalı" cümlesi, veritabanı ayağa kaldırmadan, milisaniyede
koşan bir birim testi olur. Ürünün en keskin kuralı, en ucuz testle korunur.

Alıcı verisini modele sorarak eşleştirmek **değerlendirilmedi bile**: kırmızı
çizgi #1 kişisel verinin Claude'a gönderilmesini yasaklıyor.

### 1.2 Kapı sırası

Sıra anlamlıdır ve testte de bu sırayla doğrulanır:

1. **Bastırma listesi** (`suppression_list`) — mutlak. Sert geri dönen, şikayet
   eden veya çıkmış bir adres hiçbir koşulda listeye giremez. En başta,
   çünkü diğer kuralların hiçbiri bunu geçersiz kılamaz.
2. **Çıkış** (`recipients.opted_out_at`) — aynı gerekçe.
3. **Kitle** (`audienceMatches`) — belge `investor` ise, segmentleri yalnızca
   `entrepreneur` olan alıcı elenir. `both` herkese uyar; `none` hiç kimseye.
4. **Konu** (`topicInterests`) — boş dizi "tüm konular" demektir (şema yorumu
   bunu zaten söylüyor). Doluysa kesişim boş olmamalıdır.
5. **Profil** (2026-09-13) — belge belirli sektörlere ya da lisans/statülere
   hitap ediyorsa (`document_tags.sectors`, `document_tags.licenses`), profili
   bunlardan hiçbirini taşımayan müvekkil elenir. Yalnızca **iki tarafın da
   doldurduğu** boyut eler: belge genelse ya da büro o müvekkilin profilini
   girmemişse kapı açıktır — eksik profil, müvekkilin kendisini bağlayan bir
   kuralı hiç duymamasının sebebi olamaz. Sektör ile lisans birbirinin
   alternatifidir; biri tutması yeter.

Profil sabit listelerden oluşur (`packages/core/src/domain/profile.ts`: 18
sektör, 20 lisans/statü, 23 konu, 2 dil) ve veritabanında CHECK kısıtlarıyla da
sınırlıdır. Serbest metin profil alanı açılmaz: sabit bir etiket bir şirketin
düzenleyici konumunu anlatır, ad ya da not taşıyamaz (kırmızı çizgi #6). Yeni
bir değer bir migration'dır; sınıflandırıcı prompt'u, veritabanı ve panel onu
birlikte öğrenir (`profile-vocabulary.test.ts` üçünü karşılaştırır).

Her karar bir `reason` taşır; eşleşmeyenler için de. Bu, `draft_recipients.match_reason`
sütununu doldurur ve "bu kişi neden listede?" sorusunu ekranda cevaplanabilir kılar.

### 1.3 Fan-out işçisi

`fanout` kuyruğu `{ draftId }` taşır — kimlik, kişisel veri değil (kırmızı çizgi #9).

Kuyruğu dolduran yer `persist.createDraft`'tır: taslak **yeni oluşturulduğunda**
(`created = true`) aynı transaction içinde `app.enqueue('fanout', ...)` çağrılır.
Zaten var olan bir taslak için tekrar atılmaz, yoksa her tarama turu aynı taslağın
alıcı listesini yeniden hesaplar ve hukukçunun elle yaptığı eklemeleri ezerdi.

Fan-out **yalnızca `pending_review` ve `edited` durumundaki** taslaklara yazar.
Onaylanmış bir taslağın listesi çivilenmiştir (§2.1) ve dokunulmaz.

İşçi sırasıyla: taslağın org'unu bulur → `app.org_has_entitlement(org, 'client_delivery.enabled')`
kontrol eder, kapalıysa **hiçbir şey yazmadan biter** (Solo için normal akış) →
`withTenant` içinde alıcıları okur → saf fonksiyonu çağırır → **yalnızca eşleşenleri**
`draft_recipients`'a `selection = 'suggested'` olarak yazar.

Eşleşmeyenler saklanmaz. Aksi halde her taslak için O(alıcı) satır yazılırdı ve
bu satırlar hiçbir soruyu cevaplamıyor: "X neden önerilmedi?" sorusu, saf
fonksiyon o an yeniden çağrılarak cevaplanır — `explainNotSuggested`,
`GET /taslaklar/:id` yanıtında `alicilar.onerilmeyenler` (her müvekkil, onu
eleyen kapıyla) ve `alicilar.ulasilamayan` (çıkmış ya da bastırılmış: yalnızca
sayı). Açıklama, kararı veren aynı veriden ve aynı fonksiyondan gelir; ikinci
bir kural kopyası yoktur.

**Fan-out müvekkilleri `org_id` ile süzer** (düzeltildi 2026-09-13). Sorguda bu
koşul yoktu; işçi RLS'nin işlemediği owner bağlantısında koşuyor ve `withTenant`
yalnızca bir ayar yazıyor, yani her büronun yatırımcı belgesine bütün büroların
yatırımcıları öneriliyordu. Hiçbir büronun müvekkili olmadığı için sızıntı
olmadı. Artık `draft_recipients`, `delivery_items` ve `deliveries` başka bir
büronun müvekkilini gösteren satırı kendisi reddediyor (bileşik yabancı
anahtarlar, migration `20260913170000`).

**Hukukçu önerinin alaka yargısını çiğneyebilir, kişinin kendi "dur"unu
çiğneyemez.** Çıkmış ya da bastırılmış bir müvekkil elle de eklenemez; `practice`
merceğiyle yazılmış bir avukat notuna hiçbir müvekkil eklenemez (ikisi de
2026-09-13).

Hukukçunun listeye müdahalesi `selection` alanını değiştirir: eklediği
`added_by_lawyer`, çıkardığı `removed_by_lawyer` olur — satır silinmez, çünkü
"motor önerdi, hukukçu çıkardı" bilgisi kuralın kalibrasyon sinyalidir.

---

## 2. Onay akışı

### 2.1 Onay neyi kapsar

Kırmızı çizgi #2: onay **hem metni hem alıcı listesini** kapsar. Bu, kodda şu
anlama gelir: onay anında listenin ne olduğu çivilenir.

`drafts` tablosuna iki sütun eklenir:

- `approved_recipient_digest text` — onaylanan alıcı kimliklerinin sıralanıp
  birleştirilmiş SHA-256'sı
- `approved_recipient_count integer`

`approveDraft` çağrısı, hukukçunun ekranda gördüğü listeyi `expectedRecipientIds`
olarak alır. Veritabanındaki güncel liste bundan farklıysa onay **reddedilir**
(`RecipientListChangedError`). Fan-out arada yeniden koşmuş olabilir; hukukçunun
görmediği bir adrese onun onayıyla e-posta gitmesi, bu sistemin yapmaması gereken
tek şeydir.

### 2.2 Tek işlem

`approveDraft` tek bir transaction'dır:

1. Taslak satırı `FOR UPDATE` ile kilitlenir; durumu `pending_review` veya
   `edited` değilse hata.
2. Rol kontrolü: `memberships.role IN ('owner','lawyer')`. `assistant` hazırlar,
   onaylamaz.
3. Alıcı listesi çivilenir (§2.1).
4. `status = 'approved'`, `approved_by_user_id`, `approved_at` yazılır.
5. Büro yetkisi varsa, çivilenen her alıcı için `delivery_items` satırı
   (`status = 'pending'`) **aynı transaction'da** açılır.
6. `audit_log`'a `draft.approved` düşer.

Migration 0006'nın yorumu bunu zaten vaat ediyordu: "mark approved" ile "queue
deliveries" ya birlikte commit olur ya da hiç olmaz. Bu fazda vaat kod haline
gelir.

### 2.3 Veritabanı, uygulamaya güvenmez

Uygulama katmanı doğru davransa bile kural veritabanında da durur:

- `delivery_items` üstünde `BEFORE INSERT` tetikleyicisi: bağlı taslağın durumu
  `approved` değilse veya `approved_by_user_id IS NULL` ise `RAISE EXCEPTION`.
  Onaysız gönderim, bir kod hatasıyla bile mümkün olmaz.
- Aynı tetikleyici `app.org_has_entitlement(org_id, 'client_delivery.enabled')`
  kontrol eder: Solo bir büronun satırı hiç yazılamaz.
- `recipients` üstünde `INSERT`/`UPDATE` için RLS politikası aynı yetkiyi arar:
  Solo bir büro müvekkil kaydedemez, donmuş bir büro listesini okuyamaz.

### 2.4 Kapatma nedeni ve öğrenen öncelik (2026-09-14)

"İlgilendirmiyor" kapalı bir listeden neden ister (`drafts.discard_category`):
konumuz değil, bu kaynağı izlememiz gerekmiyor, rutin, özet hatalı, mükerrer,
diğer. Serbest gerekçe yalnızca "diğer" için zorunludur.

Kutu bu nedenlerden öneri çıkarır; kendisi karar vermez.

- Son 30 günde bir konu en az 3 kez "konumuz değil" ya da "rutin" diye
  kapatılmış ve o konuda hiçbir taslak onaylanmamışsa konu önerilir. Kaynak için
  eşik aynıdır, sayılan neden "bu kaynağı izlememiz gerekmiyor"dur.
- "Özet hatalı" ve "mükerrer" hiçbir zaman sayılmaz: bizim hatamız bir mevzuatı
  geri plana itmeyi öğretemez.
- Öneri ancak avukat ya da yönetici kabul ederse kural olur (`relevance_rules`).
  Asistan öneriyi görür, karar veremez. Reddedilen öneri ve kapatılan kural
  `declined` olarak kalır ve bir daha önerilmez.
- Kural taslağı silmez, **düşük önceliğe** alır: taslak kutudaki "Düşük öncelik"
  sekmesinde durur, bildirim e-postasında (`app.due_notifications`,
  `notificationLines`) sayılmaz.
- **Kritik bir belge hiçbir kuralla düşük önceliğe alınmaz** (`app.demoting_rule`).
- Konu kuralı bir belgeyi ancak belgenin bütün konuları düşürülmüşse kapsar:
  vergi ve gayrimenkul konulu bir tebliğ, gayrimenkulü düşüren büroya yine
  normal öncelikle gelir.
- Öncelik tek yerde verilir. Yeni taslak `BEFORE INSERT` tetikleyicisiyle
  önceliğiyle doğar; kural değişince `app.reprioritise_open_drafts` açık
  taslakları yeniden değerlendirir. Onaylanmış taslaklara dokunulmaz.

### 2.5 Takip listesi (2026-09-14)

Büro, izlediği kanunları numarasıyla listeye ekler (`watched_laws`; kişi hakkında
hiçbir şey tutmaz, yalnızca kanun numarası).

- Her belgenin hangi kanunlara atıf yaptığı ya da hangilerini değiştirdiği,
  belge kaydedilirken kurala dayalı olarak okunur (`extractLawReferences`,
  `document_law_refs`; model kullanılmaz). Saatlik iş, eski belgeleri ve başka
  yoldan gelenleri okur.
- Yalnızca kanunlar sayılır: "… sayılı Resmî Gazete", "… sayılı Karar" ve
  "… sayılı Kanun Hükmünde Kararname" atıf değildir.
- **Takip listesindeki bir kanuna dokunan belge hiçbir öncelik kuralıyla geri
  plana alınmaz** (`app.demoting_rule`), kritik belgeler gibi. Kanun listeye
  eklenince açık taslaklar hemen yeniden değerlendirilir; atıflar sonradan
  okunursa geri plandaki taslak öne alınır (`storeLawRefs`).

---

## 3. Gönderim

### 3.1 Tablolar

**`email_accounts`** — büronun bağladığı gönderim hesabı.

| sütun | not |
|---|---|
| `org_id` | RLS'e tabi |
| `provider` | `gmail` \| `microsoft` |
| `email_address` | gönderenin adresi |
| `refresh_token_ciphertext` | AES-256-GCM, uygulama katmanında şifreli |
| `token_key_version` | anahtar rotasyonu migration istemesin diye |
| `scopes_granted` | fiilen verilen scope'lar; `gmail.send` dışında bir şey görürsek alarm |
| `daily_send_limit` | Gmail: ücretsiz hesap 500, Workspace 2000. Sağlayıcı sınırına çarpmadan önce biz duruyoruz |
| `connected_by_user_id`, `connected_at`, `revoked_at`, `last_error_at`, `last_error` | |

Kısmi tekil indeks: bir org'un aynı anda tek bir aktif hesabı olur
(`WHERE revoked_at IS NULL`).

Şifreleme bulut KMS'e verilmiyor: kişisel verinin TR'ye taşınabilmesi kırmızı
çizgi, KMS bizi sağlayıcıya bağlar. Anahtar `TOKEN_ENCRYPTION_KEY` env'inden gelir
(config'de zaten tanımlı), veritabanına asla yazılmaz.

**`deliveries`** — fiilen gönderilen **bir** e-posta. ETK ispat kaydı;
`retention_policies` bu adı zaten 3 yıl olarak sayıyor.

`org_id`, `recipient_id`, `email_account_id`, `subject_tr`, `status`
(`pending`/`sending`/`sent`/`failed`/`bounced`/`cancelled`), `provider_message_id`,
`queued_at`, `sent_at`, `attempt_count`, `failure_reason`, `digest_date`.

**`delivery_items`** — o e-postanın içindeki taslaklar. Onayla bülten arasındaki
bekleme odası.

`org_id`, `draft_id`, `recipient_id`, `delivery_id` (birleştirilene kadar NULL),
`status` (`pending`/`bundled`/`sent`/`cancelled`), `is_critical`.

İki tablo, çünkü bülten modeli bire-çok. Tek tabloda jsonb dizisi tutmak daha az
koddur ama "X yönetmeliğinden hangi müvekkilleri haberdar ettik?" — destek
hattının en sık sorusu — sorgulanamaz hale gelir.

### 3.2 Ritim: günlük bülten, kritikler anında

Aynı gün beş belge onaylandığında müvekkil beş e-posta almaz.

- `org_delivery_settings.digest_hour_local` (varsayılan 18, Europe/Istanbul)
  saatinde `bundle` işi koşar: `delivery_items` içindeki `pending` satırları
  (org, alıcı) çiftine göre gruplar, her grup için tek bir `deliveries` satırı
  açar, satırları ona bağlar ve `deliver` kuyruğuna `{ deliveryId }` atar.
- `is_critical` olan satır bülteni beklemez: onay anında kendi `deliveries`
  satırıyla hemen kuyruğa girer. Kritiklik `document_tags.urgency = 'critical'`
  ten gelir.
- Hukukçu tek bir taslak için "şimdi gönder" diyebilir; bu da aynı acil yolu
  kullanır.

Teslim edilebilirlik gerekçesi: yoğun bir Resmî Gazete gününde aynı adrese beş
e-posta, şikayet oranını ve dolayısıyla **büronun kendi** Gmail itibarını yakar.
Gönderim büronun hesabından çıktığı için bu maliyeti biz değil müşterimiz öder;
varsayılan bu yüzden bülten.

### 3.3 Gönderim anındaki ikinci kapı

Onayla gönderim arasında saatler geçebilir. `deliver` işçisi göndermeden hemen
önce yeniden kontrol eder:

1. Alıcı bu arada çıkmış mı (`opted_out_at`)?
2. Bastırma listesine girmiş mi?
3. Müvekkile gönderim hâlâ açık mı (abonelik düşmüş olabilir; 2026-10-05'ten beri her pakette açıktır)?
4. Hesabın günlük gönderim tavanı aşıldı mı?

Herhangi biri düşerse `deliveries.status = 'cancelled'`, sebep kaydedilir, alarm
üretilmez — bunlar normal sonuçlardır.

Alıcının adı ve adresi e-posta şablonuna **burada**, bizim tarafımızda konur;
model çağrısına hiçbir noktada girmez (kırmızı çizgi #1).

### 3.4 `packages/delivery` neyi bilmez

`packages/fetcher` ve `packages/ai` gibi, `packages/delivery` de kiracı, taslak,
paket kavramlarını bilmez. Arayüzü dardır:

```ts
interface EmailSender {
  readonly provider: 'gmail' | 'microsoft';
  send(message: OutboundEmail): Promise<SendResult>;
}
```

`OutboundEmail`: gönderen, alıcı, konu, gövde (metin + HTML), `List-Unsubscribe`
başlıkları. Şifre çözme çağıranda kalır.

**Güncelleme 2026-09-25:** ilk iki adaptör Gmail ve Microsoft Graph'tı; ikisi de
silindi, yerine tek bir SMTP bağlantısı geldi (`smtp.ts`, migration
`20260925102000`). Gerekçe kapsam değil erişimdi: her sağlayıcı ayrı kurulum
istiyordu ve kendi alan adını kendi sunucusunda barındıran büro hiçbir şey
bağlayamıyordu.

Kırmızı çizgi #7 bununla birlikte bir kontrol olmaktan çıkıp özellik hâline
geldi: doğrulanacak `scopes_granted` yok, çünkü SMTP'nin okuma komutu yok.

### 3.5 Ret (unsubscribe)

ETK gereği her e-posta çalışan bir ret yolu taşır. Bu bir HTTP ucu gerektirir;
depoda henüz `apps/api` yok, asgari bir tane açılır — ret ucu ve o sırada
gereken posta kutusu bağlama ucu, başka hiçbir şey.

- Başlıklar: `List-Unsubscribe: <https://.../abonelik/{token}>, <mailto:...>` ve
  `List-Unsubscribe-Post: List-Unsubscribe=One-Click`
- `POST /abonelik/{token}` — tek tıkla çıkış. `recipients.unsubscribe_token`
  zaten var ve tekil.
- Etki: `opted_out_at` dolar, `suppression_list`'e satır girer, o alıcının
  `pending` `delivery_items` satırları `cancelled` olur, `audit_log`'a
  `recipient.opted_out` düşer.
- **Idempotent** ve **sabit cevaplı**: geçersiz token da geçerli token da aynı
  cevabı döner, aksi halde uç bir adres doğrulama oracle'ına dönüşür.

---

## 4. Zamanlayıcı ve tarama ritmi

Bu bölümün amacı iki cümledir: **hiçbir yayını kaçırmamak** ve **hiçbir kurumun
kapısını kırmamak.** İkisi birbirine karşıdır; aradaki denge burada kurulur.

### 4.1 CLAUDE.md'de değişmesi gereken kural

Mevcut politika: "7/24 tarama yok — yalnızca öğrenilmiş yayın penceresinde."

Bu kural, pencere doğru olduğu sürece doğrudur. Ama pencere bir *tahmindir* ve
kurumlar tahminin dışına çıkar: mükerrer sayı, akşam geç saatte yayımlanan bir
tebliğ, tatil sonrası kayan bir bülten. Kuralın bugünkü hâli bu yayınları
kaçırmayı garanti ediyor ve kaçırdığımızı fark etmemizi de engelliyor.

Önerilen yeni hâli:

> Yayın penceresi dışında **tarama yapılmaz**; yalnızca pencerenin hâlâ doğru
> olup olmadığını ölçen düşük frekanslı bir **yoklama** yapılır (kaynak başına
> en fazla 4 saatte bir istek ve günlük bütçenin en fazla %40'ı). Pencere dışında
> yayın görülürse pencere genişletilir; yoklama, pencerenin kendisini öğrenen
> mekanizmadır, sürekli tarama değildir.

Fark retorik değil ölçülebilir: Resmî Gazete için pencere içi yoklama günde
~20 istek, pencere dışı emniyet ağı günde **en fazla 6**.

### 4.2 Üç kademeli ritim

| Kademe | Ne zaman | Sıklık | Amaç |
|---|---|---|---|
| 1. Pencere içi | `learned_window` (yoksa `schedule_seed`) açıkken | `poll_interval_in_window_s` (varsayılan 900 sn) | Yayını dakikalar içinde yakalamak |
| 2. Emniyet ağı | Pencere dışında, sessiz saatler hariç | `poll_interval_off_window_s` (varsayılan 14400 sn) | Pencere dışı yayını saatler içinde yakalamak ve pencereyi öğrenmek |
| 3. Sessizlik dedektörü | Kaynağın normalde yayımladığı gün/saat geçti, yeni belge yok | Saatlik değerlendirme | Bozulmuş bir ayrıştırıcıyı, kimse fark etmeden önce yakalamak |

**Sessiz saatler:** 00:00–06:00 TR arasında, kaynağın penceresi açıkça o saatleri
kapsamıyorsa hiçbir istek atılmaz. Gecenin üçünde tek başına gelen trafik, log
inceleyen bir sistem yöneticisinin dikkatini çeken ilk şeydir.

**Bütçe önceliği:** emniyet ağı, `domain_leases.requests_today` günlük bütçenin
%40'ını geçmişse iş kuyruğuna hiç atılmaz. Pencere içi tarama her zaman öncelikli;
emniyet ağı asla onun bütçesini yemez.

### 4.3 pg_cron iş mantığı taşımaz

Tek bir cron girdisi, beş dakikada bir, yalnızca şunu yapar:

```sql
SELECT app.enqueue('crawl', jsonb_build_object('sourceId', id, 'tier', tier))
FROM app.due_sources();
```

`app.due_sources()` hangi kaynağın vadesi geldiğine karar veren fonksiyondur:
durumu `active`, devresi kapalı değil, penceresi açıksa kademe 1, değilse ve
sessiz saatte değilse ve bütçe payı müsaitse kademe 2. Karar verisi `sources`
satırındadır — cron ifadesinde değil. 24. kurumu eklemek yine bir INSERT'tür.

Diğer cron girdileri aynı disiplinle: `bundle` (bülten saati), `retention`
(gecelik), `learn-windows` (gecelik), `silence-check` (saatlik). Hepsi
`app.enqueue` çağırır, hiçbiri iş yapmaz. Sebep: cron içindeki mantık test
edilemez, sürümlenemez ve hata verdiğinde sessizce kaybolur.

### 4.4 Pencere öğrenme

Gecelik `learn-windows` işi, kaynak başına son 90 günün ilk-görülme zamanlarını
(Europe/Istanbul yerel saati) histograma döker ve `learned_window`'u yeniden
hesaplar. Karar mantığı yine saf fonksiyondur:

```ts
learnWindows(observations: Date[], seed: PublicationWindow[], options): PublicationWindow[]
```

Ban güvenliğini sağlayan koruma bantları — hepsi test edilir:

- **En az 20 gözlem** yoksa `seed` korunur. Az veriden öğrenilen pencere,
  tahminden kötüdür.
- Gözlemlerin **%95'ini** kapsayan en dar saat aralığı seçilir; uç değerler
  pencereyi genişletmez.
- Her iki uca **±1 saat** pay eklenir.
- **Günde en fazla 14 saat.** Bu üst sınır olmasaydı bozuk bir histogram
  pencereyi 7/24'e açardı — kuralın kendisi ban'a giden yol olurdu.
- Tohum pencerenin çekirdeği asla daraltılmaz: öğrenme yalnızca ekler.

### 4.5 Ban'a karşı sertleştirme (mevcut katmana ek)

Nezaket katmanı bugün doğru şeyleri yapıyor: domain başına 1 eşzamanlılık,
≥5 sn + jitter, günlük bütçe, devre kesici, `Retry-After`, her isteğin kaydı.
Üstüne üç şey ekleniyor; birincisi bir hata düzeltmesi.

**(a) Sessiz blok, başarı sayılıyor — düzeltilecek.**
`app.release_domain_lease(p_succeeded)` çağrısına bugün HTTP düzeyindeki
`outcome.ok` geçiliyor. Bir WAF challenge sayfası 200 döner; ayrıştırma boş
çıkar (`empty_parse`), ama kiralama **başarı** olarak kapanır, devre kesici
tetiklenmez ve aynı siteye aynı hızda istek atmaya devam ederiz. Ban'a giden en
olası yol tam olarak budur.

Düzeltme: kiralama, HTTP sonucuyla değil **ayrıştırma sonucuyla** kapatılır.
`empty_parse` bir başarısızlıktır ve ardışık sayacı artırır.

**(b) Uyarlanabilir yavaşlama.**
Bir domain bize bir kez 429/503 dediyse, o günün geri kalanında ona daha yavaş
gideriz. `domain_leases.delay_multiplier` (varsayılan 1.0) her hız sınırı
olayında ×2 olur (en fazla 8), gün dönümünde 1.0'a döner. Bugün `Retry-After`
yalnızca bir sonraki isteği erteliyor; bu, dersi güne yayar.

**(c) Domain bütçesi, kaynak bütçesi değil.**
`acquire_domain_lease` bütçeyi çağıran kaynaktan alıyor. Aynı domain'de iki
kaynak varsa kova ortak, tavan iki katına çıkar. Geçirilen değer, o domain'deki
aktif kaynakların bütçelerinin **en küçüğü** olur.

### 4.6 Sessizlik dedektörü

Saatlik `silence-check` işi şunu sorar: kaynağın penceresi bugün açıldı ve
kapandı mı, ve o pencerede `documents_new = 0` mı? Öyleyse — ve o kaynak o
gün/saatte tarihsel olarak yayımlıyorsa — `operator_alerts`'e `p2` bir alarm
düşer. Dedupe anahtarı `{source}:silence:{date}`.

Bu, "sistem bozulmasın" gereksiniminin karşılığıdır: bir ayrıştırıcı bozulduğunda
hata vermez, **boş döner**. Boşluğu fark eden şey budur.

---

## 5. Test kuralları

- **Zorunlu regresyon (§7.2):** yatırımcı belgesi, girişimci alıcının listesinde
  çıkmamalı. Saf fonksiyon üstünde birim testi.
- Bastırma ve çıkış kapıları, kitle kapısından **önce** çalışmalı; sıra testle
  sabitlenir.
- Onay: alıcı listesi onaydan sonra değişirse gönderim listesi değişmemeli.
- Onay: `assistant` rolü onaylayamamalı.
- Veritabanı: onaysız `delivery_items` insert'i **reddedilmeli** (tetikleyici testi).
- Veritabanı: Solo org için `recipients` insert'i reddedilmeli (RLS testi).
- Pencere öğrenme: 14 saat üst sınırı, 20 gözlem eşiği, %95 kapsama — üçü de test.
- `empty_parse`, devre kesici sayacını artırmalı.
- Gönderim: sahte `EmailSender`'a karşı; canlı Gmail'e istek atan test yoktur.
- Ret ucu: geçersiz token ile geçerli token aynı cevabı dönmeli.

---

## 6. Uygulama sırası

1. **Şema** — `pricing_mode`, planlar, `client_delivery.enabled`, `email_accounts`,
   `deliveries`, `delivery_items`, `org_delivery_settings`, tetikleyiciler, RLS
2. **Hedefleme** — saf fonksiyon + testler, sonra fan-out işçisi
3. **Onay** — `approveDraft`, alıcı çivileme, tetikleyici testleri
4. **Gönderim** — `packages/delivery`, Gmail adaptörü, `bundle` ve `deliver`
   işçileri, `apps/api` (OAuth callback + ret)
5. **Zamanlayıcı** — `app.due_sources()`, cron girdileri, pencere öğrenme,
   sessizlik dedektörü, §4.5'teki üç sertleştirme

1 ve 2 birbirinden bağımsız; 3, 2'yi bekler; 4, 3'ü bekler. 5 her an yapılabilir
ve **önce yapılması için gerekçe var**: §4.5(a) bugün canlıda duran bir açıktır.

---

## 7. Uygulama durumu (2026-09-08)

| Parça | Durum | Nerede |
|---|---|---|
| §4.5(a) sessiz blok düzeltmesi | ✅ | `apps/worker/src/pipeline.ts`, `looksLikeFihrist` |
| §4.5(b) uyarlanabilir yavaşlama | ✅ | `app.release_domain_lease`, `domain_leases.delay_multiplier` |
| §4.5(c) domain bütçesi | ✅ | `app.domain_daily_budget` |
| §1 hedefleme (saf fonksiyon) | ✅ | `packages/core/src/domain/targeting.ts` |
| §1.3 fan-out işçisi | ✅ | `packages/db/src/targeting.ts`, `apps/worker/src/handlers/fanout.ts` |
| §4.4 pencere öğrenme (saf fonksiyon) | ✅ | `packages/core/src/domain/publication-window.ts` |
| §0 paketler, `pricing_mode`, yetki otoritesi | ✅ | migration `20260908120000` |
| §2 onay akışı | ✅ | `packages/db/src/approval.ts` |
| §2.3 tetikleyiciler ve RLS | ✅ | migration `20260908120000` |
| §3 gönderim (MIME, Gmail, bülten) | ✅ | `packages/delivery`, `apps/worker/src/handlers/deliver.ts` |
| §3.5 ret ucu | ✅ | `apps/api` |
| §4.2–4.3 zamanlayıcı, cron | ✅ | migration `20260908120500` |
| Token şifreleme (org'a bağlı) | ✅ | `packages/core/src/util/sealed.ts` |

| Auth katmanı (`AuthProvider` + Supabase JWT) | ✅ | `packages/core/src/auth/` |
| Google OAuth başlat/callback/kes uçları | ✅ | `apps/api/src/oauth-routes.ts`, migration `20260908140000` |
| `learn-windows` ve `silence-check` işçileri | ✅ | `apps/worker/src/handlers/maintenance.ts` |
| `crawl` işleyicisi (kaynak → adaptör) | ✅ | `apps/worker/src/handlers/crawl.ts` |
| `app.raise_alert` (eksikti) | ✅ | migration `20260908130000` |
| Migration'lar uygulandı | ✅ | 2026-09-08 |
| Güvenlik denetimi | ✅ | `npm run db:audit` — yeni bulgu yok |
| Kırmızı çizgiler canlı veritabanında doğrulandı | ✅ | 2026-09-08, tümü geçti |
| Canlı kaynak testi (Resmî Gazete) | ✅ | 200, sayı 33364, 13 kalem, ayrıştırma sağlam |

### 7.1 Sonradan kapatılanlar (2026-09-10)

Bu maddeler "yapıldı" sayılıyordu; ölçünce sayılmadıkları görüldü.

| Ne | Durumu neydi | Şimdi |
|---|---|---|
| **Onay alıcı listesini kapsıyor** (kırmızı çizgi #2) | `approved_recipient_digest` yazılıyor, **hiçbir yerde okunmuyordu**. Statik test kolonun varlığını onaylıyordu — metin olarak karşılaştırılmayan bir özet, zorunlu kılınandan ayırt edilemez | `app.assert_delivery_is_permitted` hem alıcının onaylı listede olmasını hem listenin değişmemiş olmasını arıyor |
| **Rıza kontrolü** (çıkmış / silinmiş / bastırılmış) | Tek bir sorgunun `WHERE`'inde | `deliveries` üzerinde tetikleyici; `sent` durumuna yalnızca `sending` üzerinden geçilebiliyor, yani kapı atlanamıyor |
| **Aynı e-postanın iki kez gitmesi** | Sağlayıcı kabul ettikten sonra worker çökerse satır `pending` kalıyor ve tekrar gönderiliyordu | `app.claim_delivery_for_sending` — gönderimden hemen önce talep; `claimed_at` ile eski talep geri alınabiliyor |
| **Sessizlik dedektörü** | Yalnızca `documents`'a bakıyordu; mevzuat.gov.tr `legislation_updates`'e yazdığı için **hiç görünmüyordu** | İki tabloyu birlikte sayıyor |
| **Ölü adam düğmesi** | `.env.example`'da tarif ediliyordu, kodu yoktu | Worker dakikada bir, veritabanı cevap verdikten sonra ping atıyor |
| **P3 alarmları** | Hesaplanıp tabloya yazılıyor, kimseye iletilmiyordu | Günlük Telegram özeti (09:00 TR) |
| **"Üstlendim" düğmesi** | Her alarmda görünüyordu, hiçbir şey yapmıyordu | Long-poll ile okunuyor; ilk basan üstleniyor, diğerlerine kim aldığı bildiriliyor |

**Kırmızı çizgiler artık deneniyor, okunmuyor.** `packages/db/src/red-lines.live.test.ts`
ve `fanout.live.test.ts` yasak işlemleri gerçekten yapmayı deniyor ve
veritabanının reddetmesini şart koşuyor; her test geri alınan bir transaction
içinde koşuyor. `apps/api/src/authentication.test.ts` her ürün ucunu kimliksiz
çağırıp reddedilmesini bekliyor. `packages/fetcher/src/http.server.test.ts`
nezaket katmanını gerçek bir HTTP sunucusuna karşı çalıştırıyor.

**Bekleyenler ve sebepleri:**

- **22 kaynağın adaptörü yok, bu yüzden `paused`.** Yalnızca Resmî Gazete
  çekilebiliyor. Katalog artık bunu dürüstçe söylüyor (migration
  `20260908160000`): `active` işaretli 23 kaynak, cron'un beş dakikada bir
  işlenemeyen 23 iş kuyruğa atması demekti — günde ~6.600 başarısız iş ve o
  kadar alarm. Bir adaptör yazıldığında o commit'in son satırı
  `status = 'active'` olur.
- ~~**Tetikleyici testlerinin bir kısmı hâlâ statik.**~~ **Kapatıldı 2026-09-10:**
  `packages/db/src/red-lines.live.test.ts` yasak işlemleri gerçekten deniyor ve
  veritabanının reddetmesini şart koşuyor. Her test geri alınan bir transaction
  içinde koşar, veritabanına hiçbir şey bırakmaz; `DATABASE_URL` yoksa süit
  atlanır.

  İlk koşuşta **gerçek bir açık buldu**: kırmızı çizgi #2 onayın alıcı listesini
  de kapsadığını söylüyor, `drafts.approved_recipient_digest` tam bunun için
  yazılıyordu ve **hiçbir yerde okunmuyordu**. Statik test bunu onaylamıştı —
  çünkü metin olarak, karşılaştırılmayan bir özet ile zorunlu kılınan bir özet
  ayırt edilemez. `app.assert_delivery_is_permitted` artık hem alıcının onaylı
  listede olmasını hem de listenin onaydan beri değişmemiş olmasını arıyor
  (migration `20260910180000`).
- ~~**Microsoft Graph adaptörü yazılmadı.**~~ ~~**Kapatıldı 2026-09-14.**~~
  **Kaldırıldı 2026-09-25:** Gmail ve Microsoft Graph adaptörlerinin ikisi de
  silindi ve yerlerine tek bir SMTP bağlantısı geldi
  (`packages/delivery/src/smtp.ts`, migration `20260925102000`). Gerekçe, kapsam
  değil erişimdi: OAuth sağlayıcı başına kurulum ister ve kendi alan adını kendi
  sunucusunda barındıran bir büroya hiçbir şey sunmuyordu. `EmailSender` arayüzü
  yerinde duruyor — bir uygulaması var ve önce üç vardı; arayüz zaten çokluk
  için değil, taşıma katmanının taslak nedir bilmemesi içindi.
- **Kimlik doğrulama bizim** (2026-09-25, migration `20260925101000`): giriş adı
  ve şifre, `AUTH_JWT_SECRET` ile imzalanan kısa ömürlü erişim jetonu, döndürülen
  yenileme jetonu. Supabase yalnızca veritabanı barındırıyor. Boşsa bütün ürün
  uçları 501 döner.
