# Kurulum — Anahtarları Nereden Alacaksın

Bütün değerler **`.env`** dosyasına yazılır. `.env.example` şablondur, git'e girer,
oraya gerçek değer yazılmaz (pre-commit hook zaten engelliyor).

---

## 1. Supabase veritabanı bağlantısı

Proje zaten açıldı: **`mevzuat-radar`**, bölge `eu-central-1` (Frankfurt).
Referans kodu: `arcbxiywnlmrlqwoiftr`

### 1.1 Veritabanı şifresini belirle

Projeyi ben API üzerinden açtığım için şifre sana hiç gösterilmedi. O yüzden
sıfırlaman gerekiyor — bu normal, bir sorun işareti değil.

1. Şu adrese git:
   `https://supabase.com/dashboard/project/arcbxiywnlmrlqwoiftr/settings/database`
2. **Database password** bölümünü bul.
3. **Reset database password** butonuna bas.
4. Supabase bir şifre üretecek (veya kendin yazacaksın). **Bu şifre bir daha
   gösterilmez**, hemen kopyala.

### 1.2 Bağlantı dizesini al

Aynı sayfada **Connection string** bölümü var. Sekmelerden **URI**'yi seç.

Şuna benzer bir şey göreceksin:

```
postgresql://postgres:[YOUR-PASSWORD]@db.arcbxiywnlmrlqwoiftr.supabase.co:5432/postgres
```

`[YOUR-PASSWORD]` kısmını 1.1'de aldığın şifreyle değiştir ve `.env` dosyasına yaz:

```
DATABASE_URL=postgresql://postgres:<SIFREN>@db.arcbxiywnlmrlqwoiftr.supabase.co:5432/postgres
```

> **Hangi bağlantıyı seçmeli?** Sayfada üç seçenek olabilir: *Direct connection*,
> *Session pooler*, *Transaction pooler*. Bizim işimiz **Direct connection** ya da
> **Session pooler** — çünkü migration'lar ve kuyruk işlemleri transaction
> kullanıyor. *Transaction pooler* (port 6543) transaction'ları desteklemediği
> için **kullanma**.
>
> Şifrende `@ : / ?` gibi karakterler varsa URL-encode edilmeleri gerekir
> (`@` → `%40`). Karışıklık olmasın diye şifreyi sadece harf ve rakamdan seçmek
> en kolayı.

### 1.3 Diğer Supabase değerleri (şimdilik gerekmiyor)

`SUPABASE_URL` ve `SUPABASE_JWT_SECRET` panel giriş sistemi yazıldığında lazım
olacak. Şimdilik boş bırakabilirsin. Hazır olduğunda:

- `SUPABASE_URL=https://arcbxiywnlmrlqwoiftr.supabase.co`
- JWT secret: Settings → API → JWT Settings

---

## 2. Google OAuth (büroların kendi hesabından mail göndermesi için)

Bu, ürünün en kritik parçası: hukuk bürosu maili **kendi Gmail hesabından**
gönderecek. Bunun için Google'da bir uygulama tanımlamamız gerekiyor.

**Önemli:** Doğrulanmamış uygulama 100 kullanıcıya kadar çalışır. Yani ilk pilot
bürolarla hemen başlayabilirsin; kullanıcı sadece onay ekranında "Google bu
uygulamayı doğrulamadı" uyarısı görür ve *Advanced → Go to ...* diyerek geçer.
Doğrulama başvurusunu paralelde yaparız.

### 2.1 Proje oluştur

1. `https://console.cloud.google.com` adresine git (Gmail hesabınla gir).
2. Üst bardaki proje seçiciye tıkla → **New Project**.
3. İsim: `Mevzudar` → **Create**.
4. Oluşunca o projenin seçili olduğundan emin ol.

### 2.2 Gmail API'yi aç

1. Sol menü → **APIs & Services** → **Library**.
2. Arama kutusuna `Gmail API` yaz.
3. **Gmail API**'ye tıkla → **Enable**.

> Bu adım atlanırsa OAuth çalışır ama mail gönderemezsin ve hata mesajı bunu
> açıkça söylemez.

### 2.3 OAuth onay ekranını yapılandır

1. Sol menü → **APIs & Services** → **OAuth consent screen**.
2. User Type: **External** → **Create**.
3. Zorunlu alanlar:
   - **App name:** `Mevzudar`
   - **User support email:** kendi mailin
   - **Developer contact information:** kendi mailin
   - (Logo ve alan adı doğrulaması şimdilik gerekmiyor)
4. **Save and Continue**.

**Scopes ekranında:**

5. **Add or Remove Scopes** butonuna bas.
6. En altta **Manually add scopes** kutusuna şunu yapıştır:
   ```
   https://www.googleapis.com/auth/gmail.send
   ```
