import Link from 'next/link';
import type { Metadata } from 'next';
import { CompanyField, CompanyName, LegalPage } from '@/components/legal/LegalPage';
import { COMPANY } from '@/lib/company';

export const metadata: Metadata = {
  title: 'KVKK Başvuru Rehberi',
  description: 'Kişisel verinizle ilgili bir talebi Mevzudar’a nasıl ileteceğiniz ve ne zaman cevap alacağınız.',
  alternates: { canonical: '/yasal/kvkk-basvuru' },
};

/**
 * How to exercise KVKK m.11 rights with us - per the Veri Sorumlusuna Başvuru
 * Usul ve Esasları Hakkında Tebliğ.
 *
 * No web form that collects an identity number. The communiqué asks for one in
 * a written application; a form on this site would make us hold it for every
 * visitor who fills it in. The channels below reach us without that.
 */
export default function KvkkApplicationPage() {
  return (
    <LegalPage
      path="/yasal/kvkk-basvuru"
      description={String(metadata.description)}
      title="KVKK Başvuru Rehberi"
      summary={
        <p>
          KVKK m.11’deki haklarınızı kullanmak için bize nasıl başvuracağınız. Başvurular en geç 30 gün içinde,
          ücretsiz sonuçlandırılır.
        </p>
      }
      version="1.1"
      sections={[
        {
          id: 'once',
          title: 'Önce şunu belirleyin: veri kimde?',
          content: (
            <>
              <p>
                <strong>Mevzudar kullanıcısıysanız</strong> ya da sitemizi ziyaret ettiyseniz, veri sorumlusu
                biziz; başvurunuzu aşağıdaki yollarla bize yapın.
              </p>
              <p>
                <strong>Bir hukuk bürosundan Mevzudar aracılığıyla e-posta alıyorsanız</strong>, verinizin sorumlusu
                o bürodur; biz büro adına işleriz. Başvurunuzu doğrudan büroya yapmanız en hızlı yoldur. Bize
                ulaşırsanız talebinizi gecikmeksizin ilgili büroya iletir, yanıtlaması için gereken araçları
                sağlarız. Yalnızca e-posta almayı durdurmak istiyorsanız her iletideki abonelikten çıkma bağlantısı
                yeterlidir ve anında işler.
              </p>
            </>
          ),
        },
        {
          id: 'yollar',
          title: 'Başvuru yolları',
          content: (
            <ul>
              <li>
                <strong>E-posta:</strong> Panele kaydettiğiniz bildirim adresinizden{' '}
                <a href={`mailto:${COMPANY.email}?subject=${encodeURIComponent('KVKK başvurusu')}`}>{COMPANY.email}</a>.
                Hesabınızda e-posta adresi tutmadığımız için başka bir adresten gelen başvurularda, hesabın size ait
                olduğunu panele giriş yaparak doğrulamanızı isteriz.
              </li>
              <li>
                <strong>Panel:</strong> Hesabınızı ve ona bağlı verileri <em>Hesabım</em> sayfasından kendiniz
                kapatabilirsiniz; silme talebi için ayrıca başvurmanız gerekmez.
              </li>
              <li>
                <strong>KEP:</strong> <CompanyField field="kepAddress" label="KEP adresi" /> (güvenli elektronik
                imza veya mobil imza ile)
              </li>
              <li>
                <strong>Yazılı:</strong> <CompanyName />, <CompanyField field="addressTr" label="adres" /> — ıslak
                imzalı dilekçeyle
              </li>
            </ul>
          ),
        },
        {
          id: 'icerik',
          title: 'Başvuruda bulunması gerekenler',
          content: (
            <>
              <p>Veri Sorumlusuna Başvuru Usul ve Esasları Hakkında Tebliğ m.5 uyarınca başvurunuzda:</p>
              <ol>
                <li>adınız, soyadınız ve yazılı başvurularda imzanız,</li>
                <li>
                  Türkiye Cumhuriyeti vatandaşıysanız T.C. kimlik numaranız; değilseniz uyruğunuz ve pasaport ya da
                  kimlik numaranız,
                </li>
                <li>tebligata esas yerleşim yeri ya da iş yeri adresiniz,</li>
                <li>varsa bildirime esas e-posta adresiniz, telefon ve faks numaranız,</li>
                <li>talebinizin konusu</li>
              </ol>
              <p>
                bulunmalıdır. Bu liste Tebliğ’in başvuru için aradığı bilgilerdir; bunları yalnızca başvurunuzu
                sonuçlandırmak için kullanırız ve ürünün veritabanına kaydetmeyiz. Başvurunun size ait
                olduğundan emin olamazsak kimliğinizi doğrulamak için ek bilgi isteyebiliriz.
              </p>
            </>
          ),
        },
        {
          id: 'sure',
          title: 'Ne zaman cevap alırsınız',
          content: (
            <p>
              Başvurunuz bize ulaştığı tarihten itibaren en geç 30 gün içinde, talebinizin niteliğine göre
              sonuçlandırılır ve size yazılı ya da elektronik olarak bildirilir. İşlem ücretsizdir; ayrıca bir
              maliyet gerektirmesi hâlinde Kurulca belirlenen tarifedeki ücret alınabilir. Başvurunuz reddedilir,
              verilen cevabı yetersiz bulur ya da süresinde cevap alamazsanız, cevabı öğrendiğiniz tarihten
              itibaren 30 gün ve her hâlde başvuru tarihinden itibaren 60 gün içinde Kişisel Verileri Koruma
              Kurulu’na şikâyette bulunabilirsiniz (KVKK m.14).
            </p>
          ),
        },
        {
          id: 'haklar',
          title: 'Haklarınızın tam listesi',
          content: (
            <p>
              KVKK m.11 kapsamındaki haklarınız <Link href="/yasal/kvkk-aydinlatma#haklariniz">KVKK Aydınlatma Metni</Link>
              ’nde sayılmıştır.
            </p>
          ),
        },
      ]}
    />
  );
}
