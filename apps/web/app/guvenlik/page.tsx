import Link from 'next/link';
import type { Metadata } from 'next';
import { LegalPage } from '@/components/legal/LegalPage';
import { COMPANY } from '@/lib/company';

export const metadata: Metadata = {
  title: 'Güvenlik — müvekkil verileriniz nasıl korunur',
  description:
    'Mevzudar’ın güvenlik kuralları: onaysız e-posta gitmez, kiracı ayrımı satır düzeyindedir, yapay zekâya kişisel veri gitmez, müvekkilin adı hiç tutulmaz.',
  alternates: { canonical: '/guvenlik' },
};

/**
 * Security, as rules the system enforces rather than adjectives - the same
 * register as the landing page's "Söz değil, kural" section, with the detail a
 * firm's IT contact or a careful partner would ask for, and a disclosure
 * policy that /.well-known/security.txt points at.
 */
export default function SecurityPage() {
  return (
    <LegalPage
      path="/guvenlik"
      description={String(metadata.description)}
      eyebrow="Kurumsal"
      title="Güvenlik"
      summary={
        <p>
          Bir hukuk bürosunun müvekkil listesini ve e-posta hesabını emanet ettiği bir ürünün güvenliği, söz
          olarak değil kural olarak yazılmalı. Aşağıdakilerin çoğu veritabanında zorunludur; bir yazılım hatası
          bile onları esnetemez.
        </p>
      }
      version="1.0"
      sections={[
        {
          id: 'kurallar',
          title: 'Değişmez kurallar',
          content: (
            <ul>
              <li>
                <strong>Onaysız hiçbir e-posta gitmez.</strong> Onaylanmamış bir taslak için gönderim kaydı
                oluşturulamaz. Onay alıcı listesini de kapsar; liste değişirse gönderim durur.
              </li>
              <li>
                <strong>Yapay zekâya kişisel veri gitmez.</strong> Modele yalnızca kamuya açık mevzuat metni gider.
              </li>
              <li>
                <strong>Posta kutunuz okunmaz.</strong> Gönderim, büronuzun kendi posta kutusundan SMTP ile
                yapılır — SMTP’nin okuma diye bir komutu yoktur, dolayısıyla bu bir söz değil protokolün
                kendisidir. Şifreniz büro kimliğinize bağlanarak ayrıca şifrelenir ve bağlantıyı kestiğiniz
                anda satırdan silinir.
              </li>
              <li>
                <strong>Müvekkilden yalnızca gerekeni tutarız.</strong> E-posta, segment, sabit listelerden
                seçilen profil etiketleri (konu, sektör, lisans, dil) ve onay kaydı; serbest metin alanı da, başka
                bir alan da şemada yok.
              </li>
            </ul>
          ),
        },
        {
          id: 'teknik',
          title: 'Teknik tedbirler',
          content: (
            <ul>
              <li>
                Her büronun verisi PostgreSQL satır düzeyi güvenliğiyle (RLS) ayrılır. Uygulama veritabanına bu
                ayrımı aşamayan, yetkisi kısıtlı bir rolle bağlanır ve bunu her açılışta doğrular; aşabilen bir
                rolle bağlanmışsa üretimde çalışmayı reddeder.
              </li>
              <li>Her istekteki kimlik, sorguda ayrıca büroya karşı doğrulanır.</li>
              <li>Aktarımda TLS ve HSTS; durağan hâlde disk düzeyinde şifreleme.</li>
              <li>Posta kutusu erişim anahtarları alan düzeyinde AES-256-GCM ile şifrelenir; anahtar veritabanından ayrı tutulur.</li>
              <li>Dışarıdan gelen her veri şemayla doğrulanır; sorgular parametrelidir.</li>
              <li>Hız sınırlama; güvenlik başlıkları (CSP çerçeve koruması, X-Frame-Options, nosniff, Referrer-Policy).</li>
              <li>Tarayıcımızın iç ağ adreslerine yönlendirilmesi, bağlantı anında adres denetimiyle engellenir.</li>
              <li>Uygulama kayıtlarına e-posta adresi yazılmaz; kim ne zaman ne yaptı, değiştirilemez denetim kaydında 3 yıl tutulur.</li>
              <li>Veri Avrupa Birliği’nde (Frankfurt) tutulur; saf PostgreSQL üzerinde olduğu için Türkiye’ye taşınabilir.</li>
            </ul>
          ),
        },
        {
          id: 'surec',
          title: 'Süreçler',
          content: (
            <ul>
              <li>Bağımlılık güncellemeleri otomatik izlenir; güvenlik güncellemeleri önceliklidir.</li>
              <li>Her şema değişikliğinden sonra canlı veritabanı güvenlik açısından denetlenir.</li>
              <li>
                Müvekkil verisini etkileyen bir ihlalde büroya en geç 24 saat içinde bildirim yapılır; ayrıntı{' '}
                <Link href="/yasal/veri-isleme-sozlesmesi#ihlal">Veri İşleyen Sözleşmesi</Link>’nde.
              </li>
            </ul>
          ),
        },
        {
          id: 'bildirim',
          title: 'Güvenlik açığı bildirimi',
          content: (
            <>
              <p>
                Bir açık bulduğunuzu düşünüyorsanız{' '}
                <a href={`mailto:${COMPANY.email}?subject=${encodeURIComponent('Güvenlik bildirimi')}`}>{COMPANY.email}</a>{' '}
                adresine “Güvenlik bildirimi” konusuyla yazın. Açığı yeniden üretmeye yetecek adımları ekleyin.
              </p>
              <ul>
                <li>Bildiriminizi aldığımızı 3 iş günü içinde teyit ederiz ve düzeltme sürecinde sizi bilgilendiririz.</li>
                <li>
                  İyi niyetle, yalnızca kendi hesabınızla ve başkalarının verisine erişmeden yapılan araştırmalar için
                  hukuki yola başvurmayız.
                </li>
                <li>
                  Kapsam dışı: hizmet engelleme (DoS) denemeleri, sosyal mühendislik, başka büroların ya da
                  müvekkillerin verisine erişme girişimleri, kaynak kurumların sistemleri.
                </li>
              </ul>
              <p>
                Bu yol <span className="font-mono text-[0.9em]">/.well-known/security.txt</span> dosyamızda da
                yayımlanmıştır.
              </p>
            </>
          ),
        },
      ]}
    />
  );
}
