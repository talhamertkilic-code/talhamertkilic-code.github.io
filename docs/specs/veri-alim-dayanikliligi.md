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

1. **Önce e-bülten ara.** Kurumun duyuru aboneliği varsa `kaynak@mevzuatradar.com`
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
