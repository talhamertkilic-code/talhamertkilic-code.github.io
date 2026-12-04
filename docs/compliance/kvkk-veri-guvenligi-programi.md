# KVKK Veri Güvenliği Programı — Mevzudar

**Amaç:** 2024/1718 sayılı Kurul kararındaki gibi bir veri ihlali yaşamamak ve idari
para cezası almamak.

Bu belge, KVKK Kurulunun fiilen ceza kestiği eksiklikleri tek tek alıp her birinin bu
üründe nasıl karşılandığını yazar. Kontrol listesi değil, **taahhüt listesidir**: her
maddenin bir sahibi, bir kanıtı ve bir tekrar periyodu vardır.

---

## 0. Neden bu kadar ciddiye alıyoruz

### 0.1 Emsal karar: 09.10.2024 tarih, 2024/1718 sayılı Kurul kararı

Bir kozmetik şirketinin ağ sunucusuna trojan bulaştı, saldırganlar kişisel verileri ele
geçirip fidye istedi. Etkilenen veri: 325 nüfus cüzdanı fotokopisi / ikamet izin belgesi,
107 marka elçisinin kimlik ve iletişim bilgisi, çalışan bilgileri.

**Ceza: 500.000 TL** (KVKK m.12/1 ve m.18/1-b).

Kurul cezayı saldırının gerçekleşmiş olmasına değil, **önceden alınmamış dört tedbire**
dayandırdı:

| # | Kurulun tespit ettiği eksik |
|---|---|
| 1 | **EDR (uç nokta tespit ve yanıt) çözümü yoktu** — ağda düzenli tarama yapan ve tehditleri tespit edecek ürün kullanılmıyordu |
| 2 | **Risk analizi yetersizdi** — potansiyel riskler belirlenip önlem planlanmamıştı |
| 3 | **Zafiyet taraması ve sızma testi yapılmamıştı** — ihlal öncesine ait güvenlik tarama raporu sunulamadı |
| 4 | **Güvenlik izleme prosedürü yoktu** — log kayıtları ve resmî raporlama prosedürü yetersizdi |

**Çıkarılacak ders:** Kurul "saldırıya uğradın mı" diye bakmıyor, **"saldırıdan önce ne
yapmıştın, bunu belgeleyebiliyor musun"** diye bakıyor. Ceza, kanıtlanamayan özenin
cezasıdır. Bu yüzden aşağıdaki her maddenin bir **kanıt** sütunu var.

### 0.2 Bizim maruziyetimiz — 2026 tutarları

2026 yeniden değerleme oranı %25,49. **KVKK m.12 (veri güvenliği) ihlalinde idari para
cezası: 256.357 TL – 17.092.242 TL.**

Ve kritik nokta: **"biz sadece veri işleyeniz" diye sıyrılamayız.** KVKK m.12/2 uyarınca
veri sorumlusu (hukuk bürosu) ile veri işleyen (biz) güvenlik tedbirlerinin alınmasından
**müştereken sorumludur.** Ceza doğrudan bize de kesilebilir.

### 0.3 Bu üründe gerçekten değerli olan varlıklar

Neyi koruduğumuzu bilmeden koruyamayız. Saldırgan gözüyle sıralama:

| Sıra | Varlık | Neden kritik | Nerede |
|---|---|---|---|
| **1** | **Büroların posta kutusu şifreleri** | Çalınırsa saldırgan **hukuk bürosunun adresinden e-posta gönderir**. Müvekkillere sahte "acil ödeme" talimatı gidebilir. Bu veri ihlalinden beter — kimlik ele geçirmedir. 2026-09-25'e kadar bu varlık OAuth yenileme belirteciydi; SMTP'ye geçişle şifreye dönüştü, risk aynı kaldı. | `email_accounts.smtp_password_ciphertext` (AES-256-GCM, AAD = org id; anahtar ortam değişkeninde, mr_app okuyamaz) |
| **2** | Müvekkil e-posta adresleri + segment | Kimin hangi büronun müvekkili olduğu bilgisi. Segment (`yatırımcı`) tek başına ticari istihbarattır. | `recipients` |
| 3 | Gönderim logları | Kime ne zaman ne konuda yazıldığı → müvekkil ilişkisi haritası | `deliveries` |
| 4 | Kullanıcı hesapları | Panele erişim. 2026-09-25'ten beri yalnızca giriş adı ve scrypt özetleri; e-posta adresi tutulmuyor, dolayısıyla çalınacak bir kimlik listesi de yok | `users`, `auth_sessions`, `memberships` |
| 5 | Taslak içerikleri | Hukukçunun düzenlemeleri; ticari sır değil ama gizli | `drafts` |

