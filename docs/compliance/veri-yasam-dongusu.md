# Veri Yaşam Döngüsü — Çöp Veri Tutmama Politikası

**İlke:** Sistemde gereksiz veri birikmesin, ama **hukuki ispat değeri olan hiçbir
şey silinmesin.**

Bu ikisi çelişmez, çünkü ayrı şeylerdir: bir özetin *gövdesi* hacimdir, *kime ne
zaman gönderildiği* kanıttır. Hacmi atarız, kanıtı saklarız.

---

## 1. Neden sadece "sil" demiyoruz

Üç ayrı baskı var ve üçü farklı yöne çekiyor:

1. **KVKK veri minimizasyonu:** amaç için gerekmeyen kişisel veri saklanamaz.
2. **ETK ispat yükü:** ticari elektronik iletinin gönderildiğini ve onayın
   alındığını kanıtlamak zorundayız — 3 yıl.
3. **Mesleki sorumluluk:** müvekkil "siz bana bunu hiç söylemediniz" derse,
   hukuk bürosunun elinde ne söylediğinin kaydı olmalı.

Hepsini birden karşılayan tek yol, **kademeli inceltme**: veriyi bir anda yok
etmek yerine, önce gövdesini atıp künyesini bırakmak.

---

## 2. Üç durum

`documents`, `summaries` ve `drafts` tablolarında `lifecycle` alanı var:

| Durum | Ne var | Ne yok |
|---|---|---|
| `active` | Her şey | — |
| `archived` | Künye: başlık, kaynak URL, resmî sayı, tarih, hash, kime gönderildi | **Gövde metni silinmiş** |
| `purged` | Sadece hash (tekrar işlememek için) | Her şey |

`archived` bu tasarımın kilit noktasıdır. Bir yıl önceki tebliğin 300 kelimelik
özetini saklamamıza gerek yok; ama o tebliğin var olduğunu, hangi müvekkile ne
zaman gönderildiğini ve kaynağının nerede olduğunu saklamak zorundayız.
Veritabanı bunu kısıtla garanti ediyor: gövde silinmişse `body_purged_at` dolu
olmak zorunda (`documents_purge_consistent`).

---

## 3. Kural tablosu

Süreler `retention_policies` tablosunda **veri olarak** duruyor; gecelik iş bu
satırları okuyup uygular. Kod değişmeden süre değiştirilebilir.

| Veri | Süre | Ne olur | Neden |
|---|---|---|---|
| **`audience='none'` belgeler** | **anında** | Özetlenmez; sadece `content_hash` saklanır | Atama kararları, ihale ilanları. Resmî Gazete'nin günlük hacminin büyük kısmı. Hash kalır ki tekrar işlenmesin |
| **Ham HTML/PDF** (`raw_snapshots`) | 90 gün | **Silinir** | Sadece parser hatası ayıklamak için. Kişisel veri yok, kamuya açık mevzuat. En hacimli veri |
| **Reddedilen taslaklar** | 30 gün | **Silinir** | Hukukçu beğenmedi, gönderilmedi. Kanıt değeri yok. `discard_reason` istatistik için kalır |
| **Kullanılmayan özet varyantları** | 90 gün | **Silinir** | Üretilip hiçbir büro tarafından açılmamış stiller (`use_count = 0`) |
| **Belge gövdesi** (`documents.body_text`) | 180 gün | **Arşiv** — gövde gider, künye kalır | Kaynak zaten kurumun sitesinde duruyor; `source_url` ile her zaman geri bulunur |
| **Özet gövdesi** (`summaries.body_tr`) | 365 gün | **Arşiv** — gövde gider, künye kalır | Bir yıl sonra metnin kendisi değil, gönderildiği bilgisi önemli |
| **Gönderilmiş taslak gövdesi** | **3 yıl** | Korunur, sonra arşiv | Müvekkile fiilen bu metin gitti; mesleki sorumluluk kaydı |
| **Gönderim kaydı** (`deliveries`) | **3 yıl** | **Dokunulmaz** | ETK ispat yükü |
| **Onay kaydı** (`consent_*`) | Alıcı silinene + 3 yıl | **Dokunulmaz** | ETK: onayı kanıtlamak veri sorumlusunun yükümlülüğü |
| **Denetim logu** (`audit_log`) | **3 yıl** | **Dokunulmaz** | KVKK hesap verebilirlik |
| **Alıcı kişisel verisi** | Abonelik + 180 gün | Silinir | Hizmet ilişkisi bitti |
| **Güvenlik logları** | 365 gün | Silinir | Olay incelemesi |

---

## 4. "Tarihi geçmiş" mevzuat

Kullanıcının sorduğu asıl durum bu: yürürlükten kalkmış veya uyum tarihi geçmiş
düzenlemeler.

İki alan bunu izliyor:

- **`documents.effective_until`** — metinde bir uyum son tarihi geçiyorsa
  sınıflandırıcı buraya yazar. Tarih geçtikten **90 gün sonra** belge erken
  arşive düşer; artık kimseye gönderilmeyecek bir yükümlülüğün tam metnini
  tutmanın anlamı yok.
- **`documents.superseded_by_document_id`** — daha sonraki bir düzenleme bunu
  değiştirdiyse/yürürlükten kaldırdıysa, yeni belgeye işaret eder. Eskisi
  **derhal** arşive düşer ama **silinmez**: hukukçunun "o tarihte hangi kural
  geçerliydi" sorusunu cevaplayabilmesi gerekir.

Eski belge silinmez çünkü hukukta geçmiş hâli bilmek gerekir. Sadece gövdesi
gider; künyesi, kaynağı ve hangi belgeyle değiştiği kalır.

---

## 5. Uygulama

- **Gecelik iş** (`retention` kuyruğu) `retention_policies` satırlarını okur,
  her veri kümesi için süresi dolanları arşivler veya siler.
- **Sahip bağlantısıyla çalışır** (`mr_app` değil): `audit_log` üzerinde
  uygulamanın `DELETE` yetkisi yok, olmamalı da.
- **Her imha işlemi `audit_log`'a yazılır** — neyin, ne zaman, hangi kurala
  dayanarak silindiği kayıt altındadır. KVKK denetiminde "imha politikanızı
  uyguladığınızı gösterin" denildiğinde cevabımız budur.
- **Ham dosyalar Postgres'te değil**, S3-uyumlu nesne deposunda tutulur; oradaki
  yaşam döngüsü kuralı 90 günde otomatik siler. Veritabanı sadece `storage_key`
  taşır.
- **Kuru çalıştırma:** iş önce ne sileceğini raporlar, onaylanınca uygular.
  İlk üretim çalıştırmasında bu zorunludur.

---

## 6. Bu neyi kazandırıyor

- Resmî Gazete'nin günlük hacminin büyük kısmı (`audience='none'`) **hiç
  depolanmıyor** — en büyük tasarruf, en ucuz yerden.
- Ham HTML/PDF 90 günde gidiyor — ikinci en büyük hacim.
- Bir yıl sonrası için sadece künye kalıyor: satır başına birkaç yüz bayt.
- Buna karşılık ETK ve KVKK'nın istediği her kanıt, istendiği süre boyunca
  yerinde duruyor.
