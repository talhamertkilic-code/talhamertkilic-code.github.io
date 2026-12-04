import Link from 'next/link';
import type { Metadata } from 'next';
import { CompanyField, CompanyName, LegalPage } from '@/components/legal/LegalPage';
import { COMPANY } from '@/lib/company';

export const metadata: Metadata = {
  title: 'Veri İşleyen Sözleşmesi',
  description:
    'Büro paketinde müvekkil verisi üzerinde büro veri sorumlusu, Mevzudar veri işleyendir. KVKK m.12/2 kapsamındaki sözleşme.',
  alternates: { canonical: '/yasal/veri-isleme-sozlesmesi' },
};

/**
 * The data-processing agreement a firm accepts before its first client record.
 *
 * Accepted in the panel by the firm's owner (`app.accept_dpa`); the acceptance
 * is written to `organizations.dpa_accepted_at` and to the audit log, and a
 * trigger on `recipients` refuses every insert until it is. The obligations
 * below are the ones the system already keeps - the data fields, the retention
 * table, the 24-hour breach notice in the security programme - so signing it
 * promises nothing the product does not do.
 */
export default function DpaPage() {
  return (
    <LegalPage
      path="/yasal/veri-isleme-sozlesmesi"
      description={String(metadata.description)}
      title="Veri İşleyen Sözleşmesi"
      summary={
        <p>
          Büro paketinde müvekkillerinizin kişisel verisini sizin adınıza işleriz. Bu sözleşme, 6698 sayılı
          KVKK m.12/2 uyarınca bu işlemenin çerçevesini, iki tarafın yükümlülüklerini ve alınan güvenlik
          tedbirlerini yazılı hâle getirir.
        </p>
      }
      version="1.0"
      sections={[
        {
          id: 'taraflar',
          title: 'Taraflar ve kuruluş',
          content: (
            <>
              <p>
                <strong>Veri sorumlusu:</strong> Mevzudar’da Büro paketini kullanan hukuk bürosu (“Büro”).
              </p>
              <p>
                <strong>Veri işleyen:</strong> <CompanyName />, <CompanyField field="addressTr" label="adres" />{' '}
                (“Mevzudar”).
              </p>
              <p>
                Sözleşme, Büro yöneticisinin panelde sözleşmeyi onaylamasıyla kurulur; ayrıca imza gerekmez. Onay
                zamanı değiştirilemez biçimde kayda geçer. Onaylanmadan müvekkil kaydı açılamaz — bu kural
                veritabanında zorunludur — ancak onaylamamak Mevzudar’ın geri kalanının kullanımını etkilemez.
              </p>
            </>
          ),
        },
        {
          id: 'konu',
          title: 'Konu, amaç ve süre',
          content: (
            <p>
              Mevzudar, Büro’nun müvekkillerine mevzuat bilgilendirmesi gönderebilmesi için müvekkil verisini
              yalnızca Büro adına, Büro’nun paneldeki talimatlarıyla ve bu amaçla işler. Sözleşme Büro paketi
              kullanıldığı sürece yürürlüktedir; sona ermesinden sonraki yükümlülükler aşağıda yazılıdır.
            </p>
          ),
        },
        {
          id: 'veriler',
          title: 'İşlenen veriler ve ilgili kişiler',
          content: (
            <>
              <p>
                <strong>İlgili kişiler:</strong> Büro’nun müvekkilleri ve müvekkil kurumların Büro’ya bildirilen
                çalışanları.
              </p>
              <ul>
                <li>İletişim: e-posta adresi</li>
                <li>
                  Hedefleme: segment (yatırımcı / girişimci), ilgi konuları, sektör, lisans veya statü ve bildirim
                  dili — yalnızca Mevzudar’ın sabit listelerinden seçilen etiketler; serbest metin alanı yoktur
                </li>
                <li>Onay kaydı: onayın kaynağı, tarihi ve Büro’nun yazdığı kanıt notu</li>
                <li>Gönderim kaydı: hangi iletinin ne zaman gönderildiği, gönderim durumu</li>
                <li>Ret kaydı: abonelikten çıkma ve gönderim dışı bırakma kayıtları</li>
              </ul>
              <p>
                Bunların dışında bir alan tutulmaz ve şemada da yoktur: müvekkilin adı, telefonu ya da adresi
                tutulmaz. Özel nitelikli kişisel veri işlenmez. Müvekkil verisi yapay zekâ modeline hiçbir
                aşamada gönderilmez; alıcı adresi yalnızca gönderim anında Mevzudar’ın sunucusunda iletiye
                eklenir.
              </p>
            </>
          ),
        },
        {
          id: 'buro-yukumlulukleri',
          title: 'Büro’nun yükümlülükleri',
          content: (
            <ul>
              <li>Her müvekkil için işlemenin hukuki sebebinin ve gönderim dayanağının bulunmasını sağlamak,</li>
              <li>müvekkillerini KVKK m.10 uyarınca aydınlatmak,</li>
              <li>
                6563 sayılı Kanun kapsamında gerekli onayları almak, kaydettiği onay kaynağının doğru olmasını
                sağlamak ve gerektiğinde İYS yükümlülüklerini yerine getirmek,
              </li>
              <li>girilen verinin doğru ve güncel olmasını sağlamak,</li>
              <li>ilgili kişi başvurularını yanıtlamak (Mevzudar bunun için araç sağlar).</li>
            </ul>
          ),
        },
        {
          id: 'mevzudar-yukumlulukleri',
          title: 'Mevzudar’ın yükümlülükleri',
          content: (
            <ul>
              <li>Veriyi yalnızca Büro’nun talimatıyla ve bu sözleşmedeki amaçla işlemek; kendi amacıyla kullanmamak,</li>
              <li>veriye erişen personelini yazılı gizlilik yükümlülüğü altına almak,</li>
              <li>aşağıdaki teknik ve idari tedbirleri almak ve sürdürmek,</li>
              <li>Büro’nun ilgili kişi başvurularını yanıtlamasına destek olmak,</li>
              <li>bir talimatın mevzuata aykırı olduğunu düşünürse Büro’yu bilgilendirmek.</li>
            </ul>
          ),
        },
        {
          id: 'guvenlik',
          title: 'Güvenlik tedbirleri',
          content: (
            <ul>
              <li>Kiracı ayrımı veritabanında satır düzeyinde uygulanır; bir büro başka bir büronun kaydını göremez.</li>
              <li>Uygulama veritabanına yetkisi kısıtlı bir rolle bağlanır; bu kısıtın açık olduğu her açılışta doğrulanır.</li>
              <li>Aktarımda TLS; durağan hâlde disk düzeyinde şifreleme.</li>
              <li>Posta kutusu erişim anahtarları ayrıca alan düzeyinde AES-256-GCM ile şifrelenir; anahtar veritabanından ayrı tutulur.</li>
              <li>Gmail’de ve Outlook / Microsoft 365’te yalnızca gönderme izni istenir; posta kutusu okunamaz.</li>
              <li>Kim, ne zaman, hangi kayda ne yaptı: değiştirilemez denetim kaydı, 3 yıl.</li>
              <li>Uygulama kayıtlarına e-posta adresi yazılmaz; gerekiyorsa takma ad kullanılır.</li>
              <li>Kuyruk mesajları kişisel veri taşımaz, yalnızca kimlik taşır.</li>
            </ul>
          ),
        },
        {
          id: 'alt-isleyenler',
          title: 'Alt veri işleyenler',
          content: (
            <p>
              Mevzudar, hizmet için <Link href="/yasal/alt-isleyenler">Alt Veri İşleyenler</Link> sayfasında
              listelenen sağlayıcılardan yararlanır ve onlara bu sözleşmedekinden az olmayan yükümlülükler
              yükler. Yeni bir alt işleyen eklenmeden en az 30 gün önce Büro’ya bildirilir; Büro haklı bir
              gerekçeyle itiraz ederse sözleşmeyi ek bedel olmadan sona erdirebilir.
            </p>
          ),
        },
        {
          id: 'yurt-disi',
          title: 'Yurt dışına aktarım',
          content: (
            <p>
              Müvekkil verisi, veritabanı sağlayıcısının Avrupa Birliği’ndeki (Frankfurt) sunucularında tutulur.
              Bu aktarım KVKK m.9 uyarınca Kurulca ilan edilen standart sözleşme akdedilerek ve Kurula bildirilerek
              yapılır. Veri yapay zekâ sağlayıcısına aktarılmaz. Gönderimde ileti Büro’nun kendi posta kutusundan
              çıkar: Gmail bağlandıysa Büro’nun Google hesabından, Outlook / Microsoft 365 bağlandıysa Büro’nun
              Microsoft hesabından.
            </p>
          ),
        },
        {
          id: 'ihlal',
          title: 'Veri ihlali bildirimi',
          content: (
            <p>
              Mevzudar, müvekkil verisini etkileyen bir ihlali öğrendiğinde Büro’ya gecikmeksizin ve en geç{' '}
              <strong>24 saat</strong> içinde bildirir; bildirimde ihlalin niteliğini, etkilenen kayıtları, alınan
              ve alınacak tedbirleri belirtir. Kurul’a (72 saat) ve ilgili kişilere bildirim yükümlülüğü veri
              sorumlusu olarak Büro’dadır; Mevzudar bunun için gereken bütün teknik bilgiyi sağlar.
            </p>
          ),
        },
        {
          id: 'denetim',
          title: 'Bilgi ve denetim',
          content: (
            <p>
              Büro, makul bir süre önceden bildirmek kaydıyla, bu sözleşmeye uyumu gösteren bilgi ve belgeleri
              isteyebilir. Mevzudar; risk analizi, zafiyet taraması ve sızma testi raporlarının özetlerini
              gizlilik yükümlülüğü altında paylaşır.
            </p>
          ),
        },
        {
          id: 'sona-erme',
          title: 'Sözleşme sona erdiğinde',
          content: (
            <>
              <p>Büro paketi sona erdiğinde (Solo’ya geçiş ya da aboneliğin bitmesi):</p>
              <ul>
                <li>gönderim durur, müvekkil listesi dondurulur ve kimse tarafından kullanılamaz;</li>
                <li>
                  müvekkil kişisel verisi <strong>180 gün</strong> sonra silinir — bu sürede Büro paketine dönülürse
                  liste olduğu gibi geri gelir;
                </li>
                <li>
                  onay ve gönderim kayıtları, 6563 sayılı Kanun kapsamındaki ispat yükü nedeniyle{' '}
                  <strong>3 yıl</strong> saklanır; kişiye ait iletişim verisi bu kayıtlardan ayrılır;
                </li>
                <li>
                  Büro, sona ermeden önce müvekkil listesinin bir kopyasını isteyebilir; tek bir kişinin verisi KVKK
                  başvurusu için panelden dışa aktarılabilir.
                </li>
              </ul>
            </>
          ),
        },
        {
          id: 'iletisim',
          title: 'İletişim',
          content: (
            <p>
              Bu sözleşmeye ilişkin bildirimler için: <a href={`mailto:${COMPANY.email}`}>{COMPANY.email}</a> · KEP:{' '}
              <CompanyField field="kepAddress" label="KEP adresi" />.
            </p>
          ),
        },
      ]}
    />
  );
}
