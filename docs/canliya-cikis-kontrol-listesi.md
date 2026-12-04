# Canlıya Çıkış Kontrol Listesi

Geliştirme ortamında çalışan ama üretimde **sessizce** bozulan şeylerin listesi.
Buradaki maddelerin çoğu unutulduğunda hata vermez — sadece çalışmaz.

---

## 1. Google OAuth

Geliştirmede `http://localhost:3000` ile kuruldu. Üretimde değişmesi gerekenler:

| # | Yapılacak | Nerede | Not |
|---|---|---|---|
| 1.1 | Üretim redirect URI'sini **ekle** (silme, ekle): `https://<alanadi>/auth/google/callback` | Clients → istemciyi düzenle | Localhost'u sil**me**; ikisi bir arada durur, yerel geliştirme çalışmaya devam eder |
| 1.2 | Adres **HTTPS** olmalı | — | Google, `localhost` dışında `http://` kabul etmez |
| 1.3 | **Authorized domains**'e alan adını ekle | Branding | |
| 1.4 | Publishing status: **Testing → In production** | Audience | "Testing"de sadece test kullanıcıları giriş yapabilir; gerçek müşteri giremez |
| 1.5 | `PUBLIC_BASE_URL` değerini üretim adresiyle güncelle | `.env` | Ret linkleri ve OAuth dönüş adresi buradan üretiliyor |
| 1.6 | 100 kullanıcıya yaklaşırken doğrulama başvurusu | Verification Center | Doğrulanmamış uygulama 100 kullanıcıda durur |

> **Birebir eşleşme:** Sondaki `/`, `http` yerine `https`, farklı port — hepsi
> `redirect_uri_mismatch` hatası verir ve Google hangisinin yanlış olduğunu
> söylemez. Kopyala-yapıştır yap.

---

## 2. Crawler kimliği — kuruma verdiğimiz sözün karşılığı

Nezaket sözleşmesi, kurumların bizi tanıyıp ulaşabilmesine dayanıyor. Bu maddeler
eksikse crawler dürüst değil, sadece dürüst görünüyor demektir.

| # | Yapılacak | Not |
|---|---|---|
| 2.1 | `CRAWLER_INFO_URL` adresi **gerçekten yayında olmalı** | Her istekte bu adresi gönderiyoruz; açılmıyorsa kimlik iddiamız boş |
| 2.2 | `/bot` sayfası: kim olduğumuz, hangi IP, hangi sıklık, iletişim, durdurma talebi formu | Kurum oraya bakacak |
| 2.3 | `CRAWLER_CONTACT_EMAIL` kutusu **izlenmeli** | İtiraz gelirse görmemiz gerekiyor |
| 2.4 | Sabit çıkış IP'si + ters DNS (`crawler.<alanadi>`) | Kurumun whitelist'lemesi için |
| 2.5 | Kurumların BİM birimlerine yazılı bildirim | Kim olduğumuz, IP, istek profili |

---

## 3. Altyapı

| # | Yapılacak | Neden |
|---|---|---|
| 3.1 | **Supabase ücretli plana geç** | Ücretsiz katman hareketsiz projeyi duraklatır; duraklamış veritabanında `pg_cron` çalışmaz ve tüm tarama sessizce durur |
| 3.2 | Sırlar `.env` yerine secret manager'da | Diskte düz metin üretimde kabul edilemez |
| 3.3 | `TOKEN_ENCRYPTION_KEY` yedeklenmiş olmalı | Kaybolursa kayıtlı bütün Gmail token'ları çözülemez |
| 3.4 | Worker konteyneri: SSH kapalı, değişmez imaj | KVKK programı §1.1 |
| 3.5 | Yedekten geri dönüş **test edilmiş** olmalı | Test edilmemiş yedek yedek değildir |

---

## 4. Alarm ve gözlem

