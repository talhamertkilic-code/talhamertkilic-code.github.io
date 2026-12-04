# Kurulum — Anahtarları Nereden Alacaksın

Bütün değerler **`.env`** dosyasına yazılır. `.env.example` şablondur, git'e girer,
oraya gerçek değer yazılmaz (pre-commit hook zaten engelliyor).

---

## 1. Supabase veritabanı bağlantısı

Proje zaten açıldı: **`mevzuat-radar`**, bölge `eu-central-1` (Frankfurt).
Referans kodu: `arcbxiywnlmrlqwoiftr`

### 1.1 Veritabanı şifresini belirle

Projeyi API üzerinden açtığımız için şifre hiç gösterilmedi — bir yerde durup da
bulunamıyor değil, **hiç yok**. Sıfırlaman gerekiyor.

1. Şu adrese git:
   `https://supabase.com/dashboard/project/arcbxiywnlmrlqwoiftr/settings/database`
2. **Database password** bölümünü bul.
3. **Reset database password** butonuna bas.
4. Şifreyi hemen kopyala — **bir daha gösterilmez**.

### 1.2 Bağlantı dizesini al

Aynı sayfada **Connection string** bölümü var, **URI** sekmesini seç. Şuna benzer:

```
postgresql://postgres:[YOUR-PASSWORD]@db.arcbxiywnlmrlqwoiftr.supabase.co:5432/postgres
```

`[YOUR-PASSWORD]` yerine şifreni koyup `.env` dosyasına yaz:

```
DATABASE_URL=postgresql://postgres:<SIFREN>@db.arcbxiywnlmrlqwoiftr.supabase.co:5432/postgres
```

> **Doğrudan bağlantı büyük ihtimalle çalışmayacak.** Supabase yeni projelerde
> `db.<ref>.supabase.co` adresini **yalnızca IPv6** üzerinden yayınlıyor. Ağında
> IPv6 yoksa adres hiç çözülmez ve `getaddrinfo ENOENT` hatası alırsın — sanki
> adresi yanlış yazmışsın gibi görünür ama yazım doğrudur.
>
> Bu projede doğrulanan çalışan biçim (Session pooler, IPv4):
>
> ```
> postgresql://postgres.arcbxiywnlmrlqwoiftr:<SIFRE>@aws-0-eu-central-1.pooler.supabase.com:5432/postgres
> ```
>
> Dikkat: kullanıcı adı `postgres` değil, **`postgres.<proje-ref>`** oluyor.
>
> **Hangi bağlantı tipi?** Sayfada üç seçenek olabilir: *Direct connection*,
> *Session pooler*, *Transaction pooler*. **Direct connection** veya
> **Session pooler** kullan. *Transaction pooler* (port 6543) transaction
> desteklemediği için migration'lar ve kuyruk çalışmaz — **seçme**.
>
> Şifrede `@ : / ?` gibi karakterler varsa URL-encode gerekir (`@` → `%40`).
> Karışıklık olmasın diye şifreyi sadece harf ve rakamdan seçmek en kolayı.

### 1.3 Diğer Supabase değerleri (şimdilik gerekmiyor)

Panel giriş sistemi yazıldığında lazım olacak:

- `SUPABASE_URL=https://arcbxiywnlmrlqwoiftr.supabase.co`
- `SUPABASE_JWT_SECRET`: Settings → API → JWT Settings

---

## 2. Google OAuth (büroların kendi hesabından mail göndermesi için)

Ürünün en kritik parçası: hukuk bürosu maili **kendi Gmail hesabından** gönderir.

**Önemli:** Doğrulanmamış uygulama 100 kullanıcıya kadar çalışır. Yani ilk pilot
bürolarla hemen başlayabilirsin; kullanıcı onay ekranında "Google bu uygulamayı
doğrulamadı" uyarısı görür ve *Advanced → Go to ...* diyerek geçer. Doğrulama
başvurusunu paralelde yaparız.

### 2.0 Doğru projede olduğundan emin ol

