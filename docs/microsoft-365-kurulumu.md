# Outlook / Microsoft 365 ile gönderim — kurulum

Büro paketinde müvekkil bülteni büronun kendi posta kutusundan çıkar. Gmail'in
yanında artık Outlook ve Microsoft 365 da bağlanabiliyor. Bu belge, bunun için
Microsoft tarafında **bir kez** yapılacak uygulama kaydını ve büroların
karşılaşabileceği yönetici onayı durumunu anlatır.

İstenen tek posta izni **`Mail.Send`**'dir (kırmızı çizgi #7). `Mail.Read`,
`Mail.ReadWrite`, `Mail.Send.Shared` ve posta kutusunu okuyan hiçbir izin
istenmez; böyle bir izin taşıyan bağlantı hem kodda
(`packages/delivery/src/microsoft.ts`) hem veritabanında
(`email_accounts_scopes_are_send_only`) reddedilir.

---

## 1. Uygulama kaydı (Microsoft Entra yönetim merkezi)

`https://entra.microsoft.com` → **Uygulamalar → Uygulama kayıtları → Yeni kayıt**

| Alan | Değer | Neden |
|---|---|---|
| Ad | `Mevzudar` | Büronun onay ekranında göreceği ad |
| Desteklenen hesap türleri | **Herhangi bir kuruluş dizinindeki hesaplar ve kişisel Microsoft hesapları** | Kod `MICROSOFT_OAUTH_TENANT_ID=common` ile çalışır: Microsoft 365 kullanan büro da, kişisel Outlook.com adresi olan avukat da bağlanabilir |
| Yeniden yönlendirme URI'si | Platform **Web**: `https://<alanadi>/auth/microsoft/callback` | Koddaki `MICROSOFT_CALLBACK_PATH` ile birebir aynı olmalı |

Yerel geliştirme için aynı kayda ikinci bir URI eklenir:
`http://localhost:3000/auth/microsoft/callback`. Microsoft `http://` adresini
yalnızca `localhost` için kabul eder.

> **Birebir eşleşme:** Sondaki `/`, `http`/`https` ya da port farkı
> `AADSTS50011` (redirect URI eşleşmedi) hatası verir. Kopyala-yapıştır yap.

### 1.1 Kimlik bilgileri

- **Genel bakış → Uygulama (istemci) kimliği** → `.env` içinde `MICROSOFT_OAUTH_CLIENT_ID`
- **Sertifikalar ve gizli diziler → Yeni istemci gizli dizisi** → oluşan
  **Değer** (Gizli dizi kimliği değil) → `MICROSOFT_OAUTH_CLIENT_SECRET`

Gizli dizinin **son kullanma tarihi vardır** (en fazla 24 ay). Süresi dolduğunda
bütün Microsoft bağlantıları aynı gün gönderimi durdurur ve hata
`AADSTS7000222` olarak görünür. Tarihi takvime yaz; yenisini süre dolmadan
ekleyip `.env`'i güncelle, eskisini ondan sonra sil (bkz. kontrol listesi 1M.4).

### 1.2 API izinleri

**API izinleri → İzin ekle → Microsoft Graph → Temsilci izinleri:**

- `Mail.Send`
- `openid`, `email`, `offline_access`

Kayıtla birlikte varsayılan gelen `User.Read` **kaldırılabilir**; kod onu
istemez. Bir kiracı yine de verirse bağlantı reddedilmez, çünkü yalnızca oturum
açan kişinin temel profilini okur, postasını değil.

**Uygulama izinleri (Application permissions) eklenmez.** Uygulama izni olarak
`Mail.Send`, bir kiracıdaki *herkesin* adına oturum açmadan göndermek demektir.
Biz yalnızca bağlantıyı kuran kişinin kendi posta kutusundan, onun verdiği temsilci
izniyle göndeririz.

### 1.3 Belirteç yapılandırması

**Belirteç yapılandırması → İsteğe bağlı talep ekle → Kimlik (ID) → `email`**

Bağlanan adres kimlik belirtecindeki `email` talebinden okunur; yoksa oturum
adına (`preferred_username`) düşülür. Microsoft 365'te oturum adı ile posta
kutusunun birincil adresi farklı olabilir (ör. `ahmet@buro.onmicrosoft.com` ile
`ahmet@buro.av.tr`). Gönderimde `From` bu adres olur ve Exchange, posta
kutusunun kendi adresi olmayan bir `From`'u `ErrorSendAsDenied` ile reddeder.
`email` talebi açıkken bu durum ortaya çıkmaz.

