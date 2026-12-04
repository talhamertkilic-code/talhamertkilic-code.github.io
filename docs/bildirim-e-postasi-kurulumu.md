# Bildirim e-postası — Google Workspace ile kurulum

Hukukçuya giden iki ileti bizim adresimizden çıkar: **"N mevzuat özeti
onayınızı bekliyor"** (her saat :15'te, kişinin seçtiği sıklıkla) ve **uyum
takvimi hatırlatması** (her sabah 09:00, tarihten 7 ve 1 gün önce). Kod hazır ve
test edildi; eksik olan yalnızca gönderecek posta kutusu.

**Karar (2026-09-22):** gönderim `mevzudar.com` üzerinde açılacak bir Google
Workspace hesabından yapılır. KVKK açısından yeni bir yabancı şirket eklenmiyor:
Google zaten alt işleyen listemizde.

**Güncelleme (2026-09-25):** bildirim adresi artık isteğe bağlı. Kullanıcının
e-posta adresini tutmuyoruz; bildirim isteyen kişi panelde bir adres veriyor
(`notification_preferences.notify_email`) ve `app.due_notifications` adres
vermemiş kimseyi döndürmüyor. Yani Google'a ulaşan tek adres, kullanıcının
bildirim için kendi verdiği adrestir; vermeyene hiçbir şey gitmez. İleride Türkiye'de bir sağlayıcıya geçmek `.env`'de iki satır,
DNS'te bir SPF değişikliği ve alt işleyenler sayfasında bir satırdır.

Müvekkil bülteniyle karıştırılmamalı: o, büronun **kendi** Gmail ya da
Microsoft 365 hesabından çıkar ve bu kurulumla ilgisi yoktur.

**İletide ne var, ne yok:** kaç taslağın beklediği, kamuya açık mevzuat
başlıkları, "N müvekkil için önerildi" sayısı ve panele bağlantı. Müvekkil adı
ya da adresi iletiye hiçbir zaman girmez (`notify.live.test.ts` bunu gerçek
iletide kontrol eder).

---

## 1. Hesap

1. `mevzudar.com` alan adı ve Google Workspace (Business Starter yeterli).
2. Gönderen adres. İki yol var:
   - **Ayrı kullanıcı** `bildirim@mevzudar.com` (ek lisans). En temizi: oturum
     açan hesap ile gönderen adres aynı olur.
   - **Takma ad (ücretsiz):** kendi hesabınıza `bildirim@` takma adını ekleyip
     Gmail → Ayarlar → Hesaplar → "Farklı adresten gönder" altında tanımlamak.
     Tanımlanmazsa Gmail gönderen adresini **sessizce** oturum açan hesapla
     değiştirir; `bildirim:kur` bu durumda uyarır.
3. Bu adrese cevap yazan avukat olacaktır. Posta kutusunu biri okumalı ya da
   otomatik yanıt kurulmalı.

## 2. Uygulama şifresi

Google, Mayıs 2025'ten beri Workspace hesabının kendi şifresiyle SMTP girişine
izin vermiyor; 2 adımlı doğrulama açık bir hesapta **uygulama şifresi** gerekir.

1. Gönderecek hesapta 2 adımlı doğrulamayı açın. (Yönetici konsolunda
   Güvenlik → 2 Adımlı Doğrulama → "Kullanıcıların açmasına izin ver" açık olmalı.)
2. `https://myaccount.google.com/apppasswords` → ad: `Mevzudar worker` → oluştur.
3. Gösterilen 16 harfi **boşluksuz** not edin. Sohbete, bilete, e-postaya yazmayın.

## 3. `.env`

```
SMTP_URL=smtps://bildirim@mevzudar.com:abcdefghijklmnop@smtp.gmail.com:465
NOTIFY_FROM_ADDRESS=bildirim@mevzudar.com
NOTIFY_FROM_NAME=Mevzudar
PUBLIC_BASE_URL=https://mevzudar.com
```

- Kullanıcı adındaki `@` kodlanmadan yazılabilir; ayrıştırıcı son `@`'yı ayırıcı
  sayar (testle doğrulandı).
- `465` → `smtps://`, `587` → `smtp://`. Karışırsa bağlantı zaman aşımına düşer;
  komut bunu da söyler. `smtp://` ile şifreleme zorunludur: sunucu STARTTLS
  önermezse şifre gönderilmez.
- `PUBLIC_BASE_URL` iletideki "panele git" ve "bildirim ayarları"
  bağlantılarının köküdür. `localhost` kalırsa bağlantılar yalnızca bu
  bilgisayarda açılır.

## 4. Alan adı kayıtları: SPF, DKIM, DMARC

Kayıtlar olmadan bildirim büyük olasılıkla spam klasörüne düşer. Bu da hata
vermez: taslak bekler, hukukçu haberdar olmaz ve kimse bir şey görmez
(kontrol listesi §6.1).

