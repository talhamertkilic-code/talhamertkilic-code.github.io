import Link from 'next/link';
import { Shell } from '@/components/panel/Shell';
import { CONTACT, LIVE_SOURCE_COUNT } from '@/lib/product';

export const metadata = { title: 'Yardım' };

/**
 * Help, written for the questions that actually come up in the first week.
 *
 * Native <details> here, not the animated accordion of the landing page: this
 * is a reference a lawyer scans with Ctrl+F, and the browser's find opens a
 * closed <details> to show a match. An accordion built from divs would hide it.
 */

const GUIDES: { id: string; title: string; body: React.ReactNode }[] = [
  {
    id: 'ilk-adimlar',
    title: 'İlk gün: ne yapmam gerekiyor?',
    body: (
      <>
        <p>
          Hiçbir şey kurmanız gerekmiyor. {LIVE_SOURCE_COUNT} kurumu biz okuyoruz; sizi ilgilendirebilecek
          yayınlar <Link href="/panel">Yayımlananlar</Link> kutusuna flaş bültenle birlikte düşer.
        </p>
        <p>
          Büro paketindeyseniz sırasıyla: Veri İşleyen Sözleşmesi’ni onaylayın, posta kutunuzu SMTP
          ayarlarıyla bağlayın (hangi sağlayıcı olursa),
          müvekkillerinizi onay kaynaklarıyla ekleyin. Bu adımlar Yayımlananlar sayfasının üstündeki
          kurulum kartında da durur.
        </p>
      </>
    ),
  },
  {
    id: 'taslak-onay',
    title: 'Bir taslağı nasıl inceler ve onaylarım?',
    body: (
      <>
        <p>
          Yayına tıklayın. Önce flaş bülten, altında özetin dayandığı pasajlar ve tam metin gelir; her
          alıntı kaynak metinle birebir karşılaştırılmıştır. Başka bir biçim isterseniz “Başka bir biçimde
          yaz” bölümünden seçersiniz; sekiz stilin her biri siz seçtiğinizde üretilir.
        </p>
        <p>
          Metni düzenleyebilirsiniz. Onayınız hem metni hem alıcı listesini kapsar; onaydan sonra listeye
          biri eklenirse gönderim durur ve yeniden onayınız istenir. Asistan rolündeki üyeler taslak
          hazırlar ama onaylayamaz.
        </p>
      </>
    ),
  },
  {
    id: 'muvekkil-izin',
    title: 'Müvekkil eklerken hangi izni kaydediyorum?',
    body: (
      <>
        <p>
          Her müvekkil için onayın kaynağını seçersiniz: mevcut müvekkil ilişkisi, yazılı onay, İYS kaydı
          ya da web formu. İsterseniz onayın nerede durduğunu bir notla yazarsınız. Elektronik Ticaret
          Kanunu ispat yükünü gönderene yükler; bu kayıt, sorulduğunda cevabınızdır.
        </p>
        <p>
          Müvekkillerinize vereceğiniz aydınlatma için{' '}
          <Link href="/yasal/muvekkil-aydinlatma-sablonu">müvekkil aydınlatma metni şablonunu</Link>{' '}
          kullanabilirsiniz. Her iletide tek tıkla abonelikten çıkma bağlantısı bulunur; çıkan kişiye bir
          daha gönderim yapılmaz.
        </p>
      </>
    ),
  },
  {
    id: 'posta-kutusu',
    title: 'Posta kutusunu bağlarken ne istiyorsunuz?',
    body: (
      <>
        <p>
          Sağlayıcınızın giden posta (SMTP) ayarlarını: sunucu, port, şifreleme türü, kullanıcı adı ve
          şifre. Bunları panelde girersiniz; başka bir sitede oturum açmanız gerekmez. Şifreniz
          veritabanında ayrıca şifrelenerek saklanır ve hiçbir ekranda geri gösterilmez.
        </p>
        <p>
          <strong>Gelen kutunuz okunamaz.</strong> SMTP yalnızca gönderim protokolüdür; okuma diye bir
          komutu yoktur. Taslaklarınıza, kişilerinize, takviminize ya da dosyalarınıza da erişilmez.
        </p>
        <p>
          Bağlantı kaydedilmeden önce denenir: sunucuya bağlanılamıyorsa ya da şifre kabul edilmiyorsa
          kayıt yapılmaz ve nedeni ekranda yazar. Bağlantıyı Ayarlar’dan istediğiniz an kaldırabilirsiniz;
          şifre aynı anda silinir. Bağlamak gönderim başlatmaz — hiçbir ileti onayınız olmadan çıkmaz.
        </p>
      </>
    ),
  },
  {
    id: 'sifre-hangisi',
    title: 'Hangi şifreyi gireceğim? Hesabımın şifresi çalışmıyor',
    body: (
      <>
        <p>
          Büyük sağlayıcılar hesabın kendi şifresini SMTP’de kabul etmez; bunun yerine{' '}
          <strong>uygulama şifresi</strong> isterler. Gmail ve Google Workspace’te 2 adımlı doğrulamayı
          açıp 16 harfli bir uygulama şifresi oluşturursunuz; Yahoo, Yandex ve iCloud da aynı şekilde
          çalışır. Şifreyi boşluksuz yazın: sağlayıcılar okunsun diye dörtlü gruplar hâlinde gösterir.
        </p>
        <p>
          Microsoft 365’te ayrıca <span className="cite">SMTP AUTH</span> ayarının o posta kutusu için
          açık olması gerekir; kiracı genelinde kapalı gelir ve yöneticiniz yönetim merkezinden açar.
        </p>
        <p>
          Kendi alan adınız hosting firmanızdaysa sunucu genellikle{' '}
          <span className="cite">mail.alanadiniz.com.tr</span> olur ve panelinizde “E-posta hesapları →
          Bağlantı ayarları” altında yazar. 465 çalışmazsa 587 + STARTTLS deneyin.
        </p>
        <p>
          Paylaşımlı hostingde sertifika çoğu zaman sizin adınıza değil sağlayıcının sunucu adına
          düzenlenmiştir; bu durumda “sunucunun kimliği doğrulanamadı” deriz ve size onay kutusunu
          <strong> ancak o zaman</strong> gösteririz. İşaretlerseniz bağlantı yine şifreli kalır;
          vazgeçilen tek şey karşı tarafın adının doğrulanmasıdır ve kararınız kaydedilir. Kalıcı çözüm
          hosting firmanızdan alan adınıza ait bir sertifika istemektir.
        </p>
      </>
    ),
  },
  {
    id: 'sifremi-unuttum',
    title: 'Mevzudar şifremi unuttum',
    body: (
      <>
        <p>
          Kayıt olurken size bir kez gösterilen <strong>kurtarma kodunuzla</strong> sıfırlayabilirsiniz.
          E-posta adresinizi tutmadığımız için size sıfırlama bağlantısı gönderemeyiz; tutmadığımız bir
          adres de sızamaz, ve bu ikisi aynı kararın iki yüzüdür.
        </p>
        <p>
          Kodunuz da yoksa: büro üyesiyseniz büronuzun sahibi panelden şifrenizi sıfırlayabilir. Büro
          sahibiyseniz ve kodunuz yoksa hesabı açmamızın bir yolu yoktur — kimliğinizi doğrulayacak
          hiçbir veri elimizde değildir. Kodu bir parola yöneticisinde saklayın.
        </p>
      </>
    ),
  },
  {
    id: 'ingilizce',
    title: 'İngilizce okuyan müvekkillere ne gidiyor?',
    body: (
      <>
        <p>
          Müvekkilin profilinde özet dili İngilizce ise, onayladığınız özetin İngilizcesi. Çeviri, özgün Türkçe
          özetten yapılır; tarih ve sayılar Türkçe metinle karşılaştırılır ve bir tarihi ya da tutarı değiştiren
          çeviri size hiç gösterilmez. Taslakta Türkçe ve İngilizce sekmeleri yan yana durur.
        </p>
        <p>
          Türkçe metni düzenlerseniz, İngilizce okuyan alıcılar için İngilizce metni de gözden geçirip kaydetmeniz
          istenir: makine çevirisi sizin düzenlemenizi bilmez, çünkü düzenlediğiniz metni yapay zekâya göndermeyiz.
          Onayınız İngilizce metni de kapsar; onaydan sonra hiçbir metin değiştirilemez.
        </p>
      </>
    ),
  },
  {
    id: 'uyum-takvimi',
    title: 'Uyum takvimindeki tarihler nereden geliyor?',
    body: (
      <>
        <p>
          Yayımlanan metnin kendisinden. “1/1/2027 tarihinde yürürlüğe girer”, “yayımı tarihinde yürürlüğe girer”,
          “31/12/2026 tarihine kadar” ya da “yürürlüğe girdiği tarihten itibaren altı ay içinde” gibi cümleler
          okunur; her tarih, onu belirleyen cümleyle birlikte gösterilir. Tarih yapay zekâya sorulmaz.
        </p>
        <p>
          Bir süreden hesaplanan tarih “hesaplandı” diye işaretlenir; süre hesabını teyit etmenizi isteriz. Metin
          tarih ya da hesaplanabilir bir süre vermiyorsa (ör. “eşiği aştığı tarihten itibaren otuz gün içinde”)
          takvime tarih konmaz. Tarihler, reddetmediğiniz yayınlar için gösterilir; her yaklaşan tarih için 7 gün ve
          1 gün önce e-postayla hatırlatılırsınız (bildirimleri kapattıysanız hatırlatma da gelmez).
        </p>
        <p>
          <Link href="/panel/takvim">Uyum takvimi</Link> sayfasından abonelik adresi oluşturup tarihleri Outlook,
          Google ya da Apple takviminize ekleyebilirsiniz. Takvimde müvekkil bilgisi bulunmaz.
        </p>
      </>
    ),
  },
  {
    id: 'bildirim-adresi',
    title: 'Bildirimler nereye geliyor? Hiç e-posta almıyorum',
    body: (
      <>
        <p>
          Girişte e-posta adresi istemediğimiz için elimizde size ait bir adres yoktur. Bildirim
          istiyorsanız <strong>Hesap → Bildirimler</strong> altına bir adres yazarsınız; orası boşken
          sıklık ayarınız ne olursa olsun hiçbir ileti gönderilmez, bekleyenleri yalnızca panelde
          görürsünüz.
        </p>
        <p>
          Bu adres yalnızca bildirim için kullanılır: giriş bilgisi değildir, şifre sıfırlamada
          kullanılmaz ve istediğiniz an boşaltarak silebilirsiniz. İletiler bekleyen taslak sayısını,
          süresi yaklaşan yükümlülükleri ve takip ettiğiniz bir kanunun metninin değiştiğini söyler;
          müvekkil adı, adresi ya da özet metni hiçbir zaman konmaz.
        </p>
      </>
    ),
  },
  {
    id: 'takip-listesi',
    title: 'Belirli bir kanundaki değişiklikleri nasıl takip ederim?',
    body: (
      <>
        <p>
          <Link href="/panel/takip">Takip listesi</Link>’ne kanunun adını ya da numarasını yazın (ör. 6698, 6100). O
          kanuna atıf yapan ya da onu değiştiren her yayın gelen kutusunda “takip” diye işaretlenir ve öne çıkar;
          öncelik kurallarınız onu geri plana almaz. “Takip listem” düğmesi yalnızca bunları gösterir.
        </p>
        <p>
          Atıflar yayımlanan metinden kurala dayalı olarak okunur (“6698 sayılı … Kanunu” biçimi); yapay zekâya
          sorulmaz. Resmî Gazete sayıları, kurul kararları ve kanun hükmünde kararnameler kanun sayılmaz.
        </p>
      </>
    ),
  },
  {
    id: 'web-sitesi',
    title: 'Onayladığım yazıyı web sitemde nasıl yayımlarım?',
    body: (
      <>
        <p>
          Onaylanan yazıda <strong>Web sitesi için dışa aktar</strong>’a basın. <strong>Metni kopyala</strong>, yazıyı
          başlıkları, listesi ve kaynak bağlantısıyla panoya alır. WordPress’te yeni yazı açın, başlığı başlık alanına,
          metni içerik alanına yapıştırın; Wix, Squarespace ve Webflow’un metin kutusunda da aynı şekilde çalışır.
          Metin sitenizin yazı tipini ve renklerini alır, yayımlamadan önce orada istediğiniz gibi düzenlersiniz.
        </p>
        <p>
          Siteniz Markdown kullanıyorsa (Hugo, Jekyll, Astro, Ghost) <strong>Markdown</strong>’u, sitenizi bir ajans ya da
          çalışanınız yönetiyorsa antetli <strong>Word</strong> dosyasını gönderin. Haftanın yazılarını tek yazıda
          toplamak için <Link href="/panel/derleme">Haftalık derleme</Link> sayfasını kullanın.
        </p>
        <p>
          Sitenize biz bir şey yayımlamayız; sitenizin şifresini de istemeyiz. Antetiniz (logo, büro adı, imza) yalnızca
          kendi tarayıcınızda saklanır: <Link href="/panel/ayarlar#antet">Ayarlar → Antet</Link>.
        </p>
      </>
    ),
  },
  {
    id: 'paketler',
    title: 'Solo ile Büro arasındaki fark ne?',
    body: (
      <>
        <p>
          Solo ürünün tamamını taşır: bütün kaynaklar, sekiz özet stili, üç dilde özet, ham metin, düzenleme,
          onay ve arşiv — ve tek kullanıcılıdır, yalnızca siz. Büro buna ekibi (asistan hazırlar, avukat
          onaylar), müvekkil listesini ve büronuzun e-posta hesabından müvekkile gönderimi ekler; 6 kişi ve 50
          müvekkile kadar. Daha fazlası Partner’da, teklif usulüyle.
        </p>
        <p>
          Paketinizde kapalı bir şeye tıkladığınızda hangi pakette olduğu ve neden orada olduğu açıklanır.
          Deneme süresince paketler arasında ücretsiz geçebilirsiniz: <Link href="/panel/paket">Paket ve ödeme</Link>.
        </p>
      </>
    ),
  },
  {
    id: 'kvkk',
    title: 'Bir müvekkil verisinin silinmesini isterse?',
    body: (
      <p>
        Büro paketinde veri sahibi başvurusunu panelden kaydedersiniz; yasal süre otuz gündür ve kalan
        süre gösterilir. Silme talebinde adres adres olmaktan çıkar; onay ve gönderim kayıtları ETK ispat
        yükü için saklanır. Müvekkil verisi üzerinde veri sorumlusu büronuzdur, biz veri işleyeniz.
      </p>
    ),
  },
];

