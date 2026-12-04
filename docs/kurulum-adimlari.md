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

### 1.3 Supabase'den başka bir şey gerekmiyor

Supabase bu projede yalnızca **veritabanı barındırıyor**. Kimlik doğrulama
25 Eylül 2026'dan beri bizim: giriş adı, şifre ve kendi imzaladığımız jetonlar
(`AUTH_JWT_SECRET`, aşağıda). `SUPABASE_URL` ve `SUPABASE_JWT_SECRET` kaldırıldı;
`.env`'de duruyorlarsa silebilirsin, hiçbir kod okumuyor.

Bu, KVKK taşınabilirlik kararının doğrudan sonucu: kişisel verinin Türkiye'ye
taşınabilmesi gerekiyordu ve kimlik, taşınamayan tek parçaydı.

---

## 2. Giriş anahtarı ve posta kutusu

### 2.1 `AUTH_JWT_SECRET`

Erişim jetonlarını bununla imzalayıp bununla doğruluyoruz. Üret, **yazma**:

```bash
openssl rand -base64 48
```

Boş bırakırsan API ayağa kalkar ve bütün ürün uçlarına 501 döner — çökmez,
çalışmaz. Bu anahtarı eline geçiren herkes, herhangi bir büronun herhangi bir
kullanıcısı adına jeton üretebilir; parola yöneticisinde tut.

Değiştirirsen bütün açık oturumlar geçersiz olur (kimse veri kaybetmez, herkes
yeniden giriş yapar). Bir sızıntı şüphesinde yapılacak şey budur.

### 2.2 Büroların posta kutusu — yapılandırılacak bir şey yok

Ürünün en kritik parçası: hukuk bürosu maili **kendi posta kutusundan** gönderir.
25 Eylül 2026'ya kadar bu bir OAuth bağlantısıydı ve her sağlayıcı için ayrı bir
kurulum gerekiyordu — Google Cloud projesi, onay ekranı, doğrulama başvurusu,
Azure uygulama kaydı. Hepsi kaldırıldı.

Artık büro, panelde **SMTP** bilgilerini giriyor: sunucu, port, şifreleme,
kullanıcı adı, şifre. Bunun üç sonucu var:

1. **Senin tarafında kurulacak bir şey yok.** OAuth istemcisi, onay ekranı,
   kapsam listesi, doğrulama başvurusu — hiçbiri yok.
2. **Her sağlayıcı çalışıyor.** Google Workspace, Microsoft 365, Yandex 360,
   Zoho, iCloud ve büronun kendi hostingi. Eskiden kendi alan adını kendi
   sunucusunda barındıran bir büro hiçbir şey bağlayamıyordu; Türkiye'deki
   büroların önemli bir kısmı bu durumda.
3. **Kırmızı çizgi #7 yapısal hâle geldi.** Kapsam denetlemeye gerek yok: SMTP'nin
   okuma komutu yoktur. Bu kimlik bilgisi bir gelen kutusunu açamaz, çünkü
   protokol bunu ifade edemiyor.

Sağlayıcı başına tuzaklar (Google'ın uygulama şifresi, Microsoft'un kiracı
genelinde kapalı gelen SMTP AUTH'u, Yandex'in istemci erişimi ayarı) panelde,
sağlayıcı seçildiği anda yazıyor — `packages/delivery/src/providers.ts`. Doğru
yer orası: bunu okuyacak kişi sen değil, bağlantıyı kuran avukat.

Tek gereken ortam değişkeni `TOKEN_ENCRYPTION_KEY` (bölüm 4): büronun SMTP
şifresi onunla mühürleniyor.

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

## 4. Şifreleme anahtarı (büroların posta kutusu şifresini korumak için)

`.env`'deki `TOKEN_ENCRYPTION_KEY`, büroların SMTP şifrelerini veritabanında
mühürlemek için kullanılıyor — veritabanı sızsa bile şifreler kullanılamaz
kalsın diye. Mühür büro kimliğine bağlanır (AAD = org id): bir şifre başka bir
büronun satırına taşınırsa açılmaz. Üretmek için:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Çıkan değeri `.env`'e yaz. **Bu anahtarı kaybedersen kayıtlı bütün posta
kutusu şifreleri çözülemez hâle gelir** ve her büronun yeniden bağlanması
gerekir; bir yere yedekle.

---

## 5. Şimdilik boş bırakabileceklerin

| Alan | Ne zaman gerekecek |
|---|---|
| `PAYMENT_PROVIDER*` | Ödeme entegrasyonunda (Faz 5); sağlayıcı henüz seçilmedi (PayTR ya da iyzico) |
| `ESP_API_KEY` | Bizim adımıza bildirim maili atarken (Faz 4) |
| `INTAKE_IMAP_*` | Kurum e-bültenlerine abone olduğumuzda |
| `WHATSAPP_*`, `SLACK_WEBHOOK_URL` | Telegram yeterli olduğu sürece gerekmiyor |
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
