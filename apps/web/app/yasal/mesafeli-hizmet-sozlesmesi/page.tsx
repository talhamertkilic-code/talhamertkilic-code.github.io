import Link from 'next/link';
import type { Metadata } from 'next';
import { CompanyField, CompanyName, LegalPage } from '@/components/legal/LegalPage';
import { COMPANY } from '@/lib/company';
import { PLANS, TRIAL, formatTry } from '@/lib/product';

export const metadata: Metadata = {
  title: 'Mesafeli Hizmet Sözleşmesi ve Ön Bilgilendirme',
  description: 'Mevzudar ücretli aboneliğinin kurulması, bedeli, ifası ve ödeme koşulları.',
  alternates: { canonical: '/yasal/mesafeli-hizmet-sozlesmesi' },
};

/**
 * The distance-contract text a payment provider's merchant review asks for,
 * and a firm paying by card expects to find. The prices are read from
 * lib/product.ts, so the contract and the pricing table cannot disagree.
 */
export default function DistanceContractPage() {
  const priced = PLANS.filter((p) => p.monthlyMinor !== null);

  return (
    <LegalPage
      path="/yasal/mesafeli-hizmet-sozlesmesi"
      description={String(metadata.description)}
      title="Mesafeli Hizmet Sözleşmesi ve Ön Bilgilendirme"
      summary={
        <p>
          Ücretli bir Mevzudar aboneliği başlattığınızda aramızda kurulan sözleşme. Ödeme adımından önce bu metin
          size gösterilir ve onayınızla kurulur.
        </p>
      }
      version="1.1"
      sections={[
        {
          id: 'hizmet-veren',
          title: 'Hizmet veren',
          content: (
            <ul>
              <li>
                Unvan: <CompanyName />
              </li>
              <li>
                Adres: <CompanyField field="addressTr" label="adres" />
              </li>
              <li>
                MERSİS: <CompanyField field="mersisNo" label="MERSİS no" />
              </li>
              <li>
                E-posta: <a href={`mailto:${COMPANY.email}`}>{COMPANY.email}</a> · Telefon:{' '}
                <CompanyField field="phone" label="telefon" />
              </li>
            </ul>
          ),
        },
        {
          id: 'hizmet-alan',
          title: 'Hizmet alan',
          content: (
            <p>
              Ödeme adımında aboneliği başlatan büro ya da avukat (“Hizmet Alan”). Hizmet mesleki kullanım için
              sunulur. Hizmet Alan’ın fatura bilgileri ödeme kuruluşunun sayfasında girilir; Mevzudar bu bilgileri
              tutmaz.
            </p>
          ),
        },
        {
          id: 'konu',
          title: 'Sözleşmenin konusu',
          content: (
            <p>
              Hizmet Alan’ın seçtiği paket kapsamında Mevzudar mevzuat takip, özetleme ve (Büro paketinde) müvekkil
              bilgilendirme hizmetinin, sitede ilan edilen özellik ve sınırlarla, seçilen dönem boyunca elektronik
              ortamda sunulması. Hizmetin ayrıntılı kapsamı{' '}
              <Link href="/yasal/kullanim-kosullari">Kullanım Koşulları</Link>’ndadır.
            </p>
          ),
        },
        {
          id: 'bedel',
          title: 'Bedel ve ödeme',
          content: (
            <>
              <div className="legal-table">
                <table>
                  <thead>
                    <tr>
                      <th>Paket</th>
                      <th>Aylık</th>
                      <th>Yıllık (tek seferde)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {priced.map((plan) => (
                      <tr key={plan.key}>
                        <td>{plan.nameTr}</td>
                        <td>{formatTry(plan.monthlyMinor ?? 0)} ₺</td>
                        <td>{formatTry(plan.yearlyTotalMinor ?? 0)} ₺</td>
                      </tr>
                    ))}
                    <tr>
                      <td>Partner</td>
                      <td colSpan={2}>Yazılı teklifle belirlenir</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <ul>
                <li>Yukarıdaki bedellere KDV dahildir; KDV tutarı fatura üzerinde ayrıca gösterilir.</li>
                <li>Bedel dönem başında peşin, kredi ya da banka kartıyla, lisanslı bir ödeme kuruluşu aracılığıyla alınır. Kart ve fatura bilgileri Mevzudar’a ulaşmaz ve Mevzudar tarafından saklanmaz.</li>
                <li>Abonelik, Hizmet Alan iptal edene kadar aynı dönem uzunluğuyla yenilenir; yenileme bedeli dönem başında alınır. Yenilemeden en az 7 gün önce panelde ve, bildirim adresi kaydedildiyse, e-postayla hatırlatılır.</li>
                <li>Yenileme bedeli tahsil edilemezse hizmet 14 gün daha açık kalır; bu sürede ödeme yapılmazsa hesap askıya alınır, veriler silinmez.</li>
                <li>
                  {TRIAL.days} günlük ücretsiz deneme bu sözleşmenin konusu değildir; deneme için ödeme bilgisi
                  istenmez ve deneme sonunda kendiliğinden ücret alınmaz.
                </li>
              </ul>
            </>
          ),
        },
        {
          id: 'ifa',
          title: 'İfa',
          content: (
            <p>
              Hizmet, ödemenin onaylanmasıyla birlikte hesabınızda derhâl kullanıma açılır. Fatura, ödeme
              tarihinden itibaren yasal süre içinde ödeme kuruluşu üzerinden elektronik olarak düzenlenir ve ödeme
              sırasında ödeme kuruluşuna verdiğiniz e-posta adresine gönderilir. Mevzudar bu adresi tutmaz.
            </p>
          ),
        },
        {
          id: 'cayma',
          title: 'Cayma hakkı',
          content: (
            <p>
              Hizmet mesleki amaçla edinildiğinden bu sözleşme bir tüketici işlemi değildir. Hizmet Alan’ın
              tüketici sayılması hâlinde dahi, Mesafeli Sözleşmeler Yönetmeliği m.15/1-ğ uyarınca elektronik
              ortamda anında ifa edilen hizmetlerde, ifaya onayla başlanmasından sonra cayma hakkı kullanılamaz.
              Aboneliğin istenildiği zaman sonlandırılması{' '}
              <Link href="/yasal/iptal-iade">İptal ve İade Koşulları</Link>’na tabidir.
            </p>
          ),
        },
        {
          id: 'uyusmazlik',
          title: 'Uyuşmazlıklar',
          content: (
            <p>
              Bu sözleşmeye Türk hukuku uygulanır. Taraflar arasında bir yetki sözleşmesi yapılmamıştır; yetkili
              mahkeme ve icra daireleri Hukuk Muhakemeleri Kanunu’nun genel hükümlerine göre belirlenir. Hizmet
              Alan’ın tüketici sayıldığı hâllerde tüketici hakem heyetleri ve tüketici mahkemelerine başvuru hakkı
              saklıdır.
            </p>
          ),
        },
        {
          id: 'yururluk',
          title: 'Yürürlük',
          content: (
            <p>
              Sözleşme, Hizmet Alan’ın ödeme adımında bu metni onaylaması ve ödemenin gerçekleşmesiyle kurulur.
              Onaylanan sürüm ve tarih hesabınızda saklanır. Bu sözleşmede hüküm bulunmayan hâllerde{' '}
              <Link href="/yasal/kullanim-kosullari">Kullanım Koşulları</Link> uygulanır.
            </p>
          ),
        },
      ]}
    />
  );
}