Üstteki proje seçicide **`Mevzudar`** yazmalı. Başka bir projedeysen OAuth
istemcisi oraya kurulur ve işler karışır. Proje yoksa: proje seçici →
**New Project** → isim `Mevzudar` → **Create** → sonra o projeyi seç.

### 2.1 Gmail API'yi etkinleştir

1. Sol üstteki hamburger menü (☰) → **APIs & Services** → **Library**
2. Arama kutusuna `Gmail API` yaz
3. **Gmail API**'ye tıkla → **Enable**

> Bu adım atlanırsa OAuth kurulur ama mail göndermeye çalışınca hata alırsın ve
> hata mesajı sebebi açıkça söylemez. En sık takılınan yer burasıdır.

### 2.2 OAuth ayarları — "Google Auth Platform"

> **Dikkat:** Google bu ekranı yeniledi. Eski tek sayfalık *OAuth consent screen*
> artık yok; ayarlar **Google Auth Platform** altında sol menüde bölündü.
> Eski anlatımlardaki karşılıklar:
>
> | Eski isim | Yeni yeri |
> |---|---|
> | Consent screen (uygulama adı, e-posta) | **Branding** |
> | External / Internal, test kullanıcıları | **Audience** |
> | **Scopes** | **Data Access** |
> | Credentials → OAuth client ID | **Clients** |

**a) Branding**

1. Sol menü → **Branding**
2. **App name:** `Mevzudar`
3. **User support email:** kendi mailin
4. **Developer contact information:** kendi mailin
5. **Save**

**b) Audience**

1. Sol menü → **Audience**
2. User type: **External**
3. **Test users** → **Add users** → kendi mailin ve pilot büroların maili
4. **Save**

> **Test kullanıcısı olmadan hiçbir şey çalışmaz.** Uygulama "Testing"
> durumundayken Google yalnızca bu listedeki hesapların onay vermesine izin
> verir — ne Gmail bağlanır ne Google ile giriş yapılır. Ölçüldü (2026-09-13):
> liste boştu.
>
> "Testing"de hassas kapsamların (gmail.send) yenileme token'ı **7 günde**
> düşer; bağlı posta kutusu haftada bir yeniden bağlanmak zorunda kalır. Denemede
> sorun değil; pilot büroyla başlamadan önce yayın durumu değiştirilmeli
> (canlıya çıkış listesi 1.4).

**c) Data Access — scope ekleme**

1. Sol menü → **Data Access**
2. **Add or remove scopes**
3. Listeden şunları işaretle (liste boşsa en alttaki **Manually add scopes**
   kutusuna yapıştır):

   ```
   https://www.googleapis.com/auth/gmail.send
   https://www.googleapis.com/auth/userinfo.email
   https://www.googleapis.com/auth/userinfo.profile
   openid
   ```

4. **Update** → sayfanın altındaki **Save**

`gmail.send` hassas kapsam, diğer üçü hassas değil. `userinfo.email`, bağlanan
adresi bilmek için posta bağlama akışında isteniyor; `openid` ve `profile`
panele Google ile giriş için. İstenen her kapsam burada tanımlı olmalı —
doğrulama başvurusunda Google tanımsız kapsamı reddeder.

> **Sadece bu scope'u ekle.** `gmail.readonly`, `gmail.modify` veya
> `gmail.compose` eklersen uygulama "restricted" sınıfına girer ve yıllık CASA
> güvenlik denetimi zorunlu olur (pahalı, haftalar sürer). `gmail.send`
> "sensitive" sınıfta — sadece doğrulama yeter, denetim gerekmez.
>
> Bu aynı zamanda bir tasarım kararı: posta kutusunu okuma yetkisi hiç
> istemiyoruz, çünkü okumadığımız veri sızamaz.

### 2.3 OAuth istemcisini oluştur

