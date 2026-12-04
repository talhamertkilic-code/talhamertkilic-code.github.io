import Link from 'next/link';
import type { Metadata } from 'next';
import { CompanyName, LegalPage } from '@/components/legal/LegalPage';
import { CookiePreferencesButton } from '@/components/consent/CookiePreferencesButton';
import { CATEGORIES, CONSENT_MAX_AGE_DAYS } from '@/lib/consent';

export const metadata: Metadata = {
  title: 'Çerez Politikası',
  description:
    'Mevzudar’ın kullandığı çerezler, amaçları, saklama süreleri ve tercihinizi nasıl değiştireceğiniz.',
  alternates: { canonical: '/yasal/cerez-politikasi' },
};

/**
 * The cookie policy, drawn from the same registry the consent dialog reads
 * (`CATEGORIES` in lib/consent.ts). A cookie added there appears here and in
 * the dialog at once; there is no second list to forget.
 */
export default function CookiePolicyPage() {
  return (
    <LegalPage
      path="/yasal/cerez-politikasi"
      description={String(metadata.description)}
      title="Çerez Politikası"
      summary={
        <p>
          Hangi çerezleri, neden ve ne kadar süreyle kullandığımız. KVKK Kurumu’nun Çerez Uygulamaları Hakkında
          Rehberi’ne göre hazırlanmıştır.
        </p>
      }
      version="1.0"
      aside={
        <CookiePreferencesButton className="w-full rounded-full bg-ink-900 px-4 py-2.5 text-[13px] font-semibold text-text-on-ink transition-transform hover:-translate-y-0.5">
          Çerez tercihlerimi değiştir
        </CookiePreferencesButton>
      }
      sections={[
        {
          id: 'cerez-nedir',
          title: 'Çerez nedir',
          content: (
            <p>
              Çerez, bir sitenin tarayıcınıza kaydettiği küçük bir metin dosyasıdır. Aynı amaçla kullanılan yerel
              depolama gibi teknolojiler de bu politikada çerez olarak anılır. Bu politika, <CompanyName />{' '}
              tarafından işletilen mevzudar.com ve paneli için geçerlidir.
            </p>
          ),
        },
        {
          id: 'kullandiklarimiz',
          title: 'Kullandığımız çerezler',
          content: (
            <>
              {CATEGORIES.map((category) => (
                <div key={category.key}>
                  <h3>{category.titleTr}</h3>
                  <p>{category.descriptionTr}</p>
                  <p>
                    <em>Hukuki sebep:</em> {category.basisTr}.
                  </p>
                  {category.cookies.length > 0 ? (
                    <div className="legal-table mt-3">
                      <table>
                        <thead>
                          <tr>
                            <th>Ad</th>
                            <th>Sağlayıcı</th>
                            <th>Amaç</th>
                            <th>Süre</th>
                          </tr>
                        </thead>
                        <tbody>
                          {category.cookies.map((cookie) => (
                            <tr key={cookie.name}>
                              <td className="font-mono text-[12.5px]">{cookie.name}</td>
                              <td>{cookie.providerTr}</td>
                              <td>{cookie.purposeTr}</td>
                              <td>{cookie.durationTr}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <p>
                      <strong>Şu anda bu kategoride hiçbir çerez kullanılmıyor.</strong>
                    </p>
                  )}
                </div>
              ))}
            </>
          ),
        },
        {
          id: 'ucuncu-taraflar',
          title: 'Üçüncü taraf siteler',
          content: (
            <p>
              Mevzudar’a girmek için başka bir sağlayıcının sayfasına geçmezsiniz: giriş adı ve şifre
              kendi sistemimizdedir, posta kutunuzu bağlarken de sunucu bilgilerini panelde girersiniz.
              Yazı tiplerimizi kendi sunucumuzdan veririz; bu yüzden sayfalarımız bir yazı tipi
              hizmetine istek göndermez. Dolayısıyla bu sitede üçüncü taraf çerezi oluşmaz.
            </p>
          ),
        },
        {
          id: 'tercih',
          title: 'Tercihinizi nasıl yönetirsiniz',
          content: (
            <>
              <p>
                Siteye ilk girişinizde zorunlu olmayan çerezler için izninizi sorarız; “Reddet” ve “Kabul et” eşit
                ağırlıktadır ve hiçbir kutu önceden işaretli değildir. Kararınızı istediğiniz an sayfanın altındaki{' '}
                <strong>Çerez tercihleri</strong> bağlantısından ya da bu sayfadaki düğmeden değiştirebilirsiniz.
              </p>
              <p>
                Tercihiniz {CONSENT_MAX_AGE_DAYS} gün saklanır; süre dolduğunda ya da çerez kullanımımız değiştiğinde
                size yeniden sorarız. İzni geri aldığınızda, o kategorideki birinci taraf çerezlerimiz silinir.
              </p>
              <p>
                Çerezleri tarayıcınızın ayarlarından da silebilir ya da engelleyebilirsiniz; zorunlu çerezleri
                engellerseniz giriş yapamayabilirsiniz.
              </p>
            </>
          ),
        },
        {
          id: 'haklariniz',
          title: 'Haklarınız',
          content: (
            <p>
              Çerezler aracılığıyla işlenen kişisel verileriniz için KVKK m.11’deki haklarınız ve başvuru yolları{' '}
              <Link href="/yasal/kvkk-aydinlatma">KVKK Aydınlatma Metni</Link>’nde anlatılmıştır.
            </p>
          ),
        },
      ]}
    />
  );
}