> Mevzuat metinleri ve özetler kamuya açıktır, kişisel veri değildir. Sistemin en büyük
> bölümü aslında düşük riskli. Risk yukarıdaki beş tabloda yoğunlaşıyor — savunmayı
> oraya yığıyoruz.

---

## 1. Kurulun cezalandırdığı dört eksiğe birebir karşılık

### 1.1 EDR / uç nokta ve çalışma zamanı tehdit tespiti

Kararda ceza, "ağda düzenli tarama yapan ve tehdit tespit eden ürünün kullanılmamasına"
dayandırıldı. Bizim mimarimiz klasik sunucu ağı değil (konteyner + yönetilen servis),
dolayısıyla eşdeğerini kurmalıyız:

| # | Tedbir | Kanıt | Periyot |
|---|---|---|---|
| 1.1.1 | Üretim iş yükleri kalıcı VM'de değil, **değişmez (immutable) konteynerlerde** çalışır; her deploy sıfırdan imaj. Trojanın yerleşeceği kalıcı disk yok. | Deploy pipeline logu | Her deploy |
| 1.1.2 | Konteynerler için **çalışma zamanı tehdit tespiti** (platformun runtime security özelliği veya Falco benzeri) etkin | Alarm konfigürasyonu | Sürekli |
| 1.1.3 | **Üretime SSH/kabuk erişimi kapalı.** Hata ayıklama log ve metrik üzerinden. | Erişim politikası | Sürekli |
| 1.1.4 | Temel imaj **haftalık** yeniden derlenir, güvenlik yamaları alınır | CI job kaydı | Haftalık |
| 1.1.5 | **Geliştirici makinelerinde** disk şifreleme + güncel EDR zorunlu (üretim sırlarına erişen her cihaz) | Cihaz envanteri | Çeyreklik |
| 1.1.6 | Kötü amaçlı bağımlılık taraması CI'da bloklayıcı | CI raporu | Her PR |

### 1.2 Risk analizi

Kurul "potansiyel risklerin belirlenmesi ve önlem planlanması konusunda yeterli özen
gösterilmediğini" tespit etti. Yani **yazılı bir risk analizinin varlığı** aranıyor.

| # | Tedbir | Kanıt | Periyot |
|---|---|---|---|
| 1.2.1 | **Kişisel Veri Envanteri (ROPA):** hangi veri, hangi amaçla, hangi hukuki sebeple, ne kadar süre, kime aktarılıyor | `veri-envanteri.md` | Çeyreklik |
| 1.2.2 | **Risk kaydı:** her varlık için tehdit, olasılık, etki, tedbir, artık risk | `risk-kaydi.md` | Çeyreklik |
| 1.2.3 | Büroların posta kutusu şifreleri için **ayrı ve derin risk analizi** — en yüksek etkili varlık (§0.3) | Risk kaydında ayrı bölüm | Çeyreklik |
| 1.2.4 | Her yeni özellik için **hızlı DPIA:** yeni kişisel veri var mı, yeni aktarım var mı, saklama süresi tanımlı mı | PR şablonundaki uyum listesi | Her özellik |
| 1.2.5 | Yıllık kapsamlı gözden geçirme ve üst yönetim onayı | İmzalı rapor | Yıllık |

### 1.3 Zafiyet taraması ve sızma testi

Kurul, "ihlal öncesine ait güvenlik tarama raporu sunulamadığını" özellikle vurguladı.
**Rapor yoksa yapılmamış sayılıyor.**

| # | Tedbir | Kanıt | Periyot |
|---|---|---|---|
| 1.3.1 | **Bağımlılık zafiyet taraması** CI'da bloklayıcı; kritik/yüksek açık varsa merge yok | CI raporu (arşivlenir) | Her PR |
| 1.3.2 | **SAST** — enjeksiyon, sır sızıntısı, güvensiz kripto | CI raporu | Her PR |
| 1.3.3 | **Konteyner imajı zafiyet taraması** (Trivy vb.) | Tarama raporu | Her deploy + haftalık |
| 1.3.4 | **Dış yüzey zafiyet taraması** (API + web) | Tarihli rapor | **Çeyreklik** |
| 1.3.5 | **Bağımsız sızma testi** — özellikle kiracı izolasyonu ve OAuth token saklama | Pentest raporu + bulgu kapatma | **Yıllık** ve büyük mimari değişiklikten sonra |
| 1.3.6 | Bulgu kapatma SLA: kritik 7 gün, yüksek 30 gün | Bulgu takip tablosu | Sürekli |

