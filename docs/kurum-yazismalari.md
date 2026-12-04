# Kurum yazışmaları — taslaklar

Durum: 2026-09-13. Bu dosyadaki yazıların **hiçbiri gönderilmedi.** Gönderim
kararı ve gönderimin kendisi büroya/şirkete aittir; sistem kurumlara e-posta
atmaz.

Beş kaynak, kurumun kendisi izin vermeden düzenli okunamıyor. Hepsinde aynı
ilke geçerli: **kurumun koyduğu engeli dolanmıyoruz** (WAF'ı tarayıcıyla
geçmek, CAPTCHA çözmek, IP değiştirmek, başkasının hesabıyla girmek yok).
Bunun yerine kim olduğumuzu, ne kadar istek atacağımızı ve nereden geleceğimizi
söyleyip izin istiyoruz. Bu yazılar o iznin istenme biçimi.

| Kurum | Engel (ölçülen) | Bugün ne yapıyoruz | Yazı |
|---|---|---|---|
| Rekabet Kurumu | WAF, istekleri 418 ile reddediyor | Resmî Gazete "Çeşitli İlânlar" üzerinden güvenlik ağı | [1](#1-rekabet-kurumu) |
| Sanayi ve Teknoloji Bakanlığı | www.sanayi.gov.tr F5 WAF arkasında ("Request Rejected") | Duyurular API'den tam metinle okunuyor; **ekler (parsel listeleri, imar planları) okunmuyor** | [2](#2-sanayi-ve-teknoloji-bakanlığı) |
| KAP (MKK) | Aktif bot tespiti; KAP otomatik talepleri kendi Veri Yayın Servisine yönlendiriyor (Borsa İstanbul sözleşmesi + IP bazlı yetki) | Okunmuyor | [3](#3-kap--merkezi-kayıt-kuruluşu) |
| SEDDK | robots.txt yalnızca Googlebot'a izin veriyor | Resmî Gazete "Çeşitli İlânlar" üzerinden güvenlik ağı | [4](#4-seddk) |
| Ticaret Sicili Gazetesi (TOBB) | Üyelik + CAPTCHA + e-Devlet; ilanlarda kişisel veri | Okunmuyor | [5](#5-tobb--türkiye-ticaret-sicili-gazetesi) |

---

## Göndermeden önce doldurulacaklar

Köşeli parantezli alanlar bilerek boş bırakıldı; hiçbirini tahminle
doldurmadık.

- **[ÇIKIŞ IP'si] ve [TERS DNS ADI]** — Üretim sunucusu henüz kurulmadı, sabit
  çıkış IP'si atanmadı (kırmızı çizgi #5: tek, sabit, ters-DNS'li IP). IP
  atanmadan gönderilen bir izin talebi kurumun işine yaramaz; **yazılar IP
  belli olduktan sonra gönderilmeli.**
- **[İLETİŞİM E-POSTASI]** — Tarayıcının `From` başlığında giden adres
  (`CRAWLER_CONTACT_EMAIL`). Kurumun bize ulaşacağı adres bu olmalı.
- **[BİLGİ SAYFASI]** — `X-Crawler-Info` başlığında giden sayfa
  (`CRAWLER_INFO_URL`): kim olduğumuz, ne okuduğumuz, nasıl durdurulacağımız.
- **[ŞİRKET UNVANI], [YETKİLİ], [TELEFON]**
- **[İSTEK NUMARASI] / [DESTEK KİMLİĞİ]** — WAF ret sayfasında yazan kimlik
  (Rekabet: "İstek Numarası", Sanayi: "support ID"). Her istekte yenisi
  üretilir ve ret sayfası isteğin geldiği IP'yi de gösterir; bu yüzden
  **üretim sunucusundan, yazıdan hemen önce, tek bir istekle** alınıp ret
  ekranının görüntüsüyle birlikte yazıya eklenmeli. Bir kez, fazlası değil.
- Bazı kurumların teknik birim adresini doğrulayamadık; o alanlar
  **[KURUM İLETİŞİM ADRESİ]** olarak bırakıldı. Kurumun resmî iletişim
  sayfasından ya da CİMER üzerinden gönderilebilir.

---

## Ortak blok — her yazının sonuna eklenir

> **Talebe konu erişimin teknik profili**
>
> - **Kimlik:** [ŞİRKET UNVANI] — Mevzudar, hukuk bürolarına mevzuat takibi
>   hizmeti. İstekler `From: [İLETİŞİM E-POSTASI]` ve
>   `X-Crawler-Info: [BİLGİ SAYFASI]` başlıklarıyla gelir. User-Agent alanında
>   standart bir tarayıcı dizesi kullanıyoruz: bazı kamu sitelerinin güvenlik
>   duvarları "bot" kelimesi geçen User-Agent'ları doğrudan düşürüyor. Kimliğimizi
>   gizlemek için değil, bu yüzden; kimlik bilgimiz yukarıdaki iki başlıkta her
>   istekte yer alır.
> - **Tek ve sabit adres:** Tüm istekler [ÇIKIŞ IP'si] adresinden gelir; ters
>   DNS kaydı [TERS DNS ADI]. Proxy veya IP değiştirme kullanmıyoruz.
> - **Hız:** Aynı alan adına aynı anda tek istek; iki istek arasında en az 5 saniye.
>   429/503 yanıtında `Retry-After`'a uyulur ve o gün için hız yarıya iner.
>   Art arda hatada alan adı 24 saat dondurulur.
> - **Hacim:** Günlük üst sınır alan adı başınadır (aşağıda kuruma özel rakam).
>   Sınır dolunca o gün başka istek yapılmaz.
> - **Zaman:** Yalnızca kurumun yayın saatlerinde; bunun dışında birkaç saatte bir
>   tek kontrol isteği. 00:00–06:00 arası istek yok.
> - **robots.txt:** Varsa uyulur; bir yolu kapatırsanız o yol için istek
>   yapılmaz ve bize alarm düşer.
> - **Kayıt:** Attığımız her istek (adres, zaman, yanıt kodu, boyut) kayıt
>   altındadır; talep ederseniz dökümünü göndeririz.
> - **Durdurma:** [İLETİŞİM E-POSTASI] adresine yazmanız yeterli; erişimi tek
>   kayıtla aynı gün durdururuz.
> - **Kişisel veri:** Yalnızca kamuya açık mevzuat ve duyuru metinlerini
>   işliyoruz. Kişi adı, T.C. kimlik numarası ya da adres içeren ilanları
>   ayıklıyoruz; bunlar yapay zekâ modellerine gönderilmez.

---

## 1. Rekabet Kurumu

**Kime:** wafsupport@rekabet.gov.tr — ret sayfasının kendisi bu adresi veriyor
(ölçüldü 2026-09-13: *"Bloklama işleminin hatalı olduğunu düşünüyorsanız hata
ekranını wafsupport@rekabet.gov.tr mail adresine gönderebilirsiniz."*)
**Konu:** Otomatik erişim talebi — [ŞİRKET UNVANI] / [ÇIKIŞ IP'si]
**Ek:** ret ekranının görüntüsü (üretim IP'sinden alınmış)

> Sayın Yetkili,
>
> [ŞİRKET UNVANI] olarak hukuk bürolarına mevzuat ve kurul kararı takibi hizmeti
> veriyoruz. Kurumunuzun internet sitesinde yayımlanan kurul kararlarını ve
> birleşme/devralma izinlerini, yayımlandıkları gün müvekkillerini
> bilgilendirmek isteyen hukuk bürolarına iletmek istiyoruz.
>
> Sitenize yaptığımız istekler güvenlik duvarınız tarafından "Sayfaya
> Erişiminiz Engellenmiştir" sayfasıyla (HTTP 418) reddediliyor; istek
> numarası: [İSTEK NUMARASI], ret ekranı ektedir. Bu engeli dolanmaya
> çalışmadık ve çalışmayacağız; ret aldığımız anda erişimi durdurduk.
>
> Aşağıda teknik profili verilen, tek ve sabit bir IP adresinden, düşük hacimli
> erişim için izin talep ediyoruz. Mümkünse bu adresin güvenlik duvarında izin
> listesine alınmasını; kurumunuzun tercih ettiği bir yol varsa (RSS, e-bülten,
> veri paylaşım ucu) onu kullanmayı rica ederiz.
>
> **Okunacak sayfalar:** kurul kararları ve duyuru listeleri ile bunlardan
> bağlantı verilen karar metinleri.
> **Günlük üst sınır:** 20 istek. **Saatler:** hafta içi 09:00–19:00.
>
> Saygılarımızla,
> [YETKİLİ] — [TELEFON] — [İLETİŞİM E-POSTASI]
>
> *(Ortak blok)*

**Cevap gelince:** izin verilirse `rekabet-kurumu` kaynağı için adaptör yazılır,
katalogda `status = 'active'` yapılır. O zamana kadar Rekabet Kurumu ilanları
Resmî Gazete "Çeşitli İlânlar" bölümünden izleniyor (taranmış ilanlar okunmuyor,
bağlantı veriliyor).

---

## 2. Sanayi ve Teknoloji Bakanlığı

**Kime:** [KURUM İLETİŞİM ADRESİ] (Bilgi İşlem Dairesi)
**Konu:** www.sanayi.gov.tr ekleri için otomatik erişim izni — [ÇIKIŞ IP'si]

> Sayın Yetkili,
>
> [ŞİRKET UNVANI] olarak hukuk bürolarına mevzuat ve duyuru takibi hizmeti
> veriyoruz. Bakanlığınızın duyurularını — OSB arsa tahsisi ve ön tahsis
> duyuruları, imar planı onayları, metroloji duyuruları — sitenizin kendi
> kullandığı `api.sanayi.gov.tr/api/Duyuru/GetDuyurular` ucundan, saatte en
> fazla bir istekle okuyoruz; duyuru metinleri bu yanıtta yer aldığı için
> başka istek yapmıyoruz.
>
> Duyuruların ekleri (parsel listeleri, başvuru kılavuzları, imar planı
> paftaları) ise www.sanayi.gov.tr üzerinde ve bu adrese yaptığımız istekler
> güvenlik duvarınızca reddediliyor ("Request Rejected", destek kimliği:
> [DESTEK KİMLİĞİ]). Bu engeli dolanmadık; www.sanayi.gov.tr adresine istek
> yapmayı tamamen durdurduk ve ekleri okumadan, yalnızca adlarını belirterek
> bildiriyoruz.
>
> Aşağıda teknik profili verilen sabit IP adresimizin, yalnızca duyurularda
> bağlantısı verilen `files/docs/announcement/…` eklerine erişim için izin
> listesine alınmasını rica ederiz.
>
> **Günlük üst sınır:** 30 istek (API ile birlikte). **Saatler:** hafta içi
> 09:00–18:00.
>
> Saygılarımızla,
> [YETKİLİ] — [TELEFON] — [İLETİŞİM E-POSTASI]
>
> *(Ortak blok)*

**Cevap gelince:** ekleri okuyacak adım eklenir (`fetchItems: false` kaldırılmaz;
yalnızca ek PDF'lerine izin verilen istek eklenir).

---

## 3. KAP — Merkezi Kayıt Kuruluşu

KAP'ın yolu belli ve kurumun kendisi yazmış (KAP'ın "Veri Yayın Servisi REST
API Entegrasyonu" dokümanı, okundu 2026-09-13):

- Bildirimler, abone kuruluşlara **KAP Veri Yayın Servisi** üzerinden REST API
  ile eş anlı iletiliyor: `disclosures` (bildirim listesi), `disclosureDetail`,
  `downloadAttachment`, `lastDisclosureIndex`, şirket/fon listeleri ve
  diğerleri. Yalnızca seçili şirketler ve bildirim konularıyla sınırlamak da
  mümkün.
- Önce **Borsa İstanbul A.Ş. ile veri dağıtım sözleşmesi** imzalanıyor; sonra
  MKK yetkilendiriyor. Yetki **bildirilen IP'ler bazında** veriliyor ve API
  anahtarı e-postayla geliyor — yani sabit üretim IP'si bu yol için de şart.
- Doküman açıkça söylüyor: *"yüksek yoğunluklu taleplerin doğrudan siteden
  değil … API servislerimiz aracılığı ile karşılanması gerekmektedir."* Siteyi
  taramamamızın gerekçesi kurumun kendi cümlesi.
- **MKK API Portal** (apiportal.mkk.com.tr) bu servislerin ücretsiz **test**
  ortamını sunuyor: kullanıcı hesabı → onay → uygulama ve API anahtarı →
  ürüne kayıt. Hesabı siz açmalısınız (sistem sizin adınıza hesap açmaz);
  anahtar geldiğinde `.env`'e girer, depoya asla. Test ortamında adaptörü
  sözleşme beklerken yazabiliriz.

**Kime:** kapdestek@mkk.com.tr (dokümanda verilen adres)
**Konu:** KAP Veri Yayın Servisi — hukuk bürolarına yönelik hizmet için abonelik süreci

> Sayın Yetkili,
>
> [ŞİRKET UNVANI] olarak hukuk bürolarına mevzuat ve düzenleyici gelişme
> takibi hizmeti veriyoruz. Bürolarımızın yatırımcı müvekkilleri için KAP'ta
> yayımlanan bildirimleri izlemek istiyoruz. KAP sitesini otomatik olarak
> taramıyoruz; dokümanınızda belirtildiği gibi Veri Yayın Servisi üzerinden
> abone olmak istiyoruz.
>
> 1. Borsa İstanbul ile imzalanacak veri dağıtım sözleşmesinin, bildirimleri
>    hukuk bürolarına yönelik bir SaaS üründe — müvekkillere gönderilen,
>    avukat onaylı bilgilendirmelerin kaynağı olarak — kullanmamızı kapsayıp
>    kapsamadığını; kapsamıyorsa hangi sözleşme türünün uygun olduğunu,
> 2. Yalnızca belirli bildirim konularıyla (ör. özel durum açıklamaları) sınırlı
>    bir aboneliğin mümkün olup olmadığını ve ücretlendirmesini,
> 3. Başvuru için gereken belgeleri ve IP bildirimi sürecini
>
> öğrenmek istiyoruz. Üretim sunucumuzun sabit IP adresi: [ÇIKIŞ IP'si].
>
> Saygılarımızla,
> [YETKİLİ] — [TELEFON] — [İLETİŞİM E-POSTASI]

**Not:** Burada ortak blok gerekmez; bu bir tarama izni değil, sözleşme talebi.
Sözleşme büyük olasılıkla ücretli — **fiyat/değer kararı sizin.**

---

## 4. SEDDK

**Kime:** [KURUM İLETİŞİM ADRESİ]
**Konu:** Duyuru ve kararların otomatik takibi için yazılı izin talebi

> Sayın Yetkili,
>
> [ŞİRKET UNVANI] olarak hukuk bürolarına mevzuat ve düzenleyici karar takibi
> hizmeti veriyoruz. Kurumunuzun sigortacılık ve bireysel emeklilik
> düzenlemelerini, yayımlandıkları gün hukuk bürolarına iletmek istiyoruz.
>
> Sitenizin robots.txt dosyası yalnızca Googlebot'a erişim izni veriyor. Bu
> tercihe uyuyoruz ve sitenizi taramıyoruz. Aşağıda teknik profili verilen
> düşük hacimli erişim için yazılı izninizi, ya da kurumunuzun tercih ettiği
> bir yolu (RSS, e-bülten, veri paylaşımı) rica ederiz.
>
> **Okunacak sayfalar:** duyuru ve mevzuat/karar listeleri ile bunlardan
> bağlantı verilen metinler. **Günlük üst sınır:** 10 istek. **Saatler:** hafta
> içi 09:00–18:00.
>
> Saygılarımızla,
> [YETKİLİ] — [TELEFON] — [İLETİŞİM E-POSTASI]
>
> *(Ortak blok)*

**Cevap gelince:** izin **yazılı** gelmeli (robots.txt değişmediği sürece
izin ancak böyle kayda geçer); izin yazısı `sources.notes_tr`'ye işlenir,
kaynak `suspended` durumundan çıkarılır.

---

## 5. TOBB — Türkiye Ticaret Sicili Gazetesi

**Göndermeden önce bir ürün kararı gerekiyor.** TTSG ilanları (kuruluş, ortak
değişikliği, sermaye artırımı, tasfiye) kişi adları, adresler ve kimlik
bilgileri içerir. Bunu işlemek, bizi başkalarının kişisel verisi üzerinde veri
sorumlusu yapar ve bugünkü ürün kapsamının dışındadır (kırmızı çizgi #1 ve #6).
Anlamlı bir kullanım, müvekkilin **kendi şirketleri** için bir izleme listesi
olurdu; bu da KVKK aydınlatma metni ve açık bir işleme amacı ister.

Karar "evet" ise gönderilecek yazı:

**Kime:** [KURUM İLETİŞİM ADRESİ] (TOBB — Ticaret Sicili Gazetesi Müdürlüğü)
**Konu:** Ticaret Sicili Gazetesi ilanlarına kurumsal erişim hakkında bilgi talebi

> Sayın Yetkili,
>
> [ŞİRKET UNVANI] olarak hukuk bürolarına mevzuat ve şirketler hukuku takibi
> hizmeti veriyoruz. Bürolarımızın, müvekkili oldukları şirketlere ilişkin
> Ticaret Sicili Gazetesi ilanlarını (sermaye değişikliği, yönetim değişikliği,
> tasfiye vb.) takip edebilmesini istiyoruz.
>
> Gazete'nin üyelik, CAPTCHA ve e-Devlet doğrulaması ile korunduğunu biliyoruz;
> bu korumaları aşmıyor, siteyi otomatik olarak taramıyoruz. Kurumsal bir veri
> hizmeti ya da sözleşmeli erişim imkânı olup olmadığını, varsa koşullarını ve
> kişisel veri içeren ilanların işlenmesine ilişkin şartlarınızı öğrenmek
> istiyoruz.
>
> Saygılarımızla,
> [YETKİLİ] — [TELEFON] — [İLETİŞİM E-POSTASI]

---

## Yazı gönderildikten sonra

1. Gönderim tarihini ve kime gittiğini ilgili kaynağın `notes_tr` alanına
   işleyin (bir migration ile; kurum sorarsa kayıt hazır olmalı).
2. Cevap gelene kadar kaynak açılmaz. Cevapsızlık izin değildir.
3. İzin gelirse izin metni ve tarihi `notes_tr`'ye, izin verilen IP/profil
   yazının ekiyle birlikte saklanır; adaptör o profille açılır.