### 1.4 Yayımcı doğrulaması

**Markalama ve özellikler → Yayımcı etki alanı** ve mümkünse **Doğrulanmış
yayımcı** (Microsoft AI Cloud Partner Program kimliğiyle).

Doğrulanmamış yayımcının uygulamasına pek çok kurumsal kiracı, kullanıcının
kendi başına onay vermesine izin vermez. Doğrulama olmadan da çalışır, ama
büroların çoğu bir sonraki bölümdeki yönetici onayı adımına düşer.

---

## 2. Büronun tarafında: yönetici onayı

Büro Ayarlar'da **Posta kutusu bağla → Outlook / Microsoft 365** seçer ve
Microsoft'un oturum ekranına gider.

- **Kişisel Outlook.com / Hotmail hesabı:** kişi izni kendisi verir, bitti.
- **Microsoft 365, kullanıcı onayına açık kiracı:** kişi izni kendisi verir.
- **Microsoft 365, kullanıcı onayı kısıtlı kiracı** (kurumsal büroların
  çoğu): ekranda *"Yönetici onayı gerekli"* yazar. Büronun Microsoft 365
  yöneticisi iki yoldan birini seçer:
  1. Bağlantıyı kendi hesabıyla başlatır ve onay ekranında **"Kuruluşunuz
     adına onay verin"** kutusunu işaretler; ya da
  2. Entra yönetim merkezinde **Kurumsal uygulamalar → Mevzudar → İzinler →
     Yönetici onayı ver** der.

Yönetici onayı yalnızca *temsilci* izni verir: her avukat yine kendi oturumunu
açıp kendi posta kutusunu bağlar; uygulama kimsenin adına onun haberi olmadan
gönderemez. Panel yardım sayfasında bu anlatılıyor
(`/panel/yardim#microsoft-365`).

---

## 3. Çalışırken bilinmesi gerekenler

| Konu | Davranış | Nerede |
|---|---|---|
| **Yenileme belirteci döner** | Microsoft her yenilemede yeni bir yenileme belirteci verebilir. İşçi yenisini büronun kimliğine bağlı olarak şifreler ve **gönderimden önce** saklar | `apps/worker/src/handlers/deliver.ts` → `keepRotatedToken` |
| **90 gün kullanılmayan bağlantı** | Hiç gönderim yapılmazsa yenileme belirteci süresi dolar; ilk gönderim `invalid_grant` alır ve bağlantı "yeniden bağlanmalı" olarak işaretlenir | `refreshMicrosoftToken` |
| **Kanıt kimliği** | `sendMail` 202 döner ve gövde boştur; sağlayıcı kimliği yoktur. ETK kanıtı olarak bizim ürettiğimiz `Message-ID` saklanır — alıcının sunucusunun kaydettiği başlığın aynısı | `createMicrosoftSender` |
| **Gönderilmiş Öğeler** | İleti büronun kendi Gönderilmiş Öğeler klasörüne düşer | Graph varsayılanı |
| **Abonelikten çıkma başlıkları** | İleti MIME olarak gider; `List-Unsubscribe` ve `List-Unsubscribe-Post` korunur. Graph'ın JSON biçimi yalnızca `X-` ile başlayan özel başlıklara izin verdiği için MIME seçildi | `packages/delivery/src/message.ts` |
| **Günlük sınır** | Bizim tavanımız (`email_accounts.daily_send_limit`, varsayılan 400) Exchange Online'ın sınırının çok altında. Kişisel Outlook.com hesaplarının sınırı çok daha düşüktür; o büroların tavanı düşürülmeli | `loadSendableDelivery` |
| **Koşullu erişim** | Kiracının koşullu erişim ilkesi (ör. yalnızca yönetilen cihaz) belirteci engelleyebilir; hata `interaction_required` olarak gelir ve yeniden bağlanma istenir | `refreshMicrosoftToken` |

---

## 4. `.env`

```
MICROSOFT_OAUTH_CLIENT_ID=<Uygulama (istemci) kimliği>
MICROSOFT_OAUTH_CLIENT_SECRET=<İstemci gizli dizisinin Değeri>
MICROSOFT_OAUTH_TENANT_ID=common
```

`MICROSOFT_OAUTH_TENANT_ID` tek bir büroya kurulan bir dağıtımda o büronun
kiracı kimliğine sabitlenebilir. Üçü de boşsa Microsoft bağlantısı kapalıdır;
API `/oauth/microsoft/*` isteklerine 501 döner, Gmail etkilenmez.
