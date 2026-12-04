import Link from 'next/link';
import type { Metadata } from 'next';
import { CompanyField, CompanyName, LegalPage } from '@/components/legal/LegalPage';
import { COMPANY } from '@/lib/company';
import { CONTACT } from '@/lib/product';

export const metadata: Metadata = {
  title: 'İletişim ve künye',
  description: 'Mevzudar’a ulaşma yolları, şirket bilgileri, KVKK başvurusu ve kurumlar için iletişim.',
  alternates: { canonical: '/iletisim' },
};

/**
 * Who we are and how to reach us, for three different readers: a firm with a
 * question, a person exercising a KVKK right, and an institution whose IT
 * unit found our crawler in a log.
 */
export default function ContactPage() {
  return (
    <LegalPage
      eyebrow="Kurumsal"
      title="İletişim ve künye"
      summary={<p>Sorunuz, talebiniz ya da şikâyetiniz için bize buradan ulaşabilirsiniz.</p>}
      version="1.0"
      sections={[
        {
          id: 'bize-yazin',
          title: 'Bize yazın',
          content: (
            <>
              <ul>
                <li>
                  Genel ve destek: <a href={`mailto:${CONTACT.email}`}>{CONTACT.email}</a>
                </li>
                <li>
                  Partner paketi görüşmesi:{' '}
                  <a href={`mailto:${CONTACT.email}?subject=${encodeURIComponent('Partner paketi görüşme talebi')}`}>
                    {CONTACT.email}
                  </a>
                </li>
                <li>
                  Instagram:{' '}
                  <a href={CONTACT.instagram} target="_blank" rel="noreferrer">
                    @infomevzudar
                  </a>
                </li>
                <li>
                  Telefon: <CompanyField field="phone" label="telefon" />
                </li>
              </ul>
              <p>İş günlerinde okuyup cevaplıyoruz. Lütfen iletinize müvekkil verisi eklemeyin.</p>
            </>
          ),
        },
        {
          id: 'kunye',
          title: 'Şirket bilgileri',
          content: (
            <div className="legal-table">
              <table>
                <tbody>
                  <tr>
                    <td>Unvan</td>
                    <td>
                      <CompanyName />
                    </td>
                  </tr>
                  <tr>
                    <td>Adres</td>
                    <td>
                      <CompanyField field="addressTr" label="adres" />
                    </td>
                  </tr>
                  <tr>
                    <td>MERSİS numarası</td>
                    <td>
                      <CompanyField field="mersisNo" label="MERSİS no" />
                    </td>
                  </tr>
                  <tr>
                    <td>Vergi dairesi / numarası</td>
                    <td>
                      <CompanyField field="taxOfficeTr" label="vergi dairesi" /> /{' '}
                      <CompanyField field="taxNo" label="vergi numarası" />
                    </td>
                  </tr>
                  <tr>
                    <td>KEP adresi</td>
                    <td>
                      <CompanyField field="kepAddress" label="KEP adresi" />
                    </td>
                  </tr>
                  <tr>
                    <td>E-posta</td>
                    <td>{COMPANY.email}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          ),
        },
        {
          id: 'kvkk',
          title: 'Kişisel veri başvuruları',
          content: (
            <p>
              KVKK kapsamındaki haklarınız için başvuru yolları ve bir başvuruda bulunması gerekenler{' '}
              <Link href="/yasal/kvkk-basvuru">KVKK Başvuru Rehberi</Link>’ndedir.
            </p>
          ),
        },
        {
          id: 'kurumlar',
          title: 'Kurumlar için',
          content: (
            <p>
              Sitenizin kayıtlarında tarayıcımızı gördüyseniz: her istek <span className="font-mono text-[0.9em]">From</span>{' '}
              ve <span className="font-mono text-[0.9em]">X-Crawler-Info</span> başlıklarında kimliğimizi taşır. Ne
              okuduğumuz, ne sıklıkla okuduğumuz ve durmamızı nasıl isteyeceğiniz <a href="/bot">tarayıcı
              sayfamızda</a> yazılıdır. Durmamızı istediğiniz aynı iş günü içinde dururuz.
            </p>
          ),
        },
        {
          id: 'guvenlik',
          title: 'Güvenlik açığı bildirimi',
          content: (
            <p>
              Bir güvenlik açığı bulduysanız lütfen herkese açık bir yerde paylaşmadan önce bize bildirin. Yol ve
              kapsam <Link href="/guvenlik#bildirim">Güvenlik</Link> sayfasında.
            </p>
          ),
        },
      ]}
    />
  );
}
