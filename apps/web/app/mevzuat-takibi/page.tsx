import Link from 'next/link';
import type { Metadata } from 'next';
import { GuidePage } from '@/components/marketing/GuidePage';
import { LIVE_SOURCE_COUNT, SOURCES_UPDATED_AT, TRIAL, TOTAL_SOURCE_COUNT, VIA_GAZETTE_COUNT } from '@/lib/product';

export const metadata: Metadata = {
  title: 'Mevzuat takibi nedir, nasıl yapılır?',
  description:
    'Mevzuat takibi nedir, hangi kurumlar izlenir, elle takip nerede kopar ve bir mevzuat takip programında nelere bakılır — hukuk büroları için rehber.',
  alternates: { canonical: '/mevzuat-takibi' },
};

/**
 * The page for the query a firm actually types: "mevzuat takibi".
 *
 * It answers the question whether or not the reader ever buys anything. The
 * comparison of the four ways a firm follows legislation is written to be true
 * rather than flattering - the honest weakness of software (it reports the
 * change, it does not advise on it) is in the table, because a guide that
 * cannot be caught out is the one an answer engine keeps quoting.
 */
export default function MevzuatTakibiPage() {
  return (
    <GuidePage
      path="/mevzuat-takibi"
      eyebrow="Rehber"
      title="Mevzuat takibi nedir, bir hukuk bürosu nasıl yapar?"
      description={String(metadata.description)}
      updatedAt={SOURCES_UPDATED_AT}
      answer={
        <>
          <p>
            <strong>Mevzuat takibi</strong>, bir büronun ya da uyum biriminin kendi çalışma alanındaki hukuk
            kurallarındaki değişiklikleri — kanun, yönetmelik, tebliğ, genelge, kurul kararı ve emsal yargı
            kararlarını — yayımlandıkları gün öğrenmesi ve bunlardan etkilenen dosya ile müvekkile yansıtmasıdır.
          </p>
          <p>
            Türkiye’de takibin omurgası <strong>Resmî Gazete</strong>’dir; ancak düzenleyici kurumların
            kararlarının bir kısmı Resmî Gazete’de yayımlanmaz, kendi sitelerinde duyurulur. Bu yüzden ciddi bir
            takip üç parçadan oluşur: her gün Resmî Gazete, ilgili kurumların kendi duyuru sayfaları ve
            değişikliğin hangi dosyayı etkilediğini gösteren bir eşleştirme.
          </p>
        </>
      }
      sections={[
        {
          id: 'kapsam',
          title: 'Takip edilen şey tam olarak nedir?',
          content: (
            <>
              <p>
                “Mevzuat” tek bir belge türü değildir; takip listesi bu yüzden uzundur. Bir hukuk bürosunu
                ilgilendiren asgari küme şudur:
              </p>
              <ul>
                <li>
                  <strong>Kanun ve Cumhurbaşkanlığı kararnameleri</strong> — Resmî Gazete’de yayımlanır;
                  yürürlük tarihi çoğu zaman yayımdan sonraki bir tarihtir.
                </li>
                <li>
                  <strong>Yönetmelik, tebliğ, genelge</strong> — asıl iş yükü buradadır. Bir tebliğ değişikliği
                  çoğu dosyayı bir kanun değişikliğinden daha hızlı etkiler.
                </li>
                <li>
                  <strong>Düzenleyici kurum kararları</strong> — BDDK, SPK, KVKK, EPDK, Rekabet Kurumu ve
                  benzerlerinin kurul kararları. Bir kısmı Resmî Gazete’de çıkar, bir kısmı yalnızca kurumun
                  kendi sitesinde.
                </li>
                <li>
                  <strong>Vergi tarafı</strong> — GİB sirkülerleri, özelgeler ve görüşe açılan taslaklar;
                  taslak aşaması, müvekkile hazırlanma süresi kazandıran tek aşamadır.
                </li>
                <li>
                  <strong>Yargı kararları</strong> — Anayasa Mahkemesi’nin iptal kararları, içtihadı birleştirme
                  kararları, Yargıtay ve Danıştay kurul kararları.
                </li>
                <li>
                  <strong>Yasalaşmamış olanlar</strong> — TBMM’ye sunulan kanun teklifleri. Yürürlükteki hukuk
                  değildir, ama müvekkile “bu geliyor” denebilecek tek andır.
                </li>
              </ul>
            </>
          ),
        },
        {
          id: 'neden-zor',
          title: 'Elle takip tam olarak nerede kopar?',
          content: (
            <>
              <p>
                Her sabah Resmî Gazete fihristini açan bir avukat işin büyük kısmını yapmış olur. Kopma, işin
                zor kısmında değil, tekrarında ve istisnalarındadır:
              </p>
              <ul>
                <li>
                  <strong>Mükerrer sayılar.</strong> Günün sayısı okunduktan sonra aynı gün ikinci, üçüncü bir
                  mükerrer sayı yayımlanabilir. Sabah bakan biri için o gün “bitmiştir”.
                </li>
                <li>
                  <strong>Resmî Gazete’de çıkmayanlar.</strong> BDDK’nın birçok kurul kararı, SPK’nın haftalık
                  bülteni, GİB sirkülerleri kurumun kendi sayfasında duyurulur. Yalnızca Gazete’yi izleyen bir
                  takip bunları hiç görmez.
                </li>
                <li>
                  <strong>Tatil ve yoğunluk kaymaları.</strong> Bayram sonrası birikmiş yayın, akşam geç saatte
                  çıkan tebliğ, yılbaşı gecesi yayımlanan vergi düzenlemeleri.
                </li>
                <li>
                  <strong>Eşleştirme.</strong> Asıl iş, değişikliği görmek değil, “bu değişiklik hangi
                  müvekkilimi ilgilendiriyor” sorusudur. Elle takipte bu adım çoğu zaman hiç yapılmaz; okunur,
                  not edilir ve bir dahaki dosya açıldığında hatırlanması beklenir.
                </li>
                <li>
                  <strong>Süreler.</strong> Bir düzenlemenin yürürlük tarihi, geçiş süresi ve başvuru son günü
                  metnin içindedir; kimse onları ayrı bir takvime taşımazsa metinle birlikte unutulur.
                </li>
              </ul>
            </>
          ),
        },
        {
          id: 'yontemler',
          title: 'Dört yöntem ve her birinin dürüst sınırı',
          content: (
            <>
              <div className="legal-table">
                <table>
                  <thead>
                    <tr>
                      <th>Yöntem</th>
                      <th>İyi olduğu yer</th>
                      <th>Sınırı</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td>Resmî Gazete’yi elle okumak</td>
                      <td>Ücretsiz, birincil kaynak, alıntı için en güvenilir</td>
                      <td>Her gün insan zamanı ister; mükerrer sayılar ve kurum siteleri kaçar</td>
                    </tr>
                    <tr>
                      <td>Kurum e-bültenlerine abone olmak</td>
                      <td>Ücretsiz; kurumun kendi diliyle gelir</td>
                      <td>Her kurumun bülteni yok, gecikmeli gelir, tek bir yerde toplanmaz</td>
                    </tr>
                    <tr>
                      <td>Abonelikli mevzuat veritabanı</td>
                      <td>Konsolide metin, içtihat araması, tarihsel sürümler</td>
                      <td>Aramak için oraya gitmeniz gerekir: size bir şey söylemez, sorduğunuzda cevap verir</td>
                    </tr>
                    <tr>
                      <td>Mevzuat takip programı</td>
                      <td>Çıkanı getirir, özetler, dosyayla eşleştirir, süreyi takvime koyar</td>
                      <td>Yorum yapmaz ve hukuki tavsiye vermez; kararı yine avukat verir</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p>
                Dördü birbirinin alternatifi değildir. Çoğu büro bir veritabanını <em>arama</em> için, bir takip
                programını <em>haber alma</em> için kullanır; ikisi farklı işlerdir.
              </p>
            </>
          ),
        },
        {
          id: 'secim',
          title: 'Bir mevzuat takip programında nelere bakılır?',
          content: (
            <>
              <p>Satın alırken sorulacak sorular, sırasıyla:</p>
              <ol>
                <li>
                  <strong>Hangi kurumları okuyor, listesi açık mı?</strong> “Tüm mevzuat” diyen bir ürünün
                  listesini isteyin. Liste yoksa kapsam da yoktur.
                </li>
                <li>
                  <strong>Ne kadar sonra haber veriyor?</strong> Günde bir kez mi bakıyor, kurumun yayın saatinde
                  mi? Mükerrer sayıyı okuyor mu?
                </li>
                <li>
                  <strong>Özet doğrulanabiliyor mu?</strong> Yapay zekâ özeti, kaynak metne dayandığı
                  gösterilebildiği sürece işe yarar. Alıntının belgede birebir bulunup bulunmadığı otomatik
                  kontrol ediliyor mu, ham metne tek tıkla gidiliyor mu?
                </li>
                <li>
                  <strong>Takip listesi var mı?</strong> Bir kanunu numarasıyla takip edebiliyor musunuz; ona
                  dokunan her düzenleme, önem sıralaması ne olursa olsun size geliyor mu?
                </li>
                <li>
                  <strong>Süreler takvime düşüyor mu?</strong> Yürürlük ve son başvuru tarihleri metinden okunup
                  Outlook/Google Takvim’e aktarılabiliyor mu?
                </li>
                <li>
                  <strong>Müvekkil verisi nerede duruyor?</strong> KVKK açısından en kritik soru budur. Modele
                  kişisel veri gidiyor mu, müvekkilin adı saklanıyor mu, veriler yurt dışına aktarılıyor mu?
                </li>
                <li>
                  <strong>E-posta kimin adına gidiyor?</strong> Müvekkile bilgilendirme yapılacaksa, mesaj
                  büronun kendi hesabından mı yoksa sağlayıcının sunucusundan mı çıkıyor; gönderim öncesi
                  hukukçu onayı zorunlu mu?
                </li>
              </ol>
            </>
          ),
        },
        {
          id: 'mevzudar',
          title: 'Mevzudar bu işi nasıl yapıyor?',
          content: (
            <>
              <p>
                Mevzudar, bu rehberdeki soruların cevabını ürünün kendisine yazmış bir mevzuat takip
                yazılımıdır. Bugün <strong>{LIVE_SOURCE_COUNT} kurumu</strong> kendi yayın saatlerinde doğrudan
                okur, <strong>{VIA_GAZETTE_COUNT} kurumu</strong> Resmî Gazete ilanları üzerinden izler; toplam{' '}
                {TOTAL_SOURCE_COUNT} kaynağın tamamı ve hangisinin hangi durumda olduğu{' '}
                <Link href="/#kaynaklar">ana sayfadaki kaynak listesinde</Link> açıktır.
              </p>
              <ul>
                <li>Her değişiklik sekiz ayrı özet stilinde yazılır; doğrulanamayan alıntı üretime çıkmaz.</li>
                <li>Takip listesine eklenen bir kanuna dokunan belge hiçbir öncelik kuralıyla geri plana atılamaz.</li>
                <li>Metinden okunan yürürlük ve son tarihler takvim aboneliğine düşer.</li>
                <li>
                  Yapay zekâ modeline yalnızca kamuya açık mevzuat metni gider; müvekkilin adı hiç tutulmaz.
                  Ayrıntı: <Link href="/guvenlik">güvenlik kuralları</Link>.
                </li>
                <li>
                  Müvekkil bilgilendirmesi büronun kendi posta kutusundan, avukat onayından sonra gider —
                  Gmail, Microsoft 365, Yandex ya da büronun kendi sunucusu.
                </li>
              </ul>
              <p>
                Deneme {TRIAL.days} gündür ve kart bilgisi istemez:{' '}
                <Link href="/kayit">hesap açın</Link>.
              </p>
            </>
          ),
        },
      ]}
      questions={[
        {
          q: 'Mevzuat takibi nedir?',
          a: 'Mevzuat takibi, bir büronun çalışma alanındaki kanun, yönetmelik, tebliğ, genelge, kurul kararı ve emsal yargı kararlarındaki değişiklikleri yayımlandıkları gün öğrenmesi ve etkilenen dosya ile müvekkile yansıtmasıdır. Türkiye’de omurgası Resmî Gazete’dir, ancak kurul kararlarının bir kısmı yalnızca kurumların kendi sitelerinde duyurulur.',
        },
        {
          q: 'Mevzuat takip programı ne işe yarar?',
          a: 'Bir mevzuat takip programı, izlenen kurumları sizin yerinize okur, çıkan belgeyi özetler, hangi dosya veya müvekkili ilgilendirdiğini işaretler ve metindeki yürürlük ile son başvuru tarihlerini takvime taşır. Hukuki yorumu yapmaz; kararı avukat verir.',
        },
        {
          q: 'Mevzuat takibi ücretsiz yapılabilir mi?',
          a: 'Evet. Resmî Gazete’nin günlük fihristi resmigazete.gov.tr adresinde ücretsizdir ve birçok kurumun e-bülteni vardır. Ücretsiz yöntemin bedeli her gün ayrılan insan zamanı, mükerrer sayıların ve Resmî Gazete’de yayımlanmayan kurul kararlarının kaçmasıdır.',
        },
        {
          q: 'Hangi kurumlar takip edilmelidir?',
          a: 'Asgari küme Resmî Gazete ve Mevzuat Bilgi Sistemi’dir. Üzerine büronun alanına göre BDDK, SPK, KVKK, GİB, SGK, EPDK, TCMB, Rekabet Kurumu, TÜRKPATENT gibi düzenleyici kurumlar ile Anayasa Mahkemesi, Yargıtay ve Danıştay kararları eklenir.',
        },
        {
          q: 'Yapay zekâ ile yapılan mevzuat özetine güvenilir mi?',
          a: 'Özet, kaynak metne bağlı olduğu gösterilebildiği ölçüde güvenilirdir. Aranacak ölçüt, özetteki alıntıların belgede birebir bulunup bulunmadığının otomatik doğrulanması ve ham metne tek tıkla ulaşılabilmesidir. Mevzudar’da doğrulanamayan alıntı taşıyan özet yayımlanmaz.',
        },
        {
          q: 'Mevzuat takibi KVKK açısından risk yaratır mı?',
          a: 'Takibin kendisi kamuya açık metinleri okumaktır ve kişisel veri işlemez. Risk, müvekkile bilgilendirme gönderilen kısımdadır: alıcı listesi kişisel veridir. Sorulacak soru, bu listenin nerede tutulduğu, yapay zekâ modeline gönderilip gönderilmediği ve rıza ile çıkış kaydının nasıl tutulduğudur.',
        },
      ]}
      related={[
        { href: '/resmi-gazete-takibi', label: 'Resmî Gazete nasıl takip edilir?' },
        { href: '/guvenlik', label: 'Güvenlik ve KVKK kuralları' },
        { href: '/#fiyat', label: 'Paketler ve fiyatlar' },
      ]}
    />
  );
}
