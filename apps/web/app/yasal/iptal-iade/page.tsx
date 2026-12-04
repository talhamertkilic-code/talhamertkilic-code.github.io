import Link from 'next/link';
import type { Metadata } from 'next';
import { LegalPage } from '@/components/legal/LegalPage';
import { COMPANY } from '@/lib/company';
import { TRIAL } from '@/lib/product';

export const metadata: Metadata = {
  title: 'İptal ve İade Koşulları',
  description: 'Mevzudar’da deneme, aylık ve yıllık abonelikte iptal; hangi durumda ne iade edilir.',
  alternates: { canonical: '/yasal/iptal-iade' },
};

/**
 * Cancellation and refunds, stated the way the site promises them: no card
 * for the trial, no commitment, no charge nobody asked for.
 */
export default function CancellationPage() {
  return (
    <LegalPage
      path="/yasal/iptal-iade"
      description={String(metadata.description)}
      title="İptal ve İade Koşulları"
      summary={<p>Taahhüt yok. Aboneliğinizi istediğiniz zaman, panelden tek adımla sonlandırabilirsiniz.</p>}
      version="1.1"
      sections={[
        {
          id: 'deneme',
          title: 'Ücretsiz deneme',
          content: (
            <p>
              {TRIAL.days} günlük denemede ödeme bilgisi istenmez, dolayısıyla iptal edilecek bir ödeme de yoktur.
              Süre dolduğunda hesap kendiliğinden durur ve ücret alınmaz. Hesabınızı ve verilerinizi hemen kapatmak
              isterseniz panelde <em>Hesabım</em> sayfasını kullanabilirsiniz.
            </p>
          ),
        },
        {
          id: 'iptal',
          title: 'Aboneliği iptal etmek',
          content: (
            <ul>
              <li>
                İptal panelde <em>Paket ve ödeme</em> sayfasından yapılır. E-postayla da talep edebilirsiniz; hesabınızda
                e-posta adresi bulunmadığı için talebin size ait olduğunu panele giriş yaparak doğrulamanızı
                isteriz.
              </li>
              <li>İptal, içinde bulunduğunuz dönemin sonunda geçerli olur; o güne kadar hizmeti kullanmaya devam edersiniz.</li>
              <li>İptalden sonra yenileme yapılmaz ve yeni bir ücret alınmaz.</li>
            </ul>
          ),
        },
        {
          id: 'iade',
          title: 'İade',
          content: (
            <>
              <ul>
                <li>Aylık ve yıllık aboneliklerde, başlamış dönemin kullanılmayan kısmı için kısmi iade yapılmaz.</li>
                <li>
                  Hatalı ya da mükerrer tahsilatlar tamamen iade edilir. Bunu fark ederseniz bize yazın; iade, ödeme
                  kuruluşu üzerinden aynı karta yapılır.
                </li>
                <li>
                  Hizmetin Mevzudar’dan kaynaklanan bir nedenle bir dönem içinde kesintisiz 72 saatten uzun
                  sunulamaması hâlinde, o süreye düşen bedel orantılı olarak iade edilir ya da bir sonraki döneme
                  mahsup edilir. Kullanım Koşulları’nın değişmesi ya da yeni bir alt veri işleyen eklenmesi
                  nedeniyle aboneliğini sonlandıran Büro’ya, ödenmiş ve kullanılmamış döneme düşen bedel iade
                  edilir.
                </li>
              </ul>
              <p>
                İadeler, ödeme kuruluşunun ve bankanızın işlem sürelerine bağlı olarak genellikle 10 iş günü içinde
                hesabınıza yansır.
              </p>
            </>
          ),
        },
        {
          id: 'paket-degisikligi',
          title: 'Paket değiştirmek',
          content: (
            <p>
              Üst pakete geçişte fark, dönemin kalan günlerine göre orantılı olarak hesaplanır. Alt pakete geçiş,
              içinde bulunulan dönemin sonunda geçerli olur. Alt pakete geçebilmek için büronun o paketin
              kullanıcı ve müvekkil sınırına sığması gerekir (Solo: yalnızca siz ve 50 müvekkil); fazlası
              geçişten önce çıkarılır. Müvekkile gönderim her pakette olduğu için geçişte liste dondurulmaz.
            </p>
          ),
        },
        {
          id: 'veriler',
          title: 'Sona erdiğinde verileriniz',
          content: (
            <p>
              Abonelik sona erdiğinde hesabınız askıya alınır, verileriniz hemen silinmez; yeniden abone
              olduğunuzda kaldığınız yerden devam edersiniz. Aboneliğin sona ermesinden 180 gün sonra müvekkil
              kişisel verisi silinir. Verilerin tamamını hemen silmek için hesabınızı panelde <em>Hesabım</em>
              sayfasından kapatabilirsiniz. Saklama süreleri{' '}
              <Link href="/yasal/kvkk-aydinlatma">KVKK Aydınlatma Metni</Link> ve{' '}
              <Link href="/yasal/veri-isleme-sozlesmesi">Veri İşleyen Sözleşmesi</Link>’nde yazılıdır.
            </p>
          ),
        },
        {
          id: 'iletisim',
          title: 'İletişim',
          content: (
            <p>
              İptal ve iade talepleriniz için: <a href={`mailto:${COMPANY.email}`}>{COMPANY.email}</a>
            </p>
          ),
        },
      ]}
    />
  );
}