1. Sol menü → **Clients**
2. **Create client**
3. Application type: **Web application**
4. Name: `Mevzudar Backend`
5. **Authorized redirect URIs** → **Add URI** — iki adres:

   ```
   http://localhost:3000/auth/google/callback
   https://<SUPABASE_PROJE_REF>.supabase.co/auth/v1/callback
   ```

   Birincisi posta kutusu bağlama (API bu yola döner — koddaki
   `GOOGLE_CALLBACK_PATH`; ikisi harfi harfine aynı olmalı). İkincisi panele
   Google ile giriş (Supabase Auth). Alan adı alınınca üretim adresi de eklenir.
6. **Create**

> **Dönüş adresi kodla konsolda farklıydı** (2026-09-13): kod
> `/oauth/google/callback` gönderiyordu, konsolda `/auth/google/callback`
> kayıtlıydı; Google ilk yanıtta `redirect_uri_mismatch` ile reddediyordu. Kod
> düzeltildi. Kontrol etmek için giriş gerekmez: Google'ın yetki adresine
> `redirect_uri` ile istek atılır, kayıtlı değilse hata sayfasına, kayıtlıysa
> giriş sayfasına yönlendirir.

Çıkan **Client ID** ve **Client secret** değerlerini `.env` dosyasına yaz:

```
GOOGLE_OAUTH_CLIENT_ID=<KOPYALADIGIN_CLIENT_ID>.apps.googleusercontent.com
GOOGLE_OAUTH_CLIENT_SECRET=<KOPYALADIGIN_CLIENT_SECRET>
```

> Client secret bir daha tam olarak gösterilmez; kaybedersen aynı ekrandan yeni
> bir secret üretebilirsin.

### 2.4 Panele Google ile giriş — Supabase

Ürün kararı: panele yalnızca Google ile girilir, ayrı şifre yok.

1. Supabase paneli → **Authentication** → **Sign In / Providers**
2. **Google** → **Enable**
3. **Client ID** ve **Client Secret**: 2.3'teki istemcinin değerleri (`.env`'dekiler)
4. **Save**
5. Aynı sayfada **Email** sağlayıcısını kapat — şifreyle kayıt açık kalırsa
   "yalnızca Google" kararı kâğıt üstünde kalır.

Durumu görmek için: `GET <SUPABASE_URL>/auth/v1/settings` (anon anahtarla) —
`external.google` `true`, `external.email` `false` olmalı. 2026-09-13'te
böyle ayarlandı (öncesinde Google kapalı, yalnızca e-posta açıktı).

**Secret'ın doğru girildiğini giriş yapmadan sınamak:** Supabase'e
`/auth/v1/authorize?provider=google` isteği atılır, dönen Google adresindeki
`state` ile Supabase'in `/auth/v1/callback` ucuna sahte bir `code` gönderilir.
Supabase kodu Google'da, kayıtlı Client ID ve secret ile takas etmeye çalışır;
auth günlüğünde Google'ın cevabı görünür: `invalid_grant` ("Malformed auth
code") = secret doğru, yalnızca kod sahte; `invalid_client` = secret yanlış.
Kimse giriş yapmaz, kullanıcı oluşmaz.

---

## 3. Telegram bot (alarmlar için)

1. Telegram'da **@BotFather**'a yaz
2. `/newbot` gönder
3. Bot adı: `Mevzudar Alarm`
4. Kullanıcı adı (benzersiz olmalı, `bot` ile bitmeli): `mevzudar_alarm_bot`
5. BotFather bir token verecek — `<RAKAMLAR>:<HARFLER>` biçiminde uzun bir dize.
   `.env` dosyasında `TELEGRAM_BOT_TOKEN=` satırına yaz.

   Token'ı **sohbete, e-postaya ya da tarayıcı adres çubuğuna yapıştırma**:
   o bot adına mesaj atmanın anahtarı, adres çubuğuna yazılan geçmişe ve
   senkronizasyona girer.

**Chat ID'leri bulmak için (iki telefon):**

6. Sen ve ortağın, bota Telegram'dan `/start` yazın
7. Çalıştır:

   ```
   npm run telegram:kur
   ```

   Botun adını ve bota yazan herkesin sohbet kimliğini gösterir, `.env` için
   hazır `TELEGRAM_CHAT_IDS=…` satırını basar. Token'ı ekrana yazmaz.
