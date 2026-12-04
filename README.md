# Mevzudar

Türkiye mevzuat takibi, AI özetleme ve hedefli müvekkil e-postası — hukuk büroları
için çok kiracılı SaaS.

Resmî Gazete, SPK, BDDK, TCMB, KVKK, GİB ve 17 kurumu daha izler; çıkan
düzenlemeyi girişimci ya da yatırımcı merceğinden özetler; hukukçunun onayına
sunar; onaylanınca **büronun kendi e-posta hesabından** ilgili müvekkillere
gönderir.

## Durum

Faz 0 tamamlandı: monorepo, veri modeli, RLS ile kiracı izolasyonu, uyum temeli.
Faz 1 (kaynak toplama çekirdeği) sırada.

## Belgeler

| Belge | İçerik |
|---|---|
| `CLAUDE.md` | Proje sözleşmesi: kırmızı çizgiler, mimari değişmezler, konvansiyonlar |
| `docs/specs/veri-alim-dayanikliligi.md` | Yedek plan zinciri, yoklama ritmi, ölü adam düğmesi |
| `docs/compliance/kvkk-veri-guvenligi-programi.md` | KVKK 2024/1718 kararına karşı tam uyum programı |
| `docs/compliance/veri-yasam-dongusu.md` | Saklama, arşivleme ve imha politikası |
| `docs/kurulum-adimlari.md` | Anahtarlar nereden alınır (Supabase veritabanı, giriş anahtarı, Telegram) |
| `docs/canliya-cikis-kontrol-listesi.md` | Dev→canlı geçişinde sessizce bozulacak şeyler |

## Kurulum

```bash
npm install
git config core.hooksPath .githooks   # sır koruması (her klonda bir kez)
cp .env.example .env      # doldur
npm run db:migrate        # migration'ları uygula
npm run typecheck
npm test
```

## Yapı

```
packages/core   ortak tipler, zod şemaları, hedefleme kuralı, hata sınıfları
packages/db     Drizzle şema + migration + RLS politikaları + kuyruk (pgmq)
apps/api        Fastify (Faz 1)
apps/worker     pgmq tüketicileri + pg_cron zamanlayıcı (Faz 1)
```

## Kırmızı çizgiler

`CLAUDE.md` içinde tamamı var. En kritik üçü:

1. **Claude'a asla kişisel veri gönderilmez** — özet girdisi yalnızca kamuya açık
   mevzuat metnidir.
2. **Hukukçu onayı olmadan hiçbir e-posta gönderilmez** — onay hem metni hem
   alıcı listesini kapsar.
3. **Hiçbir özet hedefleme kontrolünden geçmeden gönderilemez** — yatırımcıyı
   ilgilendiren yatırımcıya, girişimciyi ilgilendiren girişimciye gider.