> Bu raporlar **arşivlenir ve tarihlidir.** Kurul incelemesinde ilk istenecek şey budur.

### 1.4 Güvenlik izleme ve log prosedürü

| # | Tedbir | Kanıt | Periyot |
|---|---|---|---|
| 1.4.1 | **Merkezî yapılandırılmış log** (pino → toplayıcı): uygulama, veritabanı, kimlik doğrulama | Log platformu | Sürekli |
| 1.4.2 | **Loglarda kişisel veri yok.** E-posta loglanmaz, `pseudonymiseEmail()` takma adı yazılır. Kural kodda uygulanır. | `packages/core/src/util/redact.ts` + test | Sürekli |
| 1.4.3 | **`audit_log` tablosu:** kim, ne zaman, hangi kayda ne yaptı. 3 yıl saklanır. | `packages/db/src/schema/compliance.ts` | Sürekli |
| 1.4.4 | Loglar **append-only** ve ayrı erişim yetkisiyle korunur | Erişim politikası | Sürekli |
| 1.4.5 | **Alarm kuralları:** olağandışı toplu okuma, çok sayıda başarısız giriş, yeni ülkeden yönetici girişi, OAuth token'a toplu erişim, RLS ihlali denemesi | Alarm konfigürasyonu | Sürekli |
| 1.4.6 | **Yazılı olay müdahale prosedürü** — Kurulun aradığı "resmî raporlama prosedürü" (§4) | `olay-mudahale-plani.md` | Yıllık tatbikat |
| 1.4.7 | Log saklama: güvenlik logları en az 1 yıl, denetim logu 3 yıl | Retention politikası | Sürekli |

---

## 2. KVKK Veri Güvenliği Rehberi — teknik tedbirler

### 2.1 Yetki ve erişim

| # | Tedbir |
|---|---|
| 2.1.1 | **En az yetki ilkesi.** API veritabanına tablo sahibi olmayan `mr_app` rolüyle bağlanır; RLS bu rol için zorlanır. |
| 2.1.2 | **RLS ile kiracı izolasyonu.** `org_id` taşıyan her tablo satır düzeyinde kilitli. İzolasyon uygulama kodunun insafına bırakılmaz. |
| 2.1.3 | Üretim veritabanına doğrudan insan erişimi yok; gerekirse süreli, gerekçeli, loglanan break-glass erişimi |
| 2.1.4 | Panelde **rol ayrımı:** `assistant` taslak hazırlar ama onaylayamaz; `lawyer` onaylar; `owner` faturalama ve üye yönetimi |
| 2.1.5 | Personel çıkışında erişimler aynı gün kapatılır; çeyreklik erişim gözden geçirmesi |
| 2.1.6 | Yönetici hesaplarında **MFA zorunlu** |

### 2.2 Şifreleme ve sır yönetimi

| # | Tedbir |
|---|---|
| 2.2.1 | **Aktarımda:** her yerde TLS 1.2+, HSTS; iç servisler arası da şifreli |
| 2.2.2 | **Durağan halde:** veritabanı ve yedekler disk düzeyinde şifreli |
| 2.2.3 | **OAuth refresh token'ları alan düzeyinde ayrıca şifrelenir** (AES-256-GCM, `TOKEN_ENCRYPTION_KEY`). Veritabanı dökümü sızsa bile token kullanılamaz. **Tek en önemli teknik tedbirimiz.** |
| 2.2.4 | Şifreleme anahtarı veritabanından **ayrı** yerde (secret manager); koda ve repoya asla girmez |
| 2.2.5 | Anahtar rotasyon prosedürü tanımlı; yıllık rotasyon |
| 2.2.6 | Parola tutmamayı tercih ederiz (OAuth/SSO); tutulursa Argon2id |
| 2.2.7 | `.env` git'e girmez; repoda sır taraması CI'da bloklayıcı |

### 2.3 Veri minimizasyonu — en ucuz güvenlik

Toplanmayan veri sızmaz. Bu ürünün en güçlü savunması.