7. **Add to Table** → **Update** → **Save and Continue**.

> **Sadece bu scope'u ekle.** `gmail.readonly`, `gmail.modify` veya
> `gmail.compose` eklersen uygulama "restricted" sınıfına girer ve yıllık
> CASA güvenlik denetimi zorunlu olur (pahalı, haftalar sürer). `gmail.send`
> "sensitive" sınıfta — sadece doğrulama yeter, denetim gerekmez.

**Test users ekranında:**

8. **Add Users** → kendi mailini ve pilot büroların mailini ekle.
9. **Save and Continue** → **Back to Dashboard**.

### 2.4 OAuth istemcisini oluştur

1. Sol menü → **APIs & Services** → **Credentials**.
2. Üstte **+ Create Credentials** → **OAuth client ID**.
3. Application type: **Web application**.
4. Name: `Mevzudar Backend`.
5. **Authorized redirect URIs** → **+ Add URI**:
   ```
   http://localhost:3000/auth/google/callback
   ```
   (Alan adı alınca üretim adresini de ekleyeceğiz.)
6. **Create**.

Ekranda **Client ID** ve **Client secret** çıkacak. İkisini de kopyala ve `.env`
dosyasına yaz:

```
GOOGLE_OAUTH_CLIENT_ID=<KOPYALADIGIN_CLIENT_ID>.apps.googleusercontent.com
GOOGLE_OAUTH_CLIENT_SECRET=<KOPYALADIGIN_CLIENT_SECRET>
```

> Client secret bir daha tam olarak gösterilmez; kaybedersen aynı ekrandan yeni
> bir secret üretebilirsin.

---

## 3. Telegram bot (alarmlar için)

1. Telegram'da **@BotFather**'a yaz.
2. `/newbot` gönder.
3. Bot adı sor: `Mevzudar Alarm`
4. Kullanıcı adı sor (benzersiz olmalı, `bot` ile bitmeli): `mevzudar_alarm_bot`
5. BotFather sana bir token verecek:
   `<RAKAMLAR>:<HARFLER>` biçiminde uzun bir dize
   → `.env`'de `TELEGRAM_BOT_TOKEN=` satırına yaz.

**Chat ID'leri bulmak için (iki telefon):**

6. Sen ve ortağın, oluşturduğun bota Telegram'dan `/start` yazın.
7. Tarayıcıda şu adresi aç (TOKEN yerine kendi token'ını koy):
   ```
   https://api.telegram.org/bot<TOKEN>/getUpdates
   ```
8. Çıkan JSON içinde her mesaj için `"chat":{"id":<SAYI>,...}` göreceksin.
   İki farklı `id` olacak — ikisini de al.
9. `.env`'e virgülle ayırarak yaz:
   ```
   TELEGRAM_CHAT_IDS=<SENIN_ID>,<ORTAGININ_ID>
   ```

> Alarm sohbetini **Rahatsız Etmeyin**'i delecek şekilde ayarla:
> iOS'ta Ayarlar → Odak → istisnalara Telegram'ı ekle;
> Android'de sohbeti aç → bildirim ayarları → önceliği yükselt.
> P1 alarmı sen "Üstlendim" butonuna basana kadar tekrar gönderilecek.

---

## 4. Şifreleme anahtarı (OAuth token'larını korumak için)

`.env`'de `TOKEN_ENCRYPTION_KEY` alanı var. Bu, büroların Gmail token'larını
veritabanında şifrelemek için kullanılıyor — sızıntı olsa bile token
kullanılamaz kalsın diye.

Üretmek için terminalde:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Çıkan değeri `.env`'e yaz. **Bu anahtarı kaybedersen kayıtlı bütün token'lar
çözülemez hale gelir**, yani bir yere de yedekle.

---

## 5. Şimdilik boş bırakabileceklerin

| Alan | Ne zaman gerekecek |
|---|---|
| `IYZICO_*` | Ödeme entegrasyonuna geldiğimizde (Faz 5) |
| `ESP_API_KEY` | Bizim adımıza bildirim maili atarken (Faz 4) |
| `INTAKE_IMAP_*` | Kurum e-bültenlerine abone olduğumuzda |
| `WHATSAPP_*`, `SLACK_WEBHOOK_URL` | Telegram yeterli olduğu sürece gerekmiyor |
| `MICROSOFT_OAUTH_*` | Outlook kullanan bürolar geldiğinde |
| `HEALTHCHECK_PING_URL` | Üretime çıkarken (healthchecks.io ücretsiz) |

---

## 6. Kontrol

Hepsini doldurduktan sonra:

```bash
npm run typecheck        # konfigürasyon şeması doğrulanır
npm run db:migrate       # migration'lar uygulanır
npm test
```

`db:migrate` başarılıysa `DATABASE_URL` doğru demektir.
