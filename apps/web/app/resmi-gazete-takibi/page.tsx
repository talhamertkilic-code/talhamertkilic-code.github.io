import Link from 'next/link';
import type { Metadata } from 'next';
import { GuidePage } from '@/components/marketing/GuidePage';
import { LIVE_SOURCE_COUNT, SOURCES_UPDATED_AT, TRIAL } from '@/lib/product';

export const metadata: Metadata = {
  title: 'Resmî Gazete nasıl takip edilir?',
  description:
    'Resmî Gazete ne zaman yayımlanır, mükerrer sayı nedir, fihrist nasıl okunur ve günlük takip otomatik olarak nasıl kurulur — hukukçular için pratik rehber.',
  alternates: { canonical: '/resmi-gazete-takibi' },
};

/**
 * The second query a firm types, and the one we can answer with measured
 * knowledge nobody else publishes: what the Gazette's index actually does when
 * you try to follow it with a machine (no ETag, a token that changes on every
 * request, supplementary issues with their own indexes).
 *
 * Nothing here is advice about how to get around anything. The crawler rules
 * are our own courtesy rules, and they are printed because a firm evaluating
 * software should be able to see how its supplier behaves towards the
 * institution whose site it reads all day.
 */
export default function ResmiGazeteTakibiPage() {
  return (
    <GuidePage
      path="/resmi-gazete-takibi"
      eyebrow="Rehber"
      title="Resmî Gazete nasıl takip edilir?"
      description={String(metadata.description)}
      updatedAt={SOURCES_UPDATED_AT}
      answer={
        <>
          <p>
            Resmî Gazete her gün <strong>resmigazete.gov.tr</strong> adresinde yayımlanır ve günün fihristi
            ücretsiz açıktır. Elle takip, her sabah fihristi açıp başlıkları okumak ve ilgilendiren metinlere
            girmektir; bunun için abonelik gerekmez.
          </p>
          <p>
            Takibi zorlaştıran şey gün içinde çıkan <strong>mükerrer sayılardır</strong>: sabah okunan fihrist o
            günün tamamı değildir. Düzenli bir takip ya günde birkaç kez fihristi yeniden açmayı ya da yayını
            gün boyu izleyen bir yazılımı gerektirir. Ayrıca kurul kararlarının bir kısmı Resmî Gazete’de hiç
            yayımlanmaz; onlar için kurumların kendi duyuru sayfaları da okunmalıdır.
          </p>
        </>
      }
      sections={[
        {
          id: 'yayin',
          title: 'Ne zaman ve nasıl yayımlanır?',
          content: (
            <>
              <p>
                Resmî Gazete elektronik olarak yayımlanır ve resmî nüsha elektronik nüshadır. Günün sayısı
                genellikle sabah erken saatlerde erişime açılır; ölçtüğümüz kadarıyla yayın hareketi sabah
                saatlerinde yoğunlaşır, mükerrer sayılar ise gün içinde ve akşam saatlerinde çıkabilir. Bu
                yüzden “sabah bir kez bakmak” bir takip yöntemi değil, bir alışkanlıktır.
              </p>
              <p>Gazete’nin yapısı takibi doğrudan etkiler:</p>
              <ul>
                <li>
                  <strong>Fihrist.</strong> Günün sayısındaki her metnin başlığı ve bağlantısı tek sayfadadır;
                  takibin başlangıç noktası burasıdır.
                </li>
                <li>
                  <strong>Bölümler.</strong> Yürütme ve idare bölümü (yönetmelik, tebliğ, kararlar), yasama
                  bölümü (kanunlar), yargı bölümü (Anayasa Mahkemesi, Yargıtay, Danıştay kararları) ve ilan
                  bölümü. Bir büro çoğu zaman yalnızca birkaç bölümle ilgilenir.
                </li>
                <li>
                  <strong>Mükerrer sayılar.</strong> Aynı güne ait ek sayılardır ve kendi fihristleri vardır.
                  Acil düzenlemeler — vergi tebliğleri, ihracat/ithalat kararları, atamalar — sıklıkla burada
                  çıkar.
                </li>
              </ul>
            </>
          ),
        },
        {
          id: 'elle',
          title: 'Elle takip: neyi kaçırırsınız?',
          content: (
            <>
              <p>
                Elle takip yapan bir büronun kaçırdıkları rastgele değildir; hep aynı dört yerden kaçar:
              </p>
              <ul>
                <li>
                  <strong>Günün ikinci yarısı.</strong> Sabah okunan fihrist akşam çıkan mükerrer sayıyı
                  içermez.
                </li>
                <li>
                  <strong>Tatil sonrası birikme.</strong> Bayram dönüşü tek günde birkaç sayı birden okunacak
                  hâle gelir; o gün en çok atlanan gündür.
                </li>
                <li>
                  <strong>Başlıktan anlaşılmayan metinler.</strong> “… Yönetmelikte Değişiklik Yapılmasına Dair
                  Yönetmelik” başlığı neyin değiştiğini söylemez; metne girmeden ilgili olup olmadığı bilinmez.
                </li>
                <li>
                  <strong>Süreler.</strong> Yürürlük tarihi, geçiş hükmü ve son başvuru günü metnin içindedir.
                  Ayrı bir takvime taşınmazsa metinle birlikte kapanır.
                </li>
              </ul>
              <p>
                Bunların hepsi çözülebilir; çözümü de sihirli değildir: gün içinde birden çok kez bakmak,
                mükerrer sayıları ayrıca kontrol etmek ve okunan her metinden tarihleri bir takvime yazmak.
                Takip yazılımının yaptığı da tam olarak budur — farkı, her gün aynı disiplinle yapmasıdır.
              </p>
            </>
          ),
        },
        {
          id: 'otomatik',
          title: 'Otomatik takip nasıl kurulur, nelere dikkat edilir?',
          content: (
            <>
              <p>
                Resmî Gazete’yi bir yazılımla izlemek göründüğünden biraz daha ayrıntılıdır. Kendi ölçümlerimiz:
              </p>
              <ul>
                <li>
                  <strong>Koşullu istek çalışmaz.</strong> Site <code>no-store</code> döner ve ETag vermez; “bu
                  sayfa değişti mi” sorusu sunucuya sorulamaz, içeriğin kendisi karşılaştırılmalıdır.
                </li>
                <li>
                  <strong>Ham baytın hash’i yanıltır.</strong> Fihrist her istekte değişen bir form belirteci
                  (<code>__RequestVerificationToken</code>) taşır; sayfanın baytları her seferinde farklıdır.
                  Karşılaştırma, ayrıştırılmış başlık listesi üzerinden yapılmalıdır — yoksa her yoklama
                  “değişti” der ve gerçek değişiklik gürültüde kaybolur.
                </li>
                <li>
                  <strong>Mükerrer sayıların kendi adresi vardır.</strong> Günün fihristini okumak yetmez; ek
                  sayılar ayrı ayrı istenmelidir.
                </li>
                <li>
                  <strong>Sertifika zinciri eksik sunuluyor.</strong> Bazı istemciler sistem sertifika deposunu
                  kullanmadan bağlanırsa istek TLS aşamasında düşer ve bu, kurumun sitesi çalışırken bile
                  “erişilemedi” gibi görünür.
                </li>
                <li>
                  <strong>HTTP 200 her zaman başarı değildir.</strong> Güvenlik duvarı sayfası da, bakım sayfası
                  da 200 döner. Başarı, durum koduyla değil, ayrıştırmadan çıkan liste ile ölçülmelidir.
                </li>
              </ul>
              <p>
                Bir de nezaket tarafı var; bir kurumun sitesini her gün okuyan yazılımın uyması gereken asgari
                kurallar bunlar: alan adı başına tek eşzamanlı istek, istekler arasında birkaç saniye bekleme,
                gece saatlerinde hiç istek yapmamak, <code>robots.txt</code>’ye uymak ve kimliğini gizlememek.
                Mevzudar’ın uyduğu kuralların tamamı <Link href="/bot">/bot sayfasında</Link> yazılıdır.
              </p>
            </>
          ),
        },
        {
          id: 'yetmez',
          title: 'Resmî Gazete tek başına neden yetmez?',
          content: (
            <>
              <p>
                Resmî Gazete, yürürlüğe giren hukukun resmî yayın yeridir; ancak bir büronun günlük işini
                etkileyen her şey orada yayımlanmaz. Yalnızca Gazete’yi izleyen bir takibin göremedikleri:
              </p>
              <ul>
                <li>BDDK’nın Resmî Gazete’de yayımlanmayan kurul kararları ve lisans işlemleri.</li>
                <li>SPK’nın haftalık bülteni — kararlar bülten içinde, karar karar duyurulur.</li>
                <li>GİB sirkülerleri, özelgeler ve görüşe açılan taslak tebliğler.</li>
                <li>KVKK’nın kurul kararı özetleri ve ilke kararlarının kurum sitesindeki duyurusu.</li>
                <li>TÜİK bültenleri — örneğin kira artış tavanını belirleyen TÜFE verisi.</li>
                <li>TBMM’ye sunulan ve henüz yasalaşmamış kanun teklifleri.</li>
              </ul>
              <p>
                Bu yüzden Mevzudar Resmî Gazete’yi merkeze alır ama orada durmaz:{' '}
                <strong>{LIVE_SOURCE_COUNT} kurumu</strong> kendi yayın saatlerinde ayrıca okur. Listenin tamamı{' '}
                <Link href="/#kaynaklar">ana sayfada</Link> açıktır.
              </p>
            </>
          ),
        },
        {
          id: 'mevzudar',
          title: 'Mevzudar’ın günlük Resmî Gazete takibi',
          content: (
            <>
              <ul>
                <li>Günün fihristi ve mükerrer sayılar gün boyu, kurumun yayın penceresinde okunur.</li>
                <li>
                  Her metin için hukukçunun diliyle özet yazılır; özetteki alıntının belgede birebir bulunduğu
                  otomatik doğrulanır, doğrulanamayan özet yayımlanmaz.
                </li>
                <li>
                  Takip listenizdeki bir kanuna dokunan her değişiklik, önem sıralaması ne olursa olsun
                  işaretlenir.
                </li>
                <li>Metinden okunan yürürlük ve son başvuru tarihleri takvim aboneliğinize düşer.</li>
                <li>
                  İsterseniz — ve yalnızca siz onayladıktan sonra — müvekkilinize büronuzun kendi e-posta
                  hesabından bilgilendirme gider.
                </li>
              </ul>
              <p>
                {TRIAL.days} gün ücretsiz, kart bilgisi istemeden denenebilir:{' '}
                <Link href="/kayit">hesap açın</Link>. Mevzuat takibinin bütününü anlatan rehber:{' '}
                <Link href="/mevzuat-takibi">mevzuat takibi nedir, nasıl yapılır</Link>.
              </p>
            </>
          ),
        },
      ]}
      questions={[
        {
          q: 'Resmî Gazete saat kaçta yayımlanır?',
          a: 'Günün sayısı genellikle sabah erken saatlerde erişime açılır. Sabit bir saat garanti edilmez: mükerrer sayılar gün içinde ve akşam saatlerinde de yayımlanabilir, bu yüzden günde tek bir kontrol takibi tamamlamaz.',
        },
        {
          q: 'Mükerrer sayı nedir?',
          a: 'Mükerrer sayı, aynı güne ait ek Resmî Gazete sayısıdır ve kendi fihristi vardır. Acil düzenlemeler — vergi tebliğleri, ithalat/ihracat kararları, atamalar — sıklıkla mükerrer sayılarda yayımlanır; günün asıl sayısını okuyan biri bunları görmez.',
        },
        {
          q: 'Resmî Gazete’yi e-posta ile takip edebilir miyim?',
          a: 'Doğrudan bir resmî e-posta aboneliği yerine, fihristi izleyip ilgilendiğiniz metinleri e-posta ile gönderen bir takip yazılımı kullanılır. Mevzudar’da bu, özet ve kaynak bağlantısıyla birlikte gelir; müvekkile gidecek bilgilendirme ise ancak avukat onayından sonra gönderilir.',
        },
        {
          q: 'Resmî Gazete arşivine nereden ulaşılır?',
          a: 'Güncel sayı ve geçmiş sayılar resmigazete.gov.tr adresinde ücretsiz açıktır. Yürürlükteki mevzuatın konsolide metni için Mevzuat Bilgi Sistemi (mevzuat.gov.tr) kullanılır.',
        },
        {
          q: 'Bütün mevzuat değişiklikleri Resmî Gazete’de yayımlanır mı?',
          a: 'Hayır. Yürürlüğe giren düzenlemeler yayımlanır, ancak BDDK’nın birçok kurul kararı, SPK bülteni, GİB sirkülerleri ve özelgeleri, KVKK karar özetleri ve TÜİK bültenleri kurumların kendi sitelerinde duyurulur. Tam bir takip için Resmî Gazete ile birlikte bu kurumlar da okunmalıdır.',
        },
        {
          q: 'Resmî Gazete takibi için ücretli bir programa gerek var mı?',
          a: 'Zorunlu değildir; fihrist ücretsizdir. Ücretli bir program, günde birkaç kez kontrol etme, mükerrer sayıları ayrıca okuma, özet çıkarma ve süreleri takvime taşıma işini her gün aynı disiplinle yapar. Karar, bu işe ayrılan insan zamanının maliyetiyle karşılaştırılarak verilir.',
        },
      ]}
      related={[
        { href: '/mevzuat-takibi', label: 'Mevzuat takibi nedir, nasıl yapılır?' },
        { href: '/bot', label: 'Tarayıcımızın kimliği ve nezaket kuralları' },
        { href: '/#kaynaklar', label: 'Takip edilen kurumların listesi' },
      ]}
    />
  );
}
