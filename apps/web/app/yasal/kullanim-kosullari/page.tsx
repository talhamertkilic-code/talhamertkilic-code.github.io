import Link from 'next/link';
import type { Metadata } from 'next';
import { CompanyField, CompanyName, LegalPage } from '@/components/legal/LegalPage';
import { COMPANY } from '@/lib/company';
import { PLANS, TRIAL, formatTry } from '@/lib/product';

export const metadata: Metadata = {
  title: 'Kullanım Koşulları',
  description:
    'Mevzudar hizmetinin kapsamı, paketler ve ücretsiz deneme, kullanıcının ve Mevzudar’ın yükümlülükleri, sorumluluğun sınırları.',
  alternates: { canonical: '/yasal/kullanim-kosullari' },
};

/**
 * The terms. They promise what the product enforces - nothing sends without
 * approval, the approval covers the list, no client data reaches the model -
 * and they say plainly what it does not do: give legal advice, or replace the
 * official text.
 */
export default function TermsPage() {
  const solo = PLANS.find((p) => p.key === 'solo');
  const buro = PLANS.find((p) => p.key === 'buro');

  return (
    <LegalPage
      path="/yasal/kullanim-kosullari"
      description={String(metadata.description)}
      title="Kullanım Koşulları"
      summary={
        <p>
          Mevzudar’ı kullanan büro ile Mevzudar arasındaki sözleşmenin esasları. Google ile giriş yaparak hesap
          açtığınızda bu koşulları kabul etmiş olursunuz.
        </p>
      }
      version="1.0"
      sections={[
        {
          id: 'taraflar',
          title: 'Taraflar ve kapsam',
          content: (
            <>
              <p>
                Bu koşullar, <CompanyName /> (“Mevzudar”) ile Mevzudar’da hesap açan hukuk bürosu, avukatlık
                ortaklığı ya da serbest çalışan avukat (“Büro”) ve Büro’nun panele erişim verdiği kişiler
                (“Kullanıcı”) arasındaki ilişkiyi düzenler. Mevzudar’ın adresi:{' '}
                <CompanyField field="addressTr" label="adres" />; MERSİS:{' '}
                <CompanyField field="mersisNo" label="MERSİS no" />.
              </p>
              <p>
                Hizmet mesleki ve ticari kullanım için sunulur. Büro hizmeti mesleki faaliyeti kapsamında edinir;
                bu sözleşme bir tüketici işlemi değildir.
              </p>
            </>
          ),
        },
        {
          id: 'hizmet',
          title: 'Hizmetin kapsamı',
          content: (
            <>
              <p>Mevzudar;</p>
              <ul>
                <li>
                  Resmî Gazete ve sitede ilan edilen kamu kurumlarının yayınlarını, her kurumun yayın saatlerinde
                  okur (güncel liste panelde <em>Kaynaklar</em> sayfasındadır),
                </li>
                <li>yayınları sınıflandırır ve yapay zekâ yardımıyla seçilen biçimde özetler,</li>
                <li>özetin dayandığı pasajları kaynak metinle birlikte gösterir,</li>
                <li>
                  Büro paketinde, Büro’nun onayından sonra, özeti Büro’nun kendi e-posta hesabından Büro’nun
                  seçtiği müvekkillerine gönderir.
                </li>
              </ul>
              <p>
                <strong>Mevzudar hukuki danışmanlık vermez</strong> ve resmî bir yayın kaynağı değildir. Bir
                düzenlemenin geçerli metni, yayımlandığı Resmî Gazete’deki ya da kurumun kendi yayınındaki
                metindir; her özet bu kaynağa bağlantı verir.
              </p>
            </>
          ),
        },
        {
          id: 'hesap',
          title: 'Hesap ve erişim',
          content: (
            <ul>
              <li>
                Giriş Google hesabıyla yapılır; Mevzudar ayrı bir şifre tutmaz. Hesabın güvenliği, bağlı Google
                hesabının güvenliğine dayanır ve Kullanıcı bu hesabı korumakla yükümlüdür.
              </li>
              <li>Her hesap bir kişiye aittir; hesaplar paylaşılmaz. Ek kişiler panelden davet edilir.</li>
              <li>
                Büro yöneticisi, davet ettiği Kullanıcıların rollerinden ve panelde yaptıklarından Büro adına
                sorumludur. Asistan rolündeki Kullanıcı taslak hazırlar ancak onaylayamaz.
              </li>
              <li>
                Yetkisiz bir erişimden şüphelenirseniz derhâl <a href={`mailto:${COMPANY.email}`}>{COMPANY.email}</a>{' '}
                adresine bildirin.
              </li>
            </ul>
          ),
        },
        {
          id: 'paketler',
          title: 'Paketler, ücretsiz deneme ve ücretler',
          content: (
            <>
              <p>
                Paketler (Solo, Büro, Partner), kapsamları ve sınırları satın alma anında sitede ve panelde ilan
                edildiği gibidir. Solo, müvekkile gönderim dışında ürünün tamamını; Büro, buna ek olarak müvekkil
                listesini ve müvekkile gönderimi kapsar. Partner’ın kapsamı ve bedeli yazılı teklifle belirlenir.
              </p>
              <ul>
                <li>
                  Solo ve Büro {TRIAL.days} gün ücretsiz denenebilir. Deneme için ödeme bilgisi istenmez; süre
                  dolduğunda hesap kendiliğinden durur ve ücret alınmaz. Deneme her posta kutusu için bir kez
                  verilir; hesabın silinmesi bu hakkı yenilemez.
                </li>
                <li>
                  Ücretler Türk lirası ve KDV dahil ilan edilir (ör. Solo aylık{' '}
                  {solo?.monthlyMinor ? `${formatTry(solo.monthlyMinor)} ₺` : '—'}, Büro aylık{' '}
                  {buro?.monthlyMinor ? `${formatTry(buro.monthlyMinor)} ₺` : '—'}). Yıllık ödemede on aylık bedel
                  alınır.
                </li>
                <li>
                  Ücretler dönem başında peşin tahsil edilir. Ödeme ve faturalandırma lisanslı bir ödeme
                  kuruluşu aracılığıyla yapılır; kart ve fatura bilgileri Mevzudar’a ulaşmaz ve Mevzudar’da
                  tutulmaz.
                </li>
                <li>
                  Ücret değişiklikleri en az 30 gün önceden bildirilir ve ödenmiş döneme uygulanmaz. Ödeme
                  yapılmazsa bildirimden 7 gün sonra hizmet askıya alınabilir.
                </li>
              </ul>
              <p>
                Sözleşmenin kuruluşu ve ödeme koşulları ayrıca{' '}
                <Link href="/yasal/mesafeli-hizmet-sozlesmesi">Mesafeli Hizmet Sözleşmesi</Link>’nde, iptal ve
                iade <Link href="/yasal/iptal-iade">İptal ve İade Koşulları</Link>’nda düzenlenir.
              </p>
            </>
          ),
        },
        {
          id: 'yapay-zeka',
          title: 'Özetler ve yapay zekâ',
          content: (
            <>
              <p>
                Özetler yapay zekâ modeliyle üretilir ve hata içerebilir. Mevzudar, özetteki her alıntıyı kaynak
                metinle karşılaştırır ve doğrulanamayan alıntı içeren bir özeti göstermez; ancak bu kontrol
                özetin yorumunun doğru olduğunu garanti etmez.
              </p>
              <p>
                Kullanıcı, bir özete dayanmadan ya da onu müvekkile göndermeden önce kaynak metinle karşılaştırmakla
                yükümlüdür. Onaylanan metnin içeriği, onaylayan hukukçunun mesleki sorumluluğundadır.
              </p>
              <p>Modele yalnızca kamuya açık mevzuat metni gönderilir; kişisel veri gönderilmez.</p>
            </>
          ),
        },
        {
          id: 'muvekkil-iletisimi',
          title: 'Müvekkil iletişimi (Büro paketi)',
          content: (
            <ul>
              <li>
                Hiçbir ileti Büro’nun onayı olmadan gönderilmez. Onay hem metni hem alıcı listesini kapsar; liste
                onaydan sonra değişirse gönderim durur ve yeniden onay istenir.
              </li>
              <li>
                İletiler Büro’nun kendi e-posta hesabından gider. 6563 sayılı Kanun kapsamında gönderen ve
                müvekkil verileri bakımından KVKK kapsamında veri sorumlusu Büro’dur. Mevzudar veri işleyendir; bu
                ilişki <Link href="/yasal/veri-isleme-sozlesmesi">Veri İşleyen Sözleşmesi</Link>’yle kurulur ve bu
                sözleşme kabul edilmeden müvekkil kaydı açılamaz.
              </li>
              <li>
                Büro; her müvekkil için gönderim dayanağının (onay ya da istisna) bulunmasından, kaydettiği onay
                kaynağının doğruluğundan, gerektiğinde İYS yükümlülüklerinden ve müvekkillerini aydınlatmaktan
                sorumludur.
              </li>
              <li>
                Her iletide tek tıkla abonelikten çıkma bağlantısı bulunur; çıkan kişiye bir daha gönderim yapılmaz.
              </li>
            </ul>
          ),
        },
        {
          id: 'yasaklar',
          title: 'Kullanım kuralları',
          content: (
            <>
              <p>Kullanıcı hizmeti;</p>
              <ul>
                <li>hukuka aykırı amaçlarla ya da istenmeyen toplu ileti göndermek için,</li>
                <li>not ve açıklama alanlarına gereksiz kişisel veri ya da özel nitelikli veri girerek,</li>
                <li>
                  sistemin güvenliğini sınamak, tersine mühendislik yapmak, olağan dışı yük bindirmek ya da
                  içeriği otomatik yollarla toplamak için
                </li>
              </ul>
              <p>kullanamaz. Güvenlik açığı bulduysanız lütfen <Link href="/guvenlik">Güvenlik</Link> sayfasındaki yolla bildirin.</p>
            </>
          ),
        },
        {
          id: 'fikri-mulkiyet',
          title: 'Fikri mülkiyet',
          content: (
            <p>
              Yazılım, arayüz ve marka Mevzudar’a aittir. Kanun, yönetmelik, tebliğ ve mahkeme kararları gibi
              resmî metinler FSEK m.31 uyarınca serbestçe kullanılabilir. Büro, kendisi için üretilen özetleri ve
              üzerinde yaptığı düzenlemeleri mesleki faaliyetinde serbestçe kullanabilir; Mevzudar bu içeriği
              yalnızca hizmeti sunmak için işler.
            </p>
          ),
        },
        {
          id: 'sureklilik',
          title: 'Hizmetin sürekliliği',
          content: (
            <p>
              Mevzudar hizmeti özenle ve kesintisiz sunmak için çalışır, ancak kaynak kurumların sitelerindeki
              kesinti, erişim kısıtı veya gecikmeler Mevzudar’ın kontrolünde değildir; bir yayının belirli bir
              sürede yakalanacağı garanti edilmez. Planlı bakımlar mümkün olduğunca önceden duyurulur. Partner
              paketinde ayrı hizmet seviyesi taahhüdü yazılı olarak kararlaştırılabilir.
            </p>
          ),
        },
        {
          id: 'sorumluluk',
          title: 'Sorumluluğun sınırı',
          content: (
            <>
              <p>
                Mevzudar’ın bu sözleşmeden doğan toplam sorumluluğu, zarara yol açan olaydan önceki 12 ay içinde
                Büro’nun ödediği hizmet bedeliyle sınırlıdır. Mevzudar dolaylı zararlardan, kâr kaybından ve
                kurumların yayınlarındaki hata ya da gecikmelerden sorumlu değildir.
              </p>
              <p>
                Bu sınırlamalar kast ve ağır ihmal hâllerinde (TBK m.115) ve kişisel verilerin korunmasına ilişkin
                emredici hükümlerde uygulanmaz.
              </p>
            </>
          ),
        },
        {
          id: 'kisisel-veri',
          title: 'Kişisel veriler',
          content: (
            <p>
              Kullanıcıların kişisel verileri <Link href="/yasal/kvkk-aydinlatma">KVKK Aydınlatma Metni</Link>’ne,
              müvekkil verileri <Link href="/yasal/veri-isleme-sozlesmesi">Veri İşleyen Sözleşmesi</Link>’ne göre
              işlenir.
            </p>
          ),
        },
        {
          id: 'fesih',
          title: 'Askıya alma ve sona erme',
          content: (
            <ul>
              <li>Büro aboneliğini istediği zaman iptal edebilir; iptal dönem sonunda geçerli olur.</li>
              <li>
                Mevzudar; bu koşulların ağır ihlali, ödeme yapılmaması ya da sistemin veya üçüncü kişilerin
                güvenliğini tehdit eden bir durumda hizmeti askıya alabilir veya sözleşmeyi feshedebilir; mümkün
                olduğunda önceden bildirir.
              </li>
              <li>
                Sona ermeden sonra veriler, saklama politikasındaki sürelerle silinir; müvekkil kayıtları abonelik
                bitiminden 180 gün sonra silinir, ETK ve KVKK’nın saklanmasını gerektirdiği kayıtlar süresince
                korunur.
              </li>
            </ul>
          ),
        },
        {
          id: 'degisiklik',
          title: 'Koşullardaki değişiklikler',
          content: (
            <p>
              Esaslı değişiklikler yürürlükten en az 30 gün önce e-postayla ve panelde bildirilir. Değişikliği kabul
              etmeyen Büro, yürürlük tarihinden önce aboneliğini ek bedel olmadan sonlandırabilir.
            </p>
          ),
        },
        {
          id: 'hukuk',
          title: 'Uygulanacak hukuk, delil ve yetki',
          content: (
            <p>
              Bu sözleşmeye Türk hukuku uygulanır. Uyuşmazlıklarda Mevzudar’ın elektronik kayıtları, aksi
              ispatlanıncaya kadar HMK m.193 uyarınca delil niteliğindedir. Uyuşmazlıklarda{' '}
              <CompanyField field="jurisdictionTr" label="yetkili mahkeme ve icra daireleri" /> yetkilidir.
            </p>
          ),
        },
      ]}
    />
  );
}