| # | Tedbir |
|---|---|
| 2.3.1 | Alıcıdan **yalnızca e-posta ve segment** (ve onay kaydı) alınır; ad 2026-09-11'de şemadan çıktı. Kullanıcıdan yalnızca e-posta; kullanıcı adı ve büro adı 2026-09-13'te şemadan çıktı. Telefon, T.C. kimlik no, adres, doğum tarihi, fatura bilgisi **şemada bile yok.** |
| 2.3.2 | **Claude'a asla kişisel veri gitmez.** Özet girdisi yalnızca kamuya açık mevzuat metni; alıcı adı gönderim anında şablon değişkeniyle bizde eklenir. |
| 2.3.3 | **Gmail okuma yetkisi hiç istenmez**, sadece `gmail.send`. Okunamayan veri sızamaz. |
| 2.3.4 | Özel nitelikli kişisel veri (sağlık, ceza mahkûmiyeti, din, sendika…) **hiç işlenmez**; ürün buna izin vermez |
| 2.3.5 | Test/staging ortamlarında **gerçek kişisel veri kullanılmaz**; sentetik veri üretilir |

### 2.4 Yedekleme ve iş sürekliliği

| # | Tedbir |
|---|---|
| 2.4.1 | Günlük otomatik yedek, şifreli, üretimden ayrı erişim alanında |
| 2.4.2 | **Yedekten geri dönüş çeyreklik test edilir.** Test edilmemiş yedek, yedek değildir. |
| 2.4.3 | Fidye senaryosuna karşı **değiştirilemez (immutable) / sürüm korumalı** yedek — 2024/1718'deki saldırı tam olarak fidye saldırısıydı |
| 2.4.4 | RTO/RPO yazılı olarak tanımlı |

### 2.5 Uygulama güvenliği

| # | Tedbir |
|---|---|
| 2.5.1 | Dış dünyadan gelen **her veri zod ile doğrulanır** (HTTP, webhook, AI çıktısı, env) |
| 2.5.2 | Parametreli sorgular (Drizzle); string birleştirmeyle SQL yazılmaz |
| 2.5.3 | API'de hız sınırı ve kaba kuvvet koruması |
| 2.5.4 | Webhook'larda **imza doğrulama + idempotency** (`processed_webhook_events`) |
| 2.5.5 | Güvenlik başlıkları: HSTS, CSP, `X-Content-Type-Options`, `Referrer-Policy` |
| 2.5.6 | Hata mesajları yığın izi veya iç detay sızdırmaz (`AppError.expose`) |
| 2.5.7 | Kiracı izolasyonu için **otomatik regresyon testi**: A kiracısı B'nin verisini görebiliyor mu |

---

## 3. İdari tedbirler

| # | Tedbir | Kanıt |
|---|---|---|
| 3.1 | **VERBİS kaydı** yapılır ve güncel tutulur | Kayıt belgesi |
| 3.2 | **Kişisel Veri İşleme Envanteri** hazırlanır | `veri-envanteri.md` |
| 3.3 | **Saklama ve İmha Politikası** — süreler `retention_policies` tablosunda veri olarak, cron ile uygulanır | Politika + cron |
| 3.4 | **Aydınlatma metinleri:** (a) büro kullanıcıları için bizim metnimiz, (b) müvekkiller için büronun kullanacağı şablon | Yayımlanmış metinler |
| 3.5 | **Veri İşleyen Sözleşmesi (DPA)** — onboarding'in zorunlu adımı. `organizations.dpa_accepted_at` boşsa alıcı eklenemez. | İmzalı sözleşme + kod kontrolü |
| 3.6 | **Alt veri işleyen envanteri:** Supabase, Anthropic, ESP, İyzico, log platformu — her biri için sözleşme ve aktarım dayanağı | `alt-isleyenler.md` |
| 3.7 | **Gizlilik taahhütnameleri** — kişisel veriye erişen her personel | İmzalı taahhüt |
| 3.8 | **Yıllık KVKK farkındalık eğitimi** | Katılım kaydı |
| 3.9 | **Disiplin süreci** — politikaya aykırılığın sonucu yazılı | Politika |
| 3.10 | **İlgili kişi başvuru kanalı** ve 30 günlük yanıt takibi (`dsr_requests.due_at`) | Tablo + süreç |

---

## 4. Veri ihlali müdahale planı

2024/1718'de Kurulun aradığı "resmî raporlama prosedürü" budur. **Yazılı olmalı ve
tatbikatı yapılmalı.**

### 4.1 Süreler — kaçırılırsa ayrı ceza konusu

