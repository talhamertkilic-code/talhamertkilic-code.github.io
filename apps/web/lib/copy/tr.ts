import {
  CAPABILITIES,
  PLANS,
  STYLE_SAMPLES_TR,
  SUMMARY_STYLES,
  type Plan,
} from '../product';
import { COVERAGE_TR, SOURCE_NAMES } from './sources';
import { COOKIE_COPY } from './cookies';

/**
 * The public site in Turkish - the words the site has always had, moved out of
 * the components so English and German can stand beside them.
 *
 * `SiteCopy` is this object's type: a key missing from the English or German
 * dictionary is a compile error, not a Turkish sentence on an English page.
 *
 * Marks inside strings are read by `Rich`: *seal accent*, {strong}, [cite], |
 * for a line break on wider screens.
 */

type PlanCopy = { name: string; tagline: string; features: readonly string[]; cta: string };

const planCopy = (key: Plan['key']): PlanCopy => {
  const plan = PLANS.find((p) => p.key === key)!;
  return { name: plan.nameTr, tagline: plan.taglineTr, features: plan.featuresTr, cta: plan.ctaTr };
};

export const tr = {
  meta: {
    // The phrase a firm actually types. Measured 2026-09-20: "mevzuat takip"
    // appeared nowhere on the site, while it is the term the whole market is
    // searched with - and an answer engine matches the question's words too.
    title: 'Mevzudar — Mevzuat Takip ve Resmî Gazete İzleme Platformu',
    // Measured 2026-09-20: the page said "değişiklik" but never "mevzuat
    // değişikliği", and never "hukuk bürosu" - the two phrases the query is
    // actually made of. Both are here now, in a sentence that is still true.
    description:
      'Hukuk büroları için mevzuat takibi: Resmî Gazete ve kurumları her gün okur, mevzuat değişikliğini hukukçu diliyle özetler, onayınızla müvekkilinize yazar.',
    ogDescription: 'Mevzuat değişikliğini siz aramadan bulur, özetler ve onayınızla müvekkilinize ulaştırır.',
    ogLocale: 'tr_TR',
  },

  nav: {
    home: 'Mevzudar ana sayfa',
    menu: 'Ana menü',
    openMenu: 'Menüyü aç',
    links: [
      { id: 'nasil', label: 'Nasıl çalışır' },
      { id: 'ozellikler', label: 'Her gün' },
      { id: 'kaynaklar', label: 'Kaynaklar' },
      { id: 'stiller', label: 'Özet stilleri' },
      { id: 'guven', label: 'Güvenlik' },
      { id: 'fiyat', label: 'Fiyatlandırma' },
    ],
    signIn: 'Giriş',
    ctaShort: 'Ücretsiz dene',
    ctaLong: (days: number) => `${days} gün ücretsiz dene`,
    language: 'Dil',
  },

  hero: {
    marker: 'Hukuk Büroları İçin Mevzuat Takibi',
    line1: ['Mevzuat', 'değişti.'],
    line2: ['Müvekkiliniz', 'bunu'],
    accent: 'sizden',
    tail: ' duysun.',
    lede: (sources: number) =>
      `Resmî Gazete’den Yargıtay ve Danıştay kurul kararlarına, Meclis’teki kanun tekliflerine kadar ${sources} kaynağı, her birinin yayın saatinde biz okuyoruz. Takip ettiğiniz kanunlara dokunanı ayrıca işaretliyor, sekiz ayrı biçimde özetliyor, hangi müvekkilinizi ilgilendirdiğini ayırıyor ve {yalnızca siz onayladıktan sonra}, büronuzun kendi e-posta hesabından gönderiyoruz.`,
    cta: (days: number) => `${days} gün ücretsiz dene`,
    secondary: 'Nasıl çalıştığını gör',
    points: ['Kart bilgisi istemiyoruz', 'Kurulum yok', 'İstediğiniz an bırakın'],
  },

  document: {
    source: 'Resmî Gazete',
    ref: 'RG 33364 · 04.09.2026',
    type: 'YÖNETMELİK',
    title: 'Ödeme Hizmetleri ve Elektronik Para İhracı Yönetmeliğinde Değişiklik',
    stages: [
      { label: 'Çekildi', meta: '169 ms · 200' },
      { label: 'Sınıflandırıldı', meta: 'yatırımcı · vergi' },
      { label: 'Özetlendi', meta: 'flaş bülten · alıntı doğrulandı' },
      { label: 'Onay bekliyor', meta: 'hukukçuda' },
    ],
    style: 'Flaş Bülten',
    words: '62 kelime',
    summary:
      'Uzaktan kimlik tespitinde {canlılık doğrulaması} zorunlu hâle geldi. Ödeme kuruluşları ve e-para kuruluşları için geçiş süresi [01.01.2027]. Mevcut sözleşmelerin yenilenmesi gerekmiyor; yeni müşteri kabul akışları güncellenmeli.',
    targeted: 'Hedeflendi:',
    audience: '4 yatırımcı müvekkil',
    notAudience: 'girişimci',
    approve: 'Onayla ve gönder',
    approveNote: 'Onaysız hiçbir e-posta çıkmaz',
  },

  stakes: {
    eyebrow: 'Neden gerekli',
    title: 'Mevzuatı kaçırmak, *okumamaktan* değil| ayıramamaktan olur.',
    lede: 'Sorun bilginin yokluğu değil, fazlalığı. Her iş günü yüzlerce sayfa yayımlanıyor ve içinden sizin müvekkilinizi ilgilendiren üç satırı ayırmak, bir insanın her sabah yapmak isteyeceği iş değil.',
    costs: [
      {
        title: 'Müvekkil, rakibinizden duyar',
        body: 'Bir değişikliği kaçırmanın faturası mahkemede değil, toplantıda ödenir: “Bunu neden bize siz söylemediniz?”',
      },
      {
        title: 'Uyum takvimi sessizce başlar',
        body: 'Geçiş süresi yayımla birlikte işlemeye başlar. Fark edildiğinde takvimin yarısı çoktan geçmiş olur.',
      },
      {
        title: 'Okumak da bir maliyet',
        body: 'Resmî Gazete her iş günü yayımlanır ve büyük kısmı sizi ilgilendirmez. Asıl iş, ilgilendireni ayırmaktır.',
      },
    ],
  },

  how: {
    eyebrow: 'Nasıl çalışır',
    title: 'Dört adım. Sonuncusu *sizde*.',
    lede: 'Baştan sona otomatik bir sistem değil — kasten. Makine bulur, ayırır ve yazar; imzayı atan hukukçudur.',
    steps: [
      {
        title: 'Nazikçe okuruz',
        body: 'Kaynağın yayın saatini öğrenir, yalnızca o pencerede tararız. Alan adı başına tek istek, aralarda en az beş saniye. Kurum “yavaşla” derse yavaşlarız.',
        detail: 'robots.txt’ye uyulur · her istek kayda geçer',
      },
      {
        title: 'Ayırırız',
        body: 'Gelen her belge sınıflandırılır: kimi ilgilendiriyor, hangi konu, ne kadar acil, takip ettiğiniz bir kanuna dokunuyor mu. İhale ve personel ilanları gibi kimseyi ilgilendirmeyen kısımlar daha model görmeden elenir.',
        detail: 'takip listeniz · yatırımcı / girişimci ayrımı',
      },
      {
        title: 'Özetleriz',
        body: 'Sekiz ayrı biçimde. Her özetteki alıntı, kaynak metinle karşılaştırılır; doğrulanmayan bir özet üretime hiç çıkmaz.',
        detail: 'alıntı doğrulaması zorunlu',
      },
      {
        title: 'Siz onaylarsınız',
        body: 'Taslak, alıcı listesiyle birlikte önünüze gelir. Onayınız hem metni hem listeyi kapsar — liste onaydan sonra değişirse gönderim kendiliğinden durur.',
        detail: 'onaysız hiçbir e-posta çıkmaz',
      },
    ],
  },

  workday: {
    eyebrow: 'Her gün',
    title: 'Sizin yerinize okur, ayıklar, hazırlar.| *İmza sizde kalır.*',
    lede: 'Mevzudar bir arşiv değil, her sabah açtığınız bir masa. Tek başınıza çalışıyorsanız gündeminizi ayıklar; bir büronuz varsa müvekkil bültenini onaya hazır getirir.',
    desks: {
      solo: {
        eyebrow: 'Tek başınıza',
        title: 'Her sabah, sizin için *ayıklanmış* bir gündem.',
        lede: 'Ne değişti, hangisi sizi ilgilendiriyor, hangi tarih yaklaşıyor — okumaya başlamadan bilirsiniz. Kendi sitenizin yazısı da onayladığınız metinden çıkar.',
        plans: 'Solo, Büro ve Partner’da',
      },
      buro: {
        eyebrow: 'Büronuzla',
        title: 'Müvekkil bülteni bir iş değil, *bir onay*.',
        lede: 'Doğru müvekkile, büronuzun kendi adresinden, sizin onayınızla. Hazırlığı ekip yapar, imzayı avukat atar; gerisini sistem hatırlar.',
        plans: 'Büro ve Partner’da',
      },
    },
  },

  sources: {
    eyebrow: 'Kaynaklar',
    title: (live: number) => `${live} kurumdan düzenli veri.~*Her birinin yayın saatinde.*`,
    /** The section's own sentence, for a reader and for a machine reading for one. */
    summary: (live: number) =>
      `Hukuk büroları için mevzuat takibi: ${live} kurum, Resmî Gazete’den Yargıtay ve Danıştay kararlarına.`,
    lede: (live: number, viaGazette: number) =>
      `Resmî Gazete dahil ${live} kaynağı, kurumun yayımladığı saatlerde okuyoruz. ${viaGazette} kurumu Resmî Gazete ilanlarından izliyoruz. Henüz okuyamadıklarımızı da gerekçesiyle aşağıya yazdık.`,
    note: 'Pencere dışında da bakarız — kurumlar bazen beklenmedik saatte yayımlar — ama gece 00:00–06:00 arası hiç istek atmayız. Alan adı başına tek istek, aralarda en az beş saniye; [robots.txt]’ye uyar, her isteği kayda geçeririz.',
    live: 'Doğrudan okunuyor',
    catalogue: (date: string) => `katalog: ${date}`,
    viaGazette: 'Resmî Gazete üzerinden izleniyor',
    pending: 'Henüz okunmuyor',
    gazetteExtra: 'mükerrer sayılar kendi fihristlerinden, eksik kalan sayı 7 güne kadar tamamlanır',
    offWindowSummary: (fastest: string, slowest: string, gazette: string | null) =>
      `Pencere dışı kontroller kaynağa göre ${fastest} ile ${slowest} arasında yapılır` +
      (gazette ? `; Resmî Gazete’de ${gazette} kontrol (00:00–06:00 hariç).` : '.'),
    names: SOURCE_NAMES.tr,
    coverage: COVERAGE_TR,
  },

  schedule: {
    everyDay: 'Her gün',
    weekdays: 'Hafta içi',
    dayShort: ['Paz', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'],
    and: ' ve ',
    rhythm: (minutes: number) => {
      if (minutes < 60) return `${minutes} dakikada bir`;
      const hours = minutes / 60;
      return hours === 1 ? 'saatte bir' : `${hours} saatte bir`;
    },
    offWindow: (rhythm: string) => `Pencere dışında ${rhythm} kontrol (00:00–06:00 hariç)`,
  },

  styles: {
    eyebrow: 'Özet stilleri',
    title: 'Aynı değişiklik, *sekiz ayrı* okuyucu için.',
    lede: 'Ortağınıza yazdığınız not ile müvekkilinize yazdığınız e-posta aynı metin olamaz. Her yayının flaş bülteni geldiği anda hazırdır; diğer biçimlerden hangisini kullanacağınıza siz karar verirsiniz.',
    items: Object.fromEntries(
      SUMMARY_STYLES.map((s) => [s.key, { name: s.nameTr, desc: s.descTr, sample: STYLE_SAMPLES_TR[s.key] ?? '' }]),
    ) as Record<string, { name: string; desc: string; sample: string }>,
  },

  trust: {
    eyebrow: 'Güvenlik ve uyum',
    title: 'Söz değil, *kural*.',
    lede: 'Aşağıdakiler pazarlama cümlesi değil; sistemin çalışma biçimi. Çoğu veritabanı seviyesinde zorunlu kılınmıştır, yani bir yazılım hatası bile onları esnetemez.',
    botLink: 'Tarayıcımız hakkında',
    rules: [
      {
        title: 'Onaysız hiçbir e-posta gitmez',
        body: 'Bu bir ayar değil, veritabanı kuralı. Onaylanmamış bir taslak için gönderim kaydı oluşturulamaz — uygulama hata yapsa bile.',
        tag: 'veritabanında zorunlu',
      },
      {
        title: 'Onay, alıcı listesini de kapsar',
        body: 'Onayladığınız an liste mühürlenir. Sonradan birisi eklenirse gönderim durur ve yeniden onayınızı ister. Adınızın altına görmediğiniz bir liste konmaz.',
        tag: 'liste değişirse gönderim durur',
      },
      {
        title: 'Müvekkil verisi yapay zekâya gitmez',
        body: 'Modele giden tek şey kamuya açık mevzuat metnidir. Müvekkilinizin e-posta adresi yalnızca gönderim anında, bizim tarafımızda iletiye eklenir.',
        tag: 'kırmızı çizgi',
      },
      {
        title: 'Her cümlenin kaynağı var',
        body: 'Özetteki alıntılar kaynak metinle karşılaştırılır. Doğrulanamayan bir alıntı varsa o özet üretime hiç çıkmaz — düzeltilmez, yayımlanmaz.',
        tag: 'alıntı doğrulaması',
      },
      {
        title: 'Büro büroyu göremez',
        body: 'Kiracı ayrımı satır düzeyinde veritabanında uygulanır. Uygulama katmanında bir hata, başka bir büronun müvekkil listesini açığa çıkaramaz.',
        tag: 'satır düzeyi güvenlik',
      },
      {
        title: 'Yalnızca gerekeni tutarız',
        body: 'Müvekkilden e-posta adresi, segment ve sabit listelerden seçilen profil etiketleri; adını bile tutmayız. Sizden de büro adı, adres ya da fatura bilgisi istemeyiz. Tutulmayan veri çalınamaz.',
        tag: 'KVKK · ETK',
      },
      {
        title: 'Bir kaynak susarsa ilk biz fark ederiz',
        body: 'Her kaynağın yayın ritmini ölçeriz; beklenenden uzun susan, bizi reddeden ya da sayfası bozulan bir kaynak ekibimizin telefonuna alarm olarak düşer. Resmî Gazete’nin ikinci bir okuma yolu da vardır.',
        tag: 'sessiz arıza yok',
      },
      {
        title: 'Sitenize biz dokunmayız',
        body: 'Onayladığınız yazıyı web siteniz ya da Word için tarayıcınızda hazırlarız; yayımlamayı siz yaparsınız. Site şifrenizi istemeyiz, antetiniz ve logonuz sunucumuza gelmez.',
        tag: 'erişim istemeyiz',
      },
    ],
  },

  pricing: {
    eyebrow: 'Fiyatlandırma',
    title: (days: number) => `Önce *${days} gün* deneyin.`,
    lede: 'Kart bilgisi istemiyoruz. Deneme biterse hesabınız kendiliğinden durur — kimse sessizce ücret çekmez.',
    cycleLabel: 'Faturalandırma dönemi',
    monthly: 'Aylık',
    yearly: 'Yıllık',
    yearlyNote: 'yıllık ödemede iki ay bedava',
    recommended: 'önerilen',
    quote: 'Teklif usulü',
    quoteNote: 'Büronuzun ölçeğine göre konuşalım.',
    perMonth: '/ ay',
    yearlyTotal: (total: string) => `yıllık ${total} ₺ tek seferde, KDV dahil`,
    monthlyNote: 'aylık, KDV dahil',
    trialDays: (days: number) => `${days} gün ücretsiz`,
    noCard: 'kart bilgisi istemiyoruz',
    onboarding: 'Devreye alma desteği',
    withTeam: 'ekibimizle birlikte',
    seatsSolo: 'Neler dahil',
    seatsUnlimited: 'Sınırsız kullanıcı',
    seatsUpTo: (n: number) => `${n} kullanıcıya kadar`,
    compareTitle: 'Paketleri karşılaştırın',
    compareLede:
      'Solo kısıtlı bir sürüm değil: bütün kaynaklar, okuma, özet ve takip özelliklerinin hepsi onda da var. Büro’yu ayıran, müvekkilinize büronuzun adresinden gönderim ve daha geniş bir ekip.',
    compareTabs: 'Karşılaştırılan paket',
    compareFeature: 'Özellik',
    compareCaption: 'Solo, Büro ve Partner paketlerinin karşılaştırması',
    compareFootnote: 'Fiyatlara KDV dahildir · yıllık ödemede iki ay bedava · taahhüt yok',
    trialFootnote:
      'Deneme süresi her e-posta adresi için {bir kez} geçerlidir. Deneme bitiminde otomatik ücret alınmaz; devam etmek isterseniz ödeme bilgilerinizi o zaman istiyoruz.',
    yes: 'var',
    no: 'yok',
    partnerMailSubject: 'Partner paketi görüşme talebi',
  },

  plans: {
    solo: planCopy('solo'),
    buro: planCopy('buro'),
    partner: planCopy('partner'),
  } as Record<Plan['key'], PlanCopy>,

  capabilities: Object.fromEntries(
    CAPABILITIES.map((c) => [c.key, { name: c.nameTr, short: c.shortTr ?? c.nameTr, body: c.bodyTr }]),
  ) as Record<string, { name: string; short: string; body: string }>,

  comparison: {
    groups: { reading: 'Okuma ve özet', daily: 'Her gün', clients: 'Müvekkile gönderim', team: 'Ekip ve hizmet' } as Record<string, string>,
    rows: {
      sources: (live: number, viaGazette: number) =>
        `${live} kurumdan düzenli veri, ${viaGazette} kurum Resmî Gazete üzerinden`,
      styles: 'Sekiz özet stili, ham metin ve provenans',
      verification: 'Alıntı doğrulaması: doğrulanmayan özet çıkmaz',
      drafts: 'Taslak düzenleme, onay ve arşiv',
      'client-count': 'Müvekkil sayısı',
      unsubscribe: 'Müvekkil e-postanızdaki bağlantıyla listeden çıkabilir; çıkana bir daha yazılmaz',
      dsr: 'Müvekkil “verimi verin” ya da “silin” derse tek tıkla (KVKK)',
      seats: 'Kullanıcı koltuğu',
      cancel: 'Aboneliği istediğiniz an bitirme, bildirimleri kapatma — taahhüt yok',
      'custom-source': 'Büronuza özel kaynak ekleme',
      'custom-style': 'Özel özet stili ve şablon',
      support: 'Öncelikli destek ve devreye alma',
      trial: 'Deneme',
    },
    unlimited: 'Sınırsız',
    trial: (days: number) => `${days} gün, kartsız`,
    byArrangement: 'Görüşmeyle',
  },

  faq: {
    eyebrow: 'Sık sorulanlar',
    title: 'Sormadan önce *cevabı*.',
    lede: 'Bir hukukçunun ilk görüşmede soracağı şeyler. Zor olanları da yazdık.',
    items: (live: number, viaGazette: number) => [
      {
        q: 'Mevzuat takip programı nedir, Mevzudar bunlardan biri mi?',
        a: `Mevzuat takip programı, mevzuattaki değişiklikleri sizin aramanıza gerek kalmadan bildiren yazılımdır. Piyasadaki çoğu ürün bir arşivdir: Resmî Gazete ve içtihat veritabanında arama yaparsınız. Mevzudar arşiv değil, takip: ${live} kurumu her gün kendi yayın saatinde okur, değişikliği hukukçunun okuyacağı biçimde özetler, alıntıları kaynak metinle karşılaştırır ve sizin onayınızla müvekkilinize büronuzun kendi adresinden yazar. Arama kutusuna gidip sormanız gerekmez; gelen kutunuza düşer.`,
      },
      {
        q: 'Resmî Gazete nasıl takip edilir?',
        a: `Elle yapılıyorsa her sabah fihristi açmak, ilgili olanları ayıklamak ve okumakla. Mevzudar bunu sizin yerinize yapar: fihristi yayımlandığı saatte okur, mükerrer sayıları kendi fihristlerinden tamamlar, ${viaGazette} kurumu da Resmî Gazete ilanları üzerinden izler. Takip ettiğiniz kanuna dokunan bir düzenleme çıktığında hiçbir öncelik kuralı onu geri plana atamaz.`,
      },
      {
        q: 'Yapay zekâ yanlış özetlerse ne olur?',
        a: 'Önce şu: hiçbir özet doğrudan müvekkile gitmez. Her taslak sizin önünüze gelir, düzenleyebilir ve onaylamadan gönderemezsiniz. İkincisi, özetteki her alıntı kaynak metinle otomatik karşılaştırılır; doğrulanamayan bir alıntı varsa o özet üretime hiç çıkmaz. Ham metin her zaman bir tık ötededir.',
      },
      {
        q: 'Müvekkilimin verisi yapay zekâya gidiyor mu?',
        a: 'Hayır. Modele giden tek girdi kamuya açık mevzuat metnidir. Müvekkilinizin e-posta adresi yalnızca gönderim anında, bizim sunucumuzda iletiye eklenir; adını hiç tutmayız. Bu bir tercih değil, sistemin kırmızı çizgilerinden biri.',
      },
      {
        q: 'E-postalar kimin adına gidiyor?',
        a: 'Sizin. Büro paketinde kendi Gmail hesabınızı bağlarsınız (Outlook / Microsoft 365 yakında) ve ileti büronuzun kendi adresinden çıkar. Biz yalnızca gönderme izni isteriz — posta kutunuzu okuma ya da taslak oluşturma izni istemeyiz.',
      },
      {
        q: 'KVKK açısından veri sorumlusu kim?',
        a: 'Müvekkil verisi üzerinde veri sorumlusu sizsiniz; biz veri işleyeniz. Bu ayrımı Veri İşleyen Sözleşmesi’yle kurarız (KVKK m.12/2): panelde bir kez onaylarsınız, onaylanmadan müvekkil kaydı açılamaz.',
      },
      {
        q: 'Kaç kaynak gerçekten çalışıyor?',
        a: `${live} kurumu doğrudan ve düzenli okuyoruz — Resmî Gazete (mükerrer sayılar dahil), Mevzuat Bilgi Sistemi, Yargıtay Hukuk Genel Kurulu, Danıştay kurulları, AYM, TBMM kanun teklifleri, KVKK, SPK, BDDK, TCMB, GİB (görüşe açılan taslaklar dahil), SGK ve diğerleri. ${viaGazette} kurumu (Rekabet Kurumu, SEDDK) Resmî Gazete’deki ilanlarından izliyoruz, çünkü siteleri otomatik erişime kapalı ve izinlerini bekliyoruz. KAP ve Ticaret Sicili Gazetesi henüz yok; nedenini Kaynaklar bölümünde yazdık.`,
      },
      {
        q: 'Onayladığım yazıyı kendi web sitemde nasıl yayımlarım?',
        a: 'Onayladığınız her yazının yanında “Dışa aktar” düğmesi var. WordPress, Wix ya da Webflow kullanıyorsanız HTML’i kopyalayıp başlığı başlık alanına, gövdeyi içerik alanına yapıştırırsınız; metin sitenizin kendi temasıyla görünür. Kendi kodlanmış siteniz varsa Markdown dosyası, siteyi bir ajans yönetiyorsa antetli Word dosyası alırsınız. Haftanın yazıları tek bir derleme makalesi olarak da çıkar. Yayımlamayı siz yaparsınız; site şifrenizi istemeyiz.',
      },
      {
        q: 'Belirli kanunları takip edebilir miyim?',
        a: 'Evet. Takip listenize kanunu numarasıyla eklersiniz — 6698, 6102, 4857 gibi. O kanuna atıf yapan ya da onu değiştiren her yeni düzenleme gelen kutunuzda ayrıca işaretlenir ve hiçbir öncelik filtresi onu geri plana atamaz.',
      },
      {
        q: 'Müvekkillerime her gün e-posta mı gidecek?',
        a: 'Siz seçersiniz: her akşam ya da haftada bir gün (varsayılan cuma). Haftalık seçerseniz müvekkiliniz o haftanın onaylı yazılarını tek bir derleme olarak alır. Kritik bir değişiklik ise ritmi beklemez, onayladığınız an gider.',
      },
      {
        q: 'Bir kurumun sitesi çalışmazsa ne olur?',
        a: 'Her kaynağın normal yayın ritmini ölçüyoruz; bir site art arda hata verirse, bizi reddederse ya da sayfası okunamaz hâle gelirse ekibimizin telefonuna alarm düşer ve siteye bir süre istek atmayı keseriz. Site dönünce aradaki yayınlar geriye dönük okunur. Resmî Gazete için ikinci bir okuma yolu var: günün fihristi açılmazsa aynı sayıyı Gazete’nin arşiv sayfasından okuruz. Kanun, yönetmelik ve tebliğler zaten Resmî Gazete’de de yayımlandığı için, bir kurumun sitesi düşse de bu metinler Gazete’den gelir.',
      },
      {
        q: 'Yeni bir yayını ne kadar sürede görürsünüz?',
        a: 'Her kurumu kendi yayın saatlerinde okuruz: Resmî Gazete’yi her gün sabah ve akşam yarım saatte bir, çoğu kurumu hafta içi mesai saatlerinde saatte bir. Pencere dışında da daha seyrek bakarız; kurumlar bazen beklenmedik saatte yayımlar. Gece 00:00–06:00 arası istek atmayız.',
      },
      {
        q: 'Kurumların sitelerini rahatsız ediyor musunuz?',
        a: 'Hayır, ve bu ciddiye aldığımız bir konu. Alan adı başına tek istek, aralarda en az beş saniye, yalnızca kurumun yayın saatlerinde. robots.txt’ye uyarız, kimliğimizi her istekte taşırız ve bir kurum durmamızı isterse aynı iş günü içinde dururuz.',
      },
      {
        q: 'Deneme süresinde panel boş mu açılacak?',
        a: 'Hayır. Kaydolduğunuz gün bu haftanın değişiklikleri özetleriyle birlikte gelen kutunuzda olur — yanına da, ne zaman yayımlanmış olursa olsun, uyum tarihi henüz gelmemiş olan her düzenleme. Bir aylık yığın vermiyoruz: çoğu çoktan geçmiş olurdu ve ilk sabahınızı okumadığınız kırk satırla açmak, bu panelin ne işe yaradığını yanlış öğretirdi.',
      },
      {
        q: 'Deneme süresi sonunda otomatik ücret alınıyor mu?',
        a: 'Hayır. Denemeye başlarken kart bilgisi istemiyoruz, dolayısıyla çekecek bir şey de yok. Süre dolduğunda hesabınız durur; devam etmek isterseniz ödeme bilgilerinizi o zaman istiyoruz.',
      },
      {
        q: 'İstediğim zaman bırakabilir miyim?',
        a: 'Evet, taahhüt yok. Aylık pakette dönem sonunda durur. Verilerinizi dışa aktarabilir, silinmesini talep edebilirsiniz; silme talebi geldiğinde müvekkil adresleri adres olmaktan çıkar ve yalnızca rıza kaydı delil olarak kalır.',
      },
    ],
  },

  closing: {
    title: 'Yarın sabah Resmî Gazete’yi *kim okuyacak?*',
    text: (days: number) =>
      `${days} gün boyunca ücretsiz deneyin. Kart bilgisi istemiyoruz, kurulum gerekmiyor ve istediğiniz an bırakabilirsiniz.`,
    cta: (days: number) => `${days} gün ücretsiz dene`,
    write: 'Bize yazın',
    mailSubject: 'Mevzudar hakkında',
  },

  footer: {
    tagline:
      'Türkiye mevzuatını her gün takip eder, hukukçunun okuyacağı biçimde özetler ve yalnızca onayınızla müvekkilinize ulaştırır.',
    product: 'Ürün',
    company: 'Kurumsal',
    legal: 'Yasal',
    productLinks: [
      { id: 'nasil', label: 'Nasıl çalışır' },
      { id: 'kaynaklar', label: 'Kaynaklar' },
      { id: 'stiller', label: 'Özet stilleri' },
      { id: 'fiyat', label: 'Fiyatlandırma' },
      { id: 'sss', label: 'Sık sorulanlar' },
    ],
    companyLinks: [
      { href: '/guvenlik', label: 'Güvenlik' },
      { href: '/bot', label: 'Tarayıcımız' },
      { href: '/iletisim', label: 'İletişim ve künye' },
      { href: '/yasal/alt-isleyenler', label: 'Alt veri işleyenler' },
    ],
    legalLinks: [
      { href: '/yasal/kullanim-kosullari', label: 'Kullanım Koşulları' },
      { href: '/yasal/kvkk-aydinlatma', label: 'KVKK Aydınlatma Metni' },
      { href: '/yasal/gizlilik', label: 'Gizlilik Politikası' },
      { href: '/yasal/cerez-politikasi', label: 'Çerez Politikası' },
      { href: '/yasal/veri-isleme-sozlesmesi', label: 'Veri İşleyen Sözleşmesi' },
      { href: '/yasal', label: 'Tüm yasal metinler' },
    ],
    // The legal texts are Turkish, and binding in Turkish; other languages say so.
    legalNote: null as string | null,
    rights: (year: number, name: string) => `© ${year} ${name}. Tüm hakları saklıdır.`,
    cookiePreferences: 'Çerez tercihleri',
    kvkkRequest: 'KVKK başvurusu',
    disclaimer: 'Mevzudar hukuki danışmanlık vermez; mevzuatı takip eder ve özetler.',
  },

  cookies: COOKIE_COPY.tr,

  auth: {
    legalNav: { terms: 'Koşullar', kvkk: 'KVKK', contact: 'İletişim', label: 'Yasal' },
    signUp: {
      metaTitle: 'Ücretsiz deneyin',
      metaDescription: (days: number) => `${days} gün ücretsiz. Kart bilgisi istemiyoruz.`,
      title: (days: number) => `${days} gün ücretsiz deneyin`,
      lede: 'Google hesabınızla girin, kayıt biter. Kart bilgisi istemiyoruz; deneme bitiminde hesabınız kendiliğinden durur.',
      haveAccount: 'Zaten hesabınız var mı?',
      signIn: 'Giriş yapın',
      google: 'Google ile devam et',
      notes: [
        'Mevzudar için ayrı bir şifre oluşturmuyorsunuz. Giriş her zaman Google hesabınızla olur — unutulacak, sızacak ya da paylaşılacak bir parola yok.',
        'Ücretsiz deneme her e-posta adresi için {bir kez} geçerlidir. Hesabınızı silseniz de aynı adresle ikinci bir deneme açılmaz.',
        'Büro adı, adres ya da fatura bilgisi istemiyoruz. Girişten sonra ekibinizi panelden davet edersiniz.',
      ],
      terms: [
        { text: 'Devam ederek ' },
        { text: 'Kullanım Koşulları', href: '/yasal/kullanim-kosullari' },
        { text: '’nı kabul etmiş olursunuz. Kişisel verilerinizin nasıl işlendiği ' },
        { text: 'KVKK Aydınlatma Metni', href: '/yasal/kvkk-aydinlatma' },
        { text: '’nde, çerezler ' },
        { text: 'Çerez Politikası', href: '/yasal/cerez-politikasi' },
        { text: '’nda anlatılır. Müvekkillerinize e-posta göndermeye başlamadan önce ' },
        { text: 'Veri İşleyen Sözleşmesi', href: '/yasal/veri-isleme-sozlesmesi' },
        { text: '’ni ayrıca onaylamanız istenir.' },
      ],
    },
    signIn: {
      metaTitle: 'Giriş',
      title: 'Tekrar hoş geldiniz',
      lede: 'Büronuzun kutusuna dönün.',
      noAccount: 'Hesabınız yok mu?',
      trial: (days: number) => `${days} gün ücretsiz deneyin`,
      google: 'Google ile giriş yap',
      noPassword: [
        { text: 'Mevzudar’ın ayrı bir şifresi yok. Hesabınıza her zaman Google ile girersiniz; bu yüzden burada sıfırlanacak bir parola da bulunmaz. Büronuzdan başka biri erişmeli ise ' },
        { text: 'ekip sayfasından', href: '/panel/uyeler' },
        { text: ' davet edin.' },
      ],
      terms: [
        { text: 'Giriş yaparak ' },
        { text: 'Kullanım Koşulları', href: '/yasal/kullanim-kosullari' },
        { text: '’nı kabul etmiş olursunuz · ' },
        { text: 'KVKK Aydınlatma Metni', href: '/yasal/kvkk-aydinlatma' },
      ],
      signedOut: 'Çıkış yaptınız. Oturumunuz bu cihazda kapandı.',
      asideEyebrow: 'Bugün',
      asideTitle: 'Resmî Gazete bu sabah *yayımlandı*.',
      asideText:
        'Sizi ilgilendiren değişiklikler ayrıldı, ham metniyle birlikte kutunuzda bekliyor. Özeti hangi biçimde isteyeceğinize siz karar verirsiniz; onaylamadan hiçbiri kimseye gitmez.',
    },
    plan: {
      which: 'Hangi paketi deneyeceksiniz?',
      see: 'Paketlere bakın',
      trial: (name: string, days: number) => `${name} paketi · ${days} gün ücretsiz`,
      then: (price: string, yearly: boolean) => `sonrası ${price} ₺/ay${yearly ? ' · yıllık ödeme' : ''}`,
      change: 'değiştir',
      includedIn: (name: string) => `${name} denemesine dahil`,
      asideTitle: (days: number, name: string) => `${days} gün, ${name} paketinin tamamı.~*Kart bilgisi yok.*`,
      deliversNote:
        'Deneme süresince müvekkillerinize gerçekten e-posta gönderebilirsiniz — ama yalnızca Veri İşleyen Sözleşmesi’ni onayladıktan ve her taslağı alıcı listesiyle birlikte siz onayladıktan sonra. Onaysız hiçbir ileti çıkmaz.',
      soloNote: 'Müvekkile e-posta gönderimi Büro paketindedir. Deneme sırasında istediğiniz an Büro’ya ücretsiz geçebilirsiniz.',
    },
  },
};

export type SiteCopy = typeof tr;
