# Veri Alım Dayanıklılığı — Yedek Planlar ve Yoklama Ritmi

**Kural:** Bir kaynaktan veri çekilemediğinde sistem **asla sessizce boş dönmez.**
Ya bir sonraki plana geçer, ya da bir insana haber verir. Sessiz arıza bu üründe
en tehlikeli hatadır: hukukçu hiçbir şey gelmediğini fark etmez, müvekkil kritik
bir mevzuat değişikliğini kaçırır, suç bizde kalır.

---

## 1. Yedek plan zinciri

Her kaynağın sıralı bir strateji zinciri vardır. Bir plan başarısız olursa
otomatik olarak bir sonrakine geçilir; hangi planın işe yaradığı
`documents.retrieved_via` alanına yazılır, yani hangi belgenin hangi yoldan
geldiği her zaman bilinir.

| Plan | Strateji | Örnek |
|---|---|---|
| **A** | Birincil kanal | Resmî Gazete: `/fihrist?tarih=YYYY-MM-DD` |
| **B** | Aynı içeriğe alternatif yol | Aynı günün tam PDF nüshası: `eskiler/YYYY/MM/YYYYMMDD.pdf` |
| **C** | Gerçek tarayıcı (Playwright) | JS ile render edilen sayfa; asset'ler bloklanır |
| **D** | Ayna / ikincil kaynak | Mevzuat Bilgi Sistemi, KAP, kurumun e-bülteni |
| **E** | **İnsan kuyruğu** | Operatöre görev + alarm: "bu kaynak çekilemedi, elle kontrol" |

**Plan E asla atlanmaz.** Zincirin sonu "pes et" değil, "bir insana söyle"dir.

### Zincirin davranış kuralları

- **Geçiş sessiz değildir:** A başarısız olup B çalıştıysa bu `fetch_attempts`'e
  yazılır ve günlük sağlık raporunda görünür. Ürün çalışmaya devam eder ama
  yedekte olduğumuzu biliriz.
- **Kalıcı bozulma terfi ettirir:** Plan A üst üste N kez (varsayılan 3 gün)
  başarısız olursa B geçici olarak birincil hale gelir ve operatöre "A planı
  bozuldu, parser güncellenmeli" uyarısı gider. Böylece her seferinde boşuna A
  denenmez.
- **Zincir nezaket bütçesini paylaşır:** B, C, D denemeleri de domain'in günlük
  istek bütçesinden düşer. Yedek plan, kurumu daha çok yormanın bahanesi olamaz.
- **C planı pahalıdır:** Tarayıcı açmak hem yavaş hem yüklü. Sadece A ve B
  gerçekten başarısız olduğunda çalışır, spekülatif olarak değil.
- **D planı içerik eşitliğini doğrular:** Ayna kaynaktan gelen metin, birincil
  kaynakla aynı belgeyi mi anlatıyor? İçerik hash'i farklı olacağı için
  `official_ref` (Resmî Gazete sayısı, karar no) üzerinden eşleştirilir.

### Hata türüne göre davranış

Her hata aynı değildir; zincire geçmeden önce hatanın ne olduğuna bakılır:

| Durum | Anlamı | Davranış |
|---|---|---|
| `429`, `503` + `Retry-After` | Bizi yavaşlat diyor | **Zincire geçme.** `Retry-After`a uy, üstel backoff ile aynı planı tekrar dene |
| Zaman aşımı, bağlantı hatası | Geçici olabilir | 3 deneme, üstel backoff; sonra bir sonraki plan |
| `403`, `401` | Engellendik | **Hemen bir sonraki plan** + operatöre alarm (WAF davranışı değişmiş olabilir) |
| `404` | Sayfa yapısı değişmiş | Bir sonraki plan + parser inceleme görevi |
| `200` ama ayrıştırma boş | **En sinsi hata** | Bir sonraki plan + alarm. Sayfa geldi ama anlamadık: parser kırılmış demektir |
| Ardışık N hata | Kaynak bizi istemiyor olabilir | **Devre kesici** domaini 24 saat dondurur, operatöre alarm |