| Kime | Ne zaman | Dayanak |
|---|---|---|
| **Kuruma** | İhlali öğrendiğimizden itibaren gecikmeksizin, **en geç 72 saat** | Kurul 24.01.2019 / 2019/10 |
| **İlgili kişilere** | Etkilenenler belirlendikten sonra **makul en kısa sürede**, doğrudan | KVKK m.12/5 |
| **Veri sorumlusuna (hukuk bürosuna)** | **Gecikmeksizin.** Biz veri işleyeniz; Kuruma bildirimi onlar yapacak. Sözleşmeye **24 saat** olarak yazılır. | DPA |

İlgili kişiye yapılan bildirimin asgari unsurları Kurulun 18.09.2019 tarih ve
**2019/271** sayılı kararında sayılmıştır; şablonumuz bu unsurları içerir.

### 4.2 Adımlar

1. **Tespit ve kayıt** — alarm veya ihbar; saat kaydedilir (72 saat buradan işler).
2. **Sınırlama** — etkilenen kimlik bilgileri iptal edilir. **OAuth token'ları söz
   konusuysa tüm token'lar derhal iptal edilir**, bürolar bilgilendirilir.
3. **Kanıt koruma** — loglar dondurulur, imaj alınır; kanıt bozulmadan müdahale.
4. **Kapsam belirleme** — hangi veri, kaç kişi, hangi kiracılar.
5. **Veri sorumlularına bildirim** (24 saat) — etkilenen her büroya.
6. **Kuruma bildirim** (72 saat) — büro yapar, biz tüm teknik bilgiyi sağlarız.
7. **İlgili kişilere bildirim** — 2019/271 asgari unsurlarıyla.
8. **Kök neden analizi ve kalıcı düzeltme.**
9. **İhlal kayıt defterine işleme** — Kurul her ihlalin kaydını bekler.
10. **Tatbikat** — yılda en az bir masabaşı senaryo çalışması, raporlanır.

### 4.3 En kötü senaryomuz ve karşılığı

**Senaryo:** OAuth refresh token veritabanı sızar → saldırgan hukuk bürolarının
adresinden müvekkillere sahte e-posta gönderir.

**Karşılık:** (a) token'lar alan düzeyinde AES-256-GCM ile şifreli, anahtar ayrı yerde
(§2.2.3); (b) sadece `gmail.send` yetkisi var, posta kutusu okunamaz; (c) tek tıkla tüm
token'ları iptal eden acil durum düğmesi; (d) olağandışı gönderim hacmi alarmı;
(e) her gönderim `deliveries`'e yazılır, sahte gönderim tespit edilebilir.

---

## 5. Yurt dışına aktarım

| # | Tedbir |
|---|---|
| 5.1 | **Anthropic'e kişisel veri gitmiyor** (§2.3.2) → AI için aktarım yükümlülüğü doğmuyor. Mimariyle kazanılmış en büyük avantaj. |
| 5.2 | Supabase EU (Frankfurt) için **standart sözleşme** imzalanır ve **5 iş günü içinde Kuruma bildirilir** (7499 s.K., yürürlük 01.06.2024; Yönetmelik 10.07.2024, RG 32598) |
| 5.3 | ESP, log platformu ve diğer yurt dışı alt işleyenler için aynı süreç |
| 5.4 | **Taşınabilirlik korunur:** saf PostgreSQL + Drizzle, Supabase'e özgü API yok → TR bulutuna geçiş konfigürasyon işi olur, yeniden yazım değil |
| 5.5 | Aydınlatma metinlerinde aktarım açıkça belirtilir |

---

## 6. ETK / İYS — ayrı bir ceza kapısı

KVKK'dan **bağımsız** bir yükümlülük ve çoğu ürünün gözden kaçırdığı yer.

| # | Tedbir |
|---|---|
| 6.1 | **İYS'ye kayıt** ve onayların İYS'ye yüklenmesi |
| 6.2 | Alıcı tacir/esnaf ise önceden onay aranmaz, **ama ret hakkı mutlaka çalışmalı** |
| 6.3 | Hizmet ilişkisi kapsamındaki bilgilendirmede onay istisnası var; **ancak bu iletilerde hiçbir mal/hizmet tanıtımı yapılamaz** — ürün, özet metnine pazarlama içeriği eklenmesini yapısal olarak engeller |
| 6.4 | Her iletide gönderen kimliği, konu ve **tek tıkla ret linki** |
| 6.5 | Ret talebi **derhal** işlenir; `suppression_list`'e girer, bir daha gönderilmez |
| 6.6 | **Onay kaydı:** kim, ne zaman, hangi kanaldan onay verdi (`consent_source`, `consent_at`, `consent_evidence`). İspat yükü büroda; ürün bu kanıtı üretir. |