| Kayıt | Ad | Değer |
|---|---|---|
| SPF (TXT) | `@` | `v=spf1 include:_spf.google.com ~all`. Alan adında **tek** SPF kaydı olur; başka bir kayıt varsa birleştirin |
| DKIM (TXT) | `google._domainkey` | Yönetici konsolu → Uygulamalar → Google Workspace → Gmail → **E-postanın kimliğini doğrula** → 2048 bit kayıt oluştur → DNS'e ekle → **Kimlik doğrulamayı başlat** |
| DMARC (TXT) | `_dmarc` | `v=DMARC1; p=none; rua=mailto:dmarc@mevzudar.com`. İki hafta temiz rapordan sonra `p=quarantine` |

MX kayıtlarını Workspace kurulum sihirbazı verir. DKIM yayılması 48 saate
kadar sürebilir.

## 5. Deneme

```
npm run build -w @mr/worker
npm run bildirim:kur                          # ayarlar + giriş denemesi, ileti göndermez
npm run bildirim:kur -- --dene sizin@adresiniz
```

`--dene`, avukatın alacağı iki iletiyi gerçek şablonlarla ve "DENEME" diye
işaretli örnek içerikle gönderir. Veritabanına bir şey yazmaz. Sonra:

1. İleti gelen kutusunda mı? Spam klasöründeyse 4. adım eksiktir.
2. Gmail → ileti → ⋮ → **Orijinali göster**: SPF, DKIM ve DMARC üçü de **PASS**.
3. Bir Outlook adresine de gönderin. Microsoft'un filtresi ayrıdır.
4. Türkçe konu satırı düzgün mü (ö, ş, ı, ğ)?

Komut yanlış şifre, yanlış port, bulunamayan sunucu ve TLS uyuşmazlığı için ne
yapılacağını Türkçe söyler. Şifreyi hiçbir zaman yazdırmaz.

## 6. Worker'ı yeniden başlatın

Açılışta `lawyer notifications are disabled` uyarısı çıkmamalı. Operasyon
panosundaki **"SMTP yapılandırılmamış"** alarmı (2026-09-09'dan beri açık) ilk
bildirim geçişinde, en geç bir saat içinde kendiliğinden kapanır.

---

## Sınırlar ve sonraki adım

- `smtp.gmail.com` üzerinden hesap başına **günde 2.000 ileti**. Avukat başına
  günde birkaç ileti düşünülürse yüzlerce avukata yeter.
- Sınır yaklaşınca ya da sunucu fazında sabit IP hazır olunca: Workspace
  **SMTP röle hizmeti** (`smtp-relay.gmail.com`, kullanıcı başına günde
  10.000 alıcı). Röle, sunucunun sabit IP'sini Yönetici konsolunda izin
  listesine alarak kimliği doğrular. Şifre gerekmez:
  `SMTP_URL=smtp://smtp-relay.gmail.com:587`. Tek ve sabit çıkış IP'si zaten
  kırmızı çizgi #5'in gereğidir.
- Kaynak: Google, "Send email from a printer, scanner, or app",
  `https://knowledge.workspace.google.com/admin/gmail/send-email-from-a-printer-scanner-or-app`.

## Bir şey bozulursa

| Belirti | Ne olur | Nereye bakılır |
|---|---|---|
| Şifre iptal edildi / hesap askıya alındı | Gönderim durur, `notify:send-failures` nöbetçi alarmı açılır; aynı ileti her saat yeniden denenmez | `npm run bildirim:kur` giriş denemesi |
| Sağlayıcı geçici olarak reddediyor (4xx) | Bir sonraki geçişte yeniden denenir | Worker günlüğünde `notify_failed` |
| SMTP ayarı silindi | Tek bir `notify:not-configured` alarmı; her saat yeni alarm üretilmez | `.env` |
| Sorun giderildi | Alarm, ilk başarılı gönderimde kendiliğinden kapanır | Operasyon panosu |

## Nasıl test edildi

- `packages/delivery/src/smtp.test.ts`: gerçek SMTP istemcisi, bu bilgisayarda
  çalışan bir test sunucusuna karşı (`smtp-sink.ts`). Giriş, Türkçe konu, tek
  Message-ID, geçici/kalıcı ret ayrımı.
- `apps/worker/src/notify.live.test.ts`: veritabanından SMTP'ye uçtan uca.
  Kime gideceğini gerçek sorgular seçer, gerçek işleyici gönderir, test iletiyi
  bir posta istemcisi gibi okur. Test bürosu geri alınan bir işlemde durur.
  Müvekkil adresinin iletiye girmediği, değişmeyen durumun yeniden
  gönderilmediği, günlük saatin, "kapalı" tercihinin, yanlış şifrenin ve süre
  hatırlatmasının davranışı burada.