`200` alıp boş ayrıştırmak özellikle önemlidir: HTTP başarılı olduğu için naif
bir sistem bunu hata saymaz ve sessizce hiçbir şey üretmez. Bizde bu açıkça
başarısızlık sayılır.

---

## 2. Yoklama ritmi — "genel"e güvenmemek

Kurumların yayın saatleri belgelenmiş değil ve istisnalar olur: bir tebliğ gece
yarısı, bir kurul kararı cumartesi çıkabilir. Bu yüzden **iki katmanlı** yoklarız.

### Katman 1 — Öğrenilen pencere (sık)

Her kaynağın `schedule_seed` ile başlayan, gözlemlenen gerçek yayın zamanlarından
öğrenilen bir penceresi var (`sources.learned_window`). Haftalık bir iş, son 90
günün yayın zamanlarının **P10–P90 aralığını** hesaplayıp pencereyi günceller.

Pencere içinde sık yoklanır (kaynağa göre 15–60 dakikada bir).

### Katman 2 — Güvenlik yoklaması (seyrek ama hiç durmaz)

**Pencere dışında da yoklama durmaz.** "Genelde şu saatte yayınlıyorlar" bilgisi
bir tahmindir; tahmine güvenip kapatmak, istisnayı tamamen kaçırmak demektir.

| Zaman | Sıklık | Maliyet |
|---|---|---|
| Öğrenilen pencere içinde | 15–60 dk | Normal |
| Pencere dışında (gündüz) | **4 saatte bir** | Tek indeks isteği |
| Gece + hafta sonu | **6 saatte bir** | Tek indeks isteği |
| Her gün sabah | 1 kez tam tarama | Kaçan var mı diye |

Güvenlik yoklaması ucuzdur çünkü tek bir indeks sayfası çekip **içerik hash'ini**
karşılaştırır. Değişiklik yoksa hiçbir şey yapılmaz — ne ayrıştırma, ne AI
çağrısı, ne veritabanı yazımı. Günde birkaç ek istek, kurumu yormaz ama istisnai
yayını yakalar.

> Bu, nezaket sözleşmesiyle çelişmez: domain başına günlük istek bütçesi hâlâ
> geçerli, eşzamanlılık hâlâ 1, istekler arası bekleme hâlâ ≥5 sn. Güvenlik
> yoklaması bütçenin içinden harcanır.

### Yayın takvimi bilinen kaynaklar

Bazı kurumlar takvimini önceden ilan eder (TCMB PPK toplantıları, TÜİK veri yayın
takvimi). Bu kaynaklarda pencere o günlerde daraltılıp sıklaştırılır, diğer
günlerde gevşetilir. Takvim `sources.schedule_seed` içinde tutulur.

---

## 3. Ölü adam düğmesi

Yedek planlar bir kaynağın çekilememesini çözer. Ama **hiç hata vermeden hiçbir
şey üretmemek** ayrı bir arıza türüdür ve daha tehlikelidir.

- Bir kaynağın öğrenilen penceresi geçtiği hâlde **hiç belge gelmediyse**:
  operatöre alarm, büroya "bu kaynakta bugün yayın görünmüyor" bilgisi.
- Bir kaynak **normalde günde ~N belge** üretiyorken bugün 0 ürettiyse: alarm.
  Beklenen hacimden sapma, sessiz parser kırılmasının en erken işaretidir.
- **Haftalık sağlık raporu:** hangi kaynak hangi planla çalışıyor, kaç belge
  işlendi, kaç taslak onay bekliyor, kaç gönderim yapıldı.

---

## 4. Bir kaynak eklerken

Yeni adaptör yazarken zincir baştan tanımlanır. Sıra şu:

1. **Önce e-bülten ara.** Kurumun duyuru aboneliği varsa `kaynak@mevzudar.com`
   ile abone ol → Plan A `imap` olur, kazıma hiç olmaz.
2. **Sonra yapısal yol ara.** Deterministik URL, PDF, sitemap, resmî API.
3. **En son tarayıcı.** Ve tarayıcı seçildiyse gerekçesi `sources.notes_tr`
   alanına yazılır — "denedim, başka yolu yoktu" kaydı.
