import Link from 'next/link';
import type { Metadata } from 'next';
import { CompanyName, LegalPage } from '@/components/legal/LegalPage';

export const metadata: Metadata = {
  title: 'Müvekkil Aydınlatma Metni Şablonu',
  description:
    'Mevzudar ile müvekkillerine mevzuat bilgilendirmesi gönderen büroların kullanabileceği KVKK aydınlatma metni şablonu.',
  alternates: { canonical: '/yasal/muvekkil-aydinlatma-sablonu' },
};

/**
 * A template the firm fills in and gives its clients.
 *
 * For client data the firm is the controller, so the disclosure is the firm's
 * to make - but a firm that has never written one should not have to start
 * from a blank page, and the facts about our side (what we hold, where, for
 * how long) are ours to state correctly. Brackets mark what only the firm
 * knows.
 */

function Blank({ children }: { children: string }) {
  return (
    <mark className="rounded bg-seal-500/10 px-1.5 py-0.5 font-mono text-[0.82em] text-seal-600">[{children}]</mark>
  );
}

export default function ClientNoticeTemplatePage() {
  return (
    <LegalPage
      path="/yasal/muvekkil-aydinlatma-sablonu"
      description={String(metadata.description)}
      eyebrow="Yasal"
      title="Müvekkil Aydınlatma Metni Şablonu"
      summary={
        <p>
          Müvekkilleriniz için hazırlayacağınız aydınlatma metninin taslağı. Köşeli parantez içindekileri
          büronuzun bilgileriyle doldurun; metin sizin adınıza değil, büronuz adına konuşur. Son hâlini vermeden
          önce kendi değerlendirmenizi yapın.
        </p>
      }
      version="1.2"
      sections={[
        {
          id: 'kullanim',
          title: 'Bu şablon nasıl kullanılır',
          content: (
            <ul>
              <li>
                Müvekkil verisi üzerinde veri sorumlusu büronuzdur; aydınlatma yükümlülüğü de büronuza aittir
                (KVKK m.10). <CompanyName /> veri işleyen olarak yalnızca sizin talimatınızla işler.
              </li>
              <li>
                Metni müvekkilinizle yaptığınız hizmet sözleşmesine ek olarak, bülten kayıt formunuzda ya da ilk
                bilgilendirme iletinizde verebilirsiniz.
              </li>
              <li>Aşağıdaki süre ve veri alanları Mevzudar’ın gerçek davranışıdır; değiştirmeyin, eksiltmeyin.</li>
              <li>
                Bilgilendirmeleri yalnızca kendi müvekkillerinize gönderin. Avukatlık Kanunu m.55’teki reklam yasağı
                ve Türkiye Barolar Birliği meslek kuralları gereği, iş elde etmeye yönelik ya da müvekkiliniz olmayan
                kişilere yapılan gönderimler reklam sayılabilir; bu değerlendirme büronuza aittir.
              </li>
            </ul>
          ),
        },
        {
          id: 'metin',
          title: 'Şablon metin',
          content: (
            <div className="rounded-card border border-black/10 bg-white p-6">
              <p>
                <strong>Mevzuat Bilgilendirmesi Kapsamında Kişisel Verilerin İşlenmesine İlişkin Aydınlatma Metni</strong>
              </p>
              <p>
                <Blank>Büro unvanı</Blank> (“Büro”), <Blank>adres</Blank> adresinde mukim, veri sorumlusu sıfatıyla,
                size mevzuat değişikliklerine ilişkin bilgilendirme gönderebilmek için aşağıdaki kişisel verilerinizi
                işlemektedir.
              </p>
              <p>
                <strong>İşlenen veriler:</strong> yalnızca e-posta adresiniz; hangi mevzuat değişikliklerinin
                sizi ilgilendirdiğini belirlemek için segmentiniz (ör. yatırımcı, girişimci), ilgi konularınız,
                şirketinizin faaliyet sektörü ve sahip olduğu lisans veya statü (ör. ödeme kuruluşu) ile
                bilgilendirmeleri hangi dilde almak istediğiniz;
                bilgilendirme almayı kabul ettiğinize ilişkin onay kaydı; size gönderilen iletilerin gönderim
                kayıtları. Adınız, telefonunuz ya da adresiniz bu amaçla tutulmaz.
              </p>
              <p>
                <strong>Amaç ve hukuki sebep:</strong> Sizi faaliyetinizi etkileyebilecek mevzuat değişiklikleri
                hakkında bilgilendirmek; <Blank>müvekkil ilişkisi için: KVKK m.5/2-c ve m.5/2-f / bülten aboneleri
                için: açık rızanız</Blank>. Ticari elektronik ileti niteliğindeki gönderimler 6563 sayılı Kanun
                kapsamında onayınıza ya da kanundaki istisnalara dayanır. Hakkınızda münhasıran otomatik işlemeye
                dayanan bir karar verilmez; size gönderilecek her metni ve alıcı listesini Büro’nun bir avukatı
                onaylar.
              </p>
              <p>
                <strong>Aktarım:</strong> Büro, bilgilendirmeleri Mevzudar mevzuat takip hizmeti aracılığıyla hazırlar
                ve kendi e-posta hesabından, <Blank>Büronun e-posta hizmet sağlayıcısı ve bulunduğu ülke</Blank> üzerinden
                gönderir. Mevzudar, verilerinizi Büro adına veri işleyen sıfatıyla, Avrupa Birliği’nde (Frankfurt)
                bulunan sunucularda tutar; bu yurt dışı aktarımlar KVKK m.9/4 uyarınca standart sözleşmeye dayanır.
                Verileriniz yapay zekâ sistemlerine aktarılmaz ve reklam amacıyla kullanılmaz. Kanunen yetkili kamu
                kurumlarına, yalnızca hukuki bir yükümlülük gereği aktarılabilir.
              </p>
              <p>
                <strong>Saklama:</strong> Kaydınız bilgilendirme almaya devam ettiğiniz sürece tutulur. Abonelikten
                çıktığınızda e-posta adresiniz ve profiliniz derhâl silinir; aynı adrese yeniden yazılmaması için
                adresinizden türetilmiş, geri döndürülemez bir özet saklanır. Büro bu hizmeti bırakırsa verileriniz
                180 gün içinde silinir. Size ne zaman ne gönderildiğine ilişkin kayıtlar, 6563 sayılı Kanun
                kapsamındaki ispat yükü nedeniyle 3 yıl saklanır ve adresinizi içermez.
              </p>
              <p>
                <strong>Abonelikten çıkma:</strong> Her iletinin altındaki bağlantıyla, tek tıkla ve gerekçe
                göstermeden bilgilendirme almayı durdurabilirsiniz; talebiniz derhâl işlenir.
              </p>
              <p>
                <strong>Haklarınız:</strong> KVKK m.11 kapsamındaki haklarınızı kullanmak için{' '}
                <Blank>Büro e-posta / KEP adresi</Blank> adresine başvurabilirsiniz. Başvurunuz en geç 30 gün içinde
                ücretsiz sonuçlandırılır. Başvurunuzun sonucundan memnun kalmazsanız Kişisel Verileri Koruma Kurulu’na
                şikâyet hakkınız saklıdır (KVKK m.14).
              </p>
            </div>
          ),
        },
        {
          id: 'acik-riza',
          title: 'Açık rıza metni: yalnızca gerektiğinde, ayrı olarak',
          content: (
            <>
              <ul>
                <li>
                  <strong>Müvekkilleriniz için açık rıza istemeyin.</strong> Mevcut müvekkil ilişkisinde işleme
                  KVKK m.5/2-c ve m.5/2-f’ye dayanır. Kanunda başka bir sebep varken açık rıza istemek, Kişisel
                  Verileri Koruma Kurulu’na göre ilgili kişiyi yanıltır ve hukuka aykırıdır.
                </li>
                <li>
                  Açık rıza yalnızca müvekkiliniz olmayan, bültene kendisi kaydolan kişiler için gerekir. Kurul’un
                  18.02.2026 tarihli ve 2026/347 sayılı ilke kararı gereği bu metin aydınlatma metninden{' '}
                  <strong>ayrı başlık altında ve ayrı bir beyanla</strong> alınır; aynı sayfadaysa alt alta durur.
                </li>
                <li>
                  Aydınlatma metni için kişiden yalnızca “okudum, bilgilendirildim” beyanı alınır; “okudum, kabul
                  ediyorum” dedirtilmez. Açık rıza kutusu önceden işaretli olmaz ve bültene kayıt bu kutuya bağlanmaz.
                </li>
              </ul>
              <div className="mt-4 rounded-card border border-black/10 bg-white p-6">
                <p>
                  <strong>Mevzuat Bülteni Açık Rıza Metni</strong>
                </p>
                <p>
                  <Blank>Büro unvanı</Blank> tarafından tarafıma mevzuat değişikliklerine ilişkin bilgilendirme
                  gönderilebilmesi için e-posta adresimin, seçtiğim ilgi konularımın ve dil tercihimin, Mevzuat
                  Bilgilendirmesi Kapsamında Kişisel Verilerin İşlenmesine İlişkin Aydınlatma Metni’nde anlatıldığı
                  şekilde işlenmesine açık rıza veriyorum.
                </p>
                <p>
                  Rızamı her iletinin altındaki bağlantıyla ya da <Blank>Büro e-posta adresi</Blank> adresine
                  yazarak dilediğim an geri alabileceğimi biliyorum.
                </p>
                <p className="text-[0.92em] text-text-on-paper-muted">
                  Formda iki ayrı kutu: “Aydınlatma metnini okudum, bilgilendirildim.” ve “Açık rıza metnini okudum,
                  e-posta adresimin bülten gönderimi için işlenmesine açık rıza veriyorum.” — ikisi de boş başlar.
                </p>
              </div>
            </>
          ),
        },
        {
          id: 'onay',
          title: 'Onay kaydı hakkında',
          content: (
            <p>
              Mevzudar’a bir müvekkil eklerken onayın kaynağını (mevcut müvekkil ilişkisi, yazılı onay, İYS kaydı
              ya da web formu) ve isterseniz onayın nerede durduğunu belirten kısa bir not kaydedersiniz (ör.
              “hizmet sözleşmesi ek-2”); bu nota müvekkil hakkında başka bilgi yazmayın. Bu kayıt,
              6563 sayılı Kanun’un gönderene yüklediği ispat yükü için tutulur. Aydınlatma metni bu onayın yerine
              geçmez; ikisi ayrı yükümlülüklerdir. Ayrıntı:{' '}
              <Link href="/yasal/veri-isleme-sozlesmesi">Veri İşleyen Sözleşmesi</Link>.
            </p>
          ),
        },
      ]}
    />
  );
}