---

## 7. Mimariden gelen avantajlar — zaten kazandıklarımız

Tasarım kararı olarak alındı, ek iş gerektirmiyor:

1. **Claude'a kişisel veri gitmiyor** → en ağır aktarım riski yok.
2. **Posta kutusu okunmuyor** → okunamayan veri sızamaz.
3. **Hiç kimsenin adı tutulmuyor** — alıcıdan e-posta ve segment, kullanıcıdan e-posta; büro adı ve fatura bilgisi yok → sızsa bile etki sınırlı.
4. **Özel nitelikli veri hiç işlenmiyor** → en ağır ceza kategorisi devre dışı.
5. **RLS ile kiracı izolasyonu** → bir uygulama hatası tüm müşteriyi açığa çıkarmıyor.
6. **Denetim logu baştan var** → Kurul sorduğunda cevap hazır.
7. **Saklama süreleri veri olarak tanımlı** → imha otomatik, unutulmuyor.
8. **Sistemin büyük kısmı kamuya açık mevzuat metni** → risk beş tabloda yoğunlaşıyor.

---

## 8. Sırasıyla yapılacaklar

**Kod tarafı (fazlarla birlikte):**

- [ ] RLS politikaları + kiracı izolasyon testi — *Faz 0*
- [ ] `audit_log` ve logda kişisel veri yasağı — *Faz 0*
- [ ] `retention_policies` + imha cron'u — *Faz 0/1*
- [ ] OAuth token alan düzeyi şifreleme — *Faz 4, token'a dokunmadan önce*
- [ ] Ret linki + `suppression_list` — *Faz 4*
- [ ] Onay kaydı alanları — *Faz 4*
- [ ] CI'da zafiyet + sır taraması — *Faz 0*

**Kod dışı (paralel yürür; ertelenirse ceza riski doğar):**

- [ ] VERBİS kaydı
- [ ] Veri envanteri (ROPA) ve risk kaydı
- [ ] Saklama ve imha politikası
- [ ] Aydınlatma metinleri (iki adet)
- [ ] DPA şablonu — *ilk müşteriden önce*
- [ ] Alt işleyen envanteri + Supabase standart sözleşmesi + **Kuruma 5 iş günü bildirim**
- [ ] Olay müdahale planı + yıllık tatbikat
- [ ] İYS kaydı — *ilk gönderimden önce*
- [ ] Gizlilik taahhütnameleri, yıllık eğitim
- [ ] İlk sızma testi — *üretime çıkmadan önce*

---

## 9. Tekrar takvimi

| Periyot | Yapılacak |
|---|---|
| Her PR | Bağımlılık + SAST + sır taraması; uyum kontrol listesi |
| Haftalık | Temel imaj yeniden derleme; konteyner zafiyet taraması |
| Çeyreklik | Dış yüzey zafiyet taraması; erişim gözden geçirme; risk kaydı; yedekten dönüş testi |
| Yıllık | Sızma testi; olay müdahale tatbikatı; KVKK eğitimi; anahtar rotasyonu; envanter gözden geçirme |

---

## 10. Sorumluluk reddi

Bu belge mühendislik ve uyum planlamasıdır, **hukuki görüş değildir.** Üretime çıkmadan
önce KVKK ve ETK uzmanı bir avukattan görüş alınacaktır — özellikle (a) veri sorumlusu /
veri işleyen rol dağılımı, (b) İYS istisnasının bu ürüne uygulanabilirliği, (c) standart
sözleşme metni.

## Kaynaklar

- KVKK Kurul kararı 09.10.2024 / 2024/1718 — <https://www.kvkk.gov.tr/Icerik/8867/2024-1718>
- Veri ihlali bildirimi (Kurul 24.01.2019 / 2019/10) — <https://www.kvkk.gov.tr/Icerik/5362/Veri-Ihlali-Bildirimi>
- İlgili kişiye bildirimin asgari unsurları — Kurul 18.09.2019 / 2019/271
- Yurt dışına aktarım — <https://www.kvkk.gov.tr/Icerik/2053/Yurtdisina-Aktarim>
- İdari para cezası tutarları — <https://www.kvkk.gov.tr/Icerik/7790/6698-Sayili-Kisisel-Verilerin-Korunmasi-Kanunu-Kapsaminda-Idari-Para-Cezasi-Tutarlari>
- İYS / ticari elektronik ileti — <https://iys.org.tr/iys/kanun>