export default function HelpPage() {
  return (
    <Shell title="Yardım" lede="İlk haftada sorulanlar ve bize nasıl ulaşacağınız">
      <div className="mx-auto grid max-w-[1080px] grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-3">
          {GUIDES.map((guide, i) => (
            <details
              key={guide.id}
              id={guide.id}
              open={i === 0}
              className="group scroll-mt-24 rounded-card border border-black/8 bg-paper-50 [&_a]:text-seal-600 [&_a]:underline [&_a]:underline-offset-4"
            >
              <summary className="flex cursor-pointer list-none items-center gap-4 px-5 py-4 text-[15px] text-text-on-paper [&::-webkit-details-marker]:hidden">
                <span className="rail-number text-seal-600">{String(i + 1).padStart(2, '0')}</span>
                <span className="flex-1">{guide.title}</span>
                <span aria-hidden className="text-text-on-paper-muted transition-transform duration-300 group-open:rotate-45">
                  +
                </span>
              </summary>
              <div className="space-y-3 border-t border-black/6 px-5 py-4 pl-[60px] text-[14px] leading-[1.75] text-text-on-paper-muted">
                {guide.body}
              </div>
            </details>
          ))}
        </div>

        <aside className="space-y-4">
          <section className="rounded-card border border-black/8 bg-paper-50 p-5">
            <h2 className="display text-[17px] text-text-on-paper">Bize yazın</h2>
            <p className="mt-2 text-[13px] leading-[1.65] text-text-on-paper-muted">
              İş günlerinde okuyup cevaplıyoruz. Müvekkil adı ya da adresi gibi kişisel veri eklemeyin;
              gerekiyorsa yalnızca yayının künyesini yazın.
            </p>
            <a
              href={`mailto:${CONTACT.email}?subject=${encodeURIComponent('Mevzudar destek')}`}
              className="seal-gradient glass-sweep mt-4 block rounded-full px-4 py-2.5 text-center text-[13.5px] font-semibold text-white"
            >
              <span className="relative z-10">{CONTACT.email}</span>
            </a>
          </section>

          <section className="rounded-card border border-black/8 bg-paper-50 p-5">
            <h2 className="display text-[17px] text-text-on-paper">Yasal metinler</h2>
            <ul className="mt-3 space-y-2 text-[13px]">
              {[
                ['/yasal/kullanim-kosullari', 'Kullanım Koşulları'],
                ['/yasal/kvkk-aydinlatma', 'KVKK Aydınlatma Metni'],
                ['/yasal/veri-isleme-sozlesmesi', 'Veri İşleyen Sözleşmesi'],
                ['/yasal/alt-isleyenler', 'Alt veri işleyenler'],
                ['/guvenlik', 'Güvenlik'],
              ].map(([href, label]) => (
                <li key={href}>
                  <Link href={href} className="text-text-on-paper-muted underline-offset-4 hover:text-text-on-paper hover:underline">
                    {label}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        </aside>
      </div>
    </Shell>
  );
}
