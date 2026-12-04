import Link from 'next/link';
import type { Metadata } from 'next';
import { CompanyName, LegalPage } from '@/components/legal/LegalPage';
import { COMPANY } from '@/lib/company';

export const metadata: Metadata = {
  title: 'Gizlilik Politikası',
  description:
    'Mevzudar’ın verinizle ne yaptığı ve ne yapmadığı: yapay zekâya kişisel veri göndermeyiz, posta kutunuzu okumayız, veri satmayız.',
  alternates: { canonical: '/yasal/gizlilik' },
};

/**
 * The privacy policy in plain words. The KVKK notice is the legally complete
 * text; this is what a person reads first, so it leads with what we do not do.
 */
export default function PrivacyPage() {
  return (
    <LegalPage
      path="/yasal/gizlilik"
      description={String(metadata.description)}
      title="Gizlilik Politikası"
      summary={
        <p>
          Verinizle ne yaptığımızın kısa ve açık dille özeti. Hukuki olarak tam metin{' '}
          <Link href="/yasal/kvkk-aydinlatma" className="text-text-on-ink underline underline-offset-4">
            KVKK Aydınlatma Metni
          </Link>
          ’dir; ikisi çelişirse o geçerlidir.
        </p>
      }
      version="1.1"
      sections={[
        {
          id: 'kisaca',
          title: 'Kısaca',
          content: (
            <ul>
              <li>Hesabınız için yalnızca bir giriş adı ve şifrenizin geri çevrilemez özetini tutarız. Adınızı, büronuzun adını, e-posta adresinizi, adres ya da fatura bilgisi istemeyiz.</li>
              <li>Müvekkillerinizin yalnızca e-posta adresini, segmentini ve sabit listelerden seçtiğiniz profil etiketlerini (konu, sektör, lisans, dil) tutarız; adlarını tutmayız.</li>
              <li>Yapay zekâya kişisel veri göndermeyiz. Modele giden tek şey kamuya açık mevzuat metnidir.</li>
              <li>Posta kutunuzu SMTP ile bağlarsınız. SMTP yalnızca gönderir, okuma komutu yoktur: posta kutunuzdaki iletileri okuyamayız.</li>
              <li>Veri satmayız, reklam için paylaşmayız, sizi başka sitelerde izlemeyiz.</li>
              <li>Hiçbir e-posta, siz metni ve alıcı listesini onaylamadan gönderilmez.</li>
              <li>Saklama süreleri sistemde tanımlıdır; süresi dolan veri kendiliğinden silinir.</li>
            </ul>
          ),
        },
        {
          id: 'kim',
          title: 'Biz kimiz',
          content: (
            <p>
              Mevzudar, <CompanyName /> tarafından sunulan, hukuk bürolarına yönelik bir mevzuat takip ve özetleme
              hizmetidir. Bu politikadaki işlemelerin veri sorumlusu biziz.
            </p>
          ),
        },
        {
          id: 'topladiklarimiz',
          title: 'Ne topluyoruz',
          content: (
            <>
              <p>
                <strong>Hesap:</strong> giriş adınız, şifrenizin ve kurtarma kodunuzun geri çevrilemez özeti,
                rolünüz ve paketiniz. Bildirim almak isterseniz, yalnızca sizin yazdığınız bir bildirim adresi;
                şifrenizi unutursanız 15 dakika geçerli sıfırlama kodu da yalnızca o adrese gider ve kodun
                kendisi değil, geri çevrilemez özeti tutulur.
              </p>
              <p>
                <strong>Kullanım:</strong> hangi taslağı kimin ne zaman düzenleyip onayladığı — hukuki bir onayın
                kaydı olduğu için tutulur. IP adresinizi kendi kayıtlarımıza yazmayız.
              </p>
              <p>
                <strong>Gönderim (müvekkile yazıyorsanız):</strong> bağladığınız posta kutusunun adresi ve SMTP bilgileri.
                Şifre veritabanında ayrıca, alan düzeyinde şifrelenir.
              </p>
              <p>
                <strong>Deneme:</strong> ücretsiz denemenin bir kez kullanıldığını bilmek için giriş adınızdan
                türetilen, geri döndürülemez bir özet. Giriş adının kendisi değil.
              </p>
            </>
          ),
        },
        {
          id: 'muvekkil-verisi',
          title: 'Müvekkillerinizin verisi',
          content: (
            <p>
              Müvekkillerinizi kaydederseniz — her pakette mümkündür — onların verisi üzerinde veri sorumlusu siz olursunuz;
              biz yalnızca sizin talimatınızla işleriz. Müvekkilden e-posta, segment, profil etiketleri (konu, sektör,
              lisans, dil — hepsi sabit listelerden) ve onay kaydı dışında bir alan tutulmaz; ad tutulmaz.
              Abonelikten çıkan müvekkilin kişisel verisi silinir. Bu ilişkiyi{' '}
              <Link href="/yasal/veri-isleme-sozlesmesi">Veri İşleyen Sözleşmesi</Link> düzenler.
            </p>
          ),
        },
        {
          id: 'guvenlik',
          title: 'Güvenlik',
          content: (
            <p>
              Her büronun verisi veritabanında satır düzeyinde ayrılır; bir büro diğerinin kaydını göremez.
              Aktarımda ve durağan hâlde şifreleme, posta kutusu şifreleri için ayrıca alan düzeyinde şifreleme ve
              yalnızca eklenebilen bir denetim kaydı kullanırız. Ayrıntılar{' '}
              <Link href="/guvenlik">Güvenlik</Link> sayfasında.
            </p>
          ),
        },
        {
          id: 'cerezler',
          title: 'Çerezler',
          content: (
            <p>
              Yalnızca sitenin çalışması için gerekli çerezleri ve tarayıcı depolamasını kullanırız. Analitik ya da pazarlama çerezi
              kullanmaya başlarsak önce izninizi isteriz. Ayrıntı ve tercihleriniz:{' '}
              <Link href="/yasal/cerez-politikasi">Çerez Politikası</Link>.
            </p>
          ),
        },
        {
          id: 'haklariniz',
          title: 'Haklarınız ve bize ulaşmak',
          content: (
            <p>
              Verinizi görmek, düzeltmek, silmek ya da işlenmesine itiraz etmek için{' '}
              <a href={`mailto:${COMPANY.email}`}>{COMPANY.email}</a> adresine yazabilirsiniz; en geç 30 gün
              içinde cevap veririz. Hesabınızı panelde <em>Hesabım</em> sayfasından kendiniz de kapatabilirsiniz. Başvuru yolları: <Link href="/yasal/kvkk-basvuru">KVKK Başvuru Rehberi</Link>.
            </p>
          ),
        },
      ]}
    />
  );
}