8. O satırı `.env`'e koy.
9. Kanalı uçtan uca dene:

   ```
   npm run telegram:kur -- --dene
   ```

   Gerçek biçimde, "✅ Üstlendim" butonlu bir **deneme** alarmı gider; bir
   telefonda butona bas — diğer telefona "X üstlendi" düşmeli. Veritabanına
   hiçbir şey yazılmaz.

> Alarm sohbetini **Rahatsız Etmeyin**'i delecek şekilde ayarla: iOS'ta
> Ayarlar → Odak → istisnalara Telegram'ı ekle; Android'de sohbeti aç →
> bildirim ayarları → önceliği yükselt. P1 alarmı sen "Üstlendim" butonuna
> basana kadar tekrar gönderilir.

---

## 4. Şifreleme anahtarı (OAuth token'larını korumak için)

`.env`'deki `TOKEN_ENCRYPTION_KEY`, büroların Gmail token'larını veritabanında
şifrelemek için kullanılıyor — veritabanı sızsa bile token kullanılamaz kalsın
diye. Üretmek için:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Çıkan değeri `.env`'e yaz. **Bu anahtarı kaybedersen kayıtlı bütün token'lar
çözülemez hale gelir**, bir yere de yedekle.

---

## 5. Şimdilik boş bırakabileceklerin

| Alan | Ne zaman gerekecek |
|---|---|
| `IYZICO_*` | Ödeme entegrasyonunda (Faz 5) |
| `ESP_API_KEY` | Bizim adımıza bildirim maili atarken (Faz 4) |
| `INTAKE_IMAP_*` | Kurum e-bültenlerine abone olduğumuzda |
| `WHATSAPP_*`, `SLACK_WEBHOOK_URL` | Telegram yeterli olduğu sürece gerekmiyor |
| `MICROSOFT_OAUTH_*` | Outlook kullanan bürolar geldiğinde |
| `HEALTHCHECK_PING_URL` | Üretime çıkarken (healthchecks.io ücretsiz) |

---

## 6. Kontrol

```bash
npm run typecheck        # konfigürasyon şeması doğrulanır
npm run db:migrate       # migration'lar uygulanır
npm test
```

`db:migrate` başarılıysa `DATABASE_URL` doğru demektir.

---

## RLS bağlantısı (`DATABASE_URL_APP`) — atlanamaz

`mr_app` rolü ilk RLS migration'ından beri var ve `NOLOGIN` olarak duruyordu.
Bağlanılamadığı için `DATABASE_URL_APP` boş kalmıştı, `createDatabase` sessizce
owner bağlantısına düşüyordu, owner'da `BYPASSRLS` var — yani **şemadaki bütün
kiracı politikaları etkisizdi.** Testte bir büro diğerinin müvekkilini dışa
aktarabildi.

Yeni bir kurulumda bu adım zorunludur:

```sql
-- Rastgele, URL'de sorun çıkarmayan bir parola üretin (harf+rakam).
ALTER ROLE mr_app WITH LOGIN PASSWORD '<uzun-rastgele-parola>';
GRANT CONNECT ON DATABASE postgres TO mr_app;
GRANT USAGE ON SCHEMA public TO mr_app;
GRANT USAGE ON SCHEMA app TO mr_app;
```

Sonra `.env`:

```
DATABASE_URL_APP=postgresql://mr_app.<proje-ref>:<parola>@<host>:5432/postgres
```

Supabase pooler'da kullanıcı adı `rol.<proje-ref>` biçimindedir; `postgres.` ön
ekini `mr_app.` ile değiştirin, host ve veritabanı aynı kalır.

**Doğrulama:** `apps/api` açılışta `assertRlsIsEnforced` çağırır. Bağlantı
`BYPASSRLS` veya süper kullanıcı taşıyorsa üretimde başlamayı reddeder,
geliştirmede yüksek sesle uyarır. Env değişkeninin dolu olması yetmez — kontrol
rolün **özelliğine** bakar, çünkü dolu ama süper kullanıcıya bakan bir URL de
aynı açığı üretir.