4. **B ve D planlarını da tanımla.** Tek yollu bir adaptör tamamlanmış sayılmaz.
5. **Fixture kaydet.** Testler canlı siteye istek atmaz; kaydedilmiş HTML/PDF ile
   çalışır. Her kaynak için en az bir "site değişti" regresyon fixture'ı.
6. **Kuruma whitelist bildirimi** gönder (kim olduğumuz, IP, istek profili).

---

## 5. Sağlanan izlenebilirlik

Hukukçu bir taslağı onaylarken şunları görebilmelidir, çünkü imzasını atacak olan
odur:

- **Ne özetlendi:** kaynak belgenin tam metni (`documents.body_text`).
- **Nereden alındı:** kurum adı, belgenin resmî URL'i (`documents.source_url`),
  resmî sayı/karar no (`official_ref`), yayın tarihi.
- **Hangi yoldan alındı:** `retrieved_via` — A planı mı, yedek mi.
- **Hangi cümleye dayanıyor:** her özet iddiası `summary_citations` üzerinden
  kaynak metindeki birebir alıntıya bağlanır; alıntı metinde bulunamazsa özet
  reddedilir ve yeniden üretilir.
- **Ham hâli:** AI'ın ürettiği düzenlenmemiş özet (`summaries.body_tr`), hukukçunun
  düzenlediği hâlin (`drafts.body_tr`) yanında durur. Orijinal asla kaybolmaz.

---

## 6. Uygulama durumu (2026-09-14)

Zincirin tamamı her kaynakta yok; olan ve olmayan açıkça:

| Parça | Durum |
|---|---|
| **Resmî Gazete, A → B** | **Var.** A: `/fihrist?tarih=`. B: kurumun yirmi yıldır yayımladığı eski tip günlük dizin, `eskiler/YYYY/MM/YYYYMMDD.htm` (mükerrerler `…M3.htm`). B aynı kalem sayfalarına aynı sırayla bağlanıyor; kayıtlı üç sayıda A ile birebir aynı sonucu verdi (7/7, 34/34, 28/28). Belge `retrieved_via = structured/b` ile işaretlenir, geçiş `crawl_runs.plan_used`'a yazılır. |
| B'ye ne zaman geçilir | A'nın **sayfası** bozuksa: 5xx, 404, boş ayrıştırma, ya da başlığı olan ama hiç kalemi olmayan sayı (kayıtlı yeniden tasarım fixture'ı; Gazete boş sayı yayımlamaz). |
| B'ye ne zaman **geçilmez** | 403/401 ve 429/503: kurum "hayır" ya da "yavaşla" demiş; başka yoldan denemek kaçınmadır. Zaman aşımı/bağlantı hatası: B aynı sunucuda. Kendi nezaket katmanımızın ya da robots.txt'in reddi. |
| Gazete alarmları | A bozuk ama B kurtardı → p3 (kendiliğinden düzelebilir: 5xx/404) ya da p2 (düzelmez: boş ayrıştırma). İki yol da bozuk → **p1**. Ret (403) → hemen; yayın penceresi açıksa ya da bir saat içinde açılacaksa p1, değilse p2. A yeniden kalem okuyunca hepsi kendiliğinden kapanır. Karar `@mr/fetcher`'daki `decideAlert` politikasıyla verilir (yazılmış, test edilmiş, o güne kadar hiçbir yerden çağrılmıyordu). |
| **Devre kesici alarmı** | **Var** (`20260914170000`). Art arda 5 başarısız istek → domain 24 saat dondurulur **ve** p2 gelir: hangi kaynaklar, son hata ne. İlk başarılı istek hem devreyi hem alarmı kapatır. Önceden alarm yoktu; ilk haber günler sonra sessizlik kontrolünden geliyordu. |
| **Liste bazlı alarm** | **Var.** Birden çok listesi olan kaynakta (BDDK 4, GİB 3, KVKK/HMB/Danıştay 2) bir liste ret ya da boş ayrıştırma verirse o liste için hemen p2. Diğer listeler çalıştığı için ne sessizlik kontrolü ne devre kesici bunu görürdü. Liste yeniden okununca kapanır. |
| robots.txt alarmı | **Düzeltildi.** Önem derecesi veritabanında olmayan `'warning'` olarak yazılmıştı; alarm üretmek yerine hata fırlatıyordu. |
| Diğer kaynaklarda B planı | **Yok.** Ölçülmüş ikinci bir yol yok. Karşılığı içerikte: kanun, yönetmelik, tebliğ ve Cumhurbaşkanı kararları Resmî Gazete'de de yayımlanır, yani kurum sitesi düşse de bu metinler Gazete'den gelir. Duyuru, taslak, özelge, Gazete'de yayımlanmayan kurul kararları ve mahkeme kararları ise yalnız kendi sitesinden gelir. |
| C (tarayıcı) | Yalnız TCMB'de, birincil yol olarak. |
| D (ayna) | Mevzuat Bilgi Sistemi bağımsız bir kaynak olarak çalışıyor (yeni mevzuatın adlarını listeler); Gazete'yle otomatik çapraz kontrol **yok**. |
| E (insan) | Alarm → Telegram. **Nöbetçi var** (`20260918130000`): `app.watchdog_run`, on dakikada bir `pg_cron` ile koşar ve arıza varsa `pg_net` ile doğrudan Telegram'a yazar — işçiye, kuyruğa ya da herhangi bir uygulama sürecine dokunmadan. Veritabanının kendisi ölürse bu da susar; onu dış izleyici (`HEALTHCHECK_PING_URL`) yakalamalı — kontrol listesi 4.2 ve 4.8. |

---

## 7. Nöbetçi — neden içeride değil de veritabanında (2026-09-18)

Sekiz gün boyunca sistem ölüydü ve **hiçbir alarm gitmedi.** Alarmlar eksik
değildi: yazılmış, test edilmiş ve doğruydular. Sorun onları kimin
gönderdiğiydi. `push-operator-alerts` iki dakikada bir kuyruğa iş atıyor,
gönderen işçi. Ölü olan da işçiydi. Yani kesintiyi haber verecek her alarm,
kesintinin arkasındaki kuyrukta bekledi.

**İzlediği şeyle aynı arıza alanını paylaşan bir izleyici, izleyici değildir;
aynı bahsin ikinci kopyasıdır.**

Çalışmaya devam ettiği kanıtlanan tek bileşen veritabanıydı: `pg_cron` sekiz gün
boyunca zamanında ateşledi — 58 mesajın kuyrukta birikmesinin sebebi tam olarak
bu. Nöbetçi de oraya kondu.

`app.watchdog_findings()` üç soru sorar, çünkü kesinti üç farklı yüz takar ve
yalnızca birincisini bir şey fark ediyordu:

1. **Hiçbir işçi haber vermiyor** (20 dk) — süreç gitmiş.
2. **Bir kuyrukta bir saatten eski mesaj var** — süreç ayakta ama takılmış.
3. **12 saattir hiçbir kaynağa istek yok** — ikisi de iyi görünüyor, hiçbir şey akmıyor.
   Veri çekimi bilerek durdurulduysa (`PAID_WORK_PAUSED`) bu arıza sayılmaz:
   nöbetçi bunu, **şu an canlı olan her işçinin** kalp atışında bildirdiği
   `paidWorkPaused` bilgisinden okur (`20260922100000`). Susmuş bir işçinin
   "durduruldu" demesi geçmez; canlı iki işçi çelişirse bulgu yine konuşur.

Sistem çalışıyorsa hiçbir satır dönmez; sessizlik "iyi" demektir. Arıza varsa
`app.watchdog_run()` en fazla **3 saatte bir** konuşur: bir haftalık kesinti
birkaç saatte bir mesaj üretmeli, on dakikada bir değil — ikincisi gürültüden
ayırt edilemez, susturulur ve sonraki kesinti yine sekiz gün fark edilmez.

Kimlik bilgileri `app_settings` içinde (Supabase Vault değil: veri katmanı
TR'ye taşınabilmeli). Telegram yapılandırılmamışsa uyarı yine de
`watchdog_notices`'e yazılır — telefonu olmayan nöbetçi de kaydı tutar.