| # | Yapılacak | Neden |
|---|---|---|
| 4.1 | `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_IDS` doldurulmuş | Şu an boş: bir kaynak bozulursa kayıt düşer ama **kimse haber almaz** |
| 4.2 | `HEALTHCHECK_PING_URL` (healthchecks.io, ücretsiz) | Sistemin tamamı ölürse içerideki hiçbir alarm bunu bildiremez |
| 4.3 | Alarm sohbeti Rahatsız Etmeyin'i delecek şekilde ayarlı | P1 uyandırmalı |
| 4.4 | P1 alarmı uçtan uca denenmiş | Kanalın gerçekten çalıştığını olay anında öğrenmek geç olur |

---

## 5. Hukuki — ilk müşteriden önce

| # | Yapılacak | Dayanak |
|---|---|---|
| 5.1 | **VERBİS kaydı** | KVKK |
| 5.2 | **DPA (Veri İşleyen Sözleşmesi)** şablonu hazır ve onboarding'de zorunlu | Büro veri sorumlusu, biz veri işleyeniz |
| 5.3 | Aydınlatma metinleri (bizim + büronun müvekkile vereceği şablon) | KVKK m.10 |
| 5.4 | Supabase/Anthropic/OpenAI için **standart sözleşme** + Kuruma **5 iş günü** içinde bildirim | KVKK m.9, 7499 s.K. |
| 5.5 | Alt işleyen envanteri | Supabase, Anthropic, OpenAI, ESP, log platformu |
| 5.6 | **İYS kaydı** — ilk gönderimden önce | ETK |
| 5.7 | Saklama ve imha politikası + imha cron'u çalışır durumda | KVKK |
| 5.8 | İlk sızma testi | KVKK programı §1.3.5 |
| 5.9 | KVKK/ETK avukatından görüş | Programın §10'u |

---

## 6. Ürün

| # | Yapılacak |
|---|---|
| 6.1 | **Kendi alan adımız için SPF, DKIM ve DMARC** — koşulsuz. Aşağıya bakın. |
| 6.1a | `NOTIFY_FROM_ADDRESS` kuruldu ve o kutudan gerçek bir test maili gönderildi |
| 6.2 | Ret (unsubscribe) linki uçtan uca test edilmiş |
| 6.3 | Her iletide gönderen kimliği görünüyor |
| 6.4 | Kiracı izolasyonu üretim verisiyle bir kez daha doğrulanmış |
| 6.5 | Kaynakların öğrenilmiş yayın pencereleri en az 2 hafta veri toplamış |

### 6.1 neden koşulsuz

Eskiden bu satır "Mod 2 kullanılacaksa" diyordu — yani müvekkil e-postasını biz
gönderirsek. Artık koşulsuz, çünkü **hukukçu bildirimi her pakette bizim alan
adımızdan gidiyor:** Solo'nun bağlı posta kutusu yoktur ve bildirime en çok onun
ihtiyacı vardır.

İki ayrı gönderim yolu var ve karıştırılmamalı:

| | Kimden | Kime | Kayıt gereksinimi |
|---|---|---|---|
| **Hukukçu bildirimi** | bizim alan adımız (`NOTIFY_FROM_ADDRESS`) | büronun kullanıcılarına | **Bizim** SPF/DKIM/DMARC |
| **Müvekkil bülteni** | büronun kendi Gmail'i | müvekkile | **Büronun** kayıtları; Google zaten DKIM imzalar |

`mevzuatradar.com` için üçü de kurulmadan gönderilen bildirim büyük olasılıkla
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

## 7. Değişmemesi gerekenler

Canlıya çıkarken "kolaylık olsun" diye gevşetilmesi teklif edilebilecek, ama
gevşetilmeyecek olanlar:

- Hukukçu onayı olmadan e-posta gönderimi **açılmaz**
- Alıntı doğrulaması **atlanmaz**
- Crawler nezaket limitleri **yükseltilmez**
- `gmail.compose` veya okuma scope'ları **eklenmez**
- Kuyruk mesajlarına kişisel veri **konmaz**
- Pre-commit sır koruması `--no-verify` ile **atlanmaz**
