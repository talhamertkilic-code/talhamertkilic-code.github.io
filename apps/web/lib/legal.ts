/**
 * The legal documents, in one list.
 *
 * The footer, the index page, the sitemap and the signup consent line all read
 * this, so a document cannot exist without being linked, or be linked under two
 * different names.
 */
export interface LegalDoc {
  slug: string;
  href: string;
  titleTr: string;
  /** One line on the index: who it is for and what it settles. */
  summaryTr: string;
  /** Who the text mainly speaks to. */
  audienceTr: 'Herkes' | 'Kullanıcılar' | 'Müvekkil kaydeden bürolar' | 'Bürolar için şablon';
}

export const LEGAL_DOCS: readonly LegalDoc[] = [
  {
    slug: 'kullanim-kosullari',
    href: '/yasal/kullanim-kosullari',
    titleTr: 'Kullanım Koşulları',
    summaryTr: 'Hizmetin kapsamı, paketler ve deneme, sorumlulukların nerede başlayıp bittiği.',
    audienceTr: 'Kullanıcılar',
  },
  {
    slug: 'kvkk-aydinlatma',
    href: '/yasal/kvkk-aydinlatma',
    titleTr: 'KVKK Aydınlatma Metni',
    summaryTr: 'Hangi kişisel veriyi, hangi amaçla ve hukuki sebeple işlediğimiz; kime aktardığımız; haklarınız.',
    audienceTr: 'Herkes',
  },
  {
    slug: 'gizlilik',
    href: '/yasal/gizlilik',
    titleTr: 'Gizlilik Politikası',
    summaryTr: 'Verinizle ne yaptığımızın ve ne yapmadığımızın kısa, açık dille özeti.',
    audienceTr: 'Herkes',
  },
  {
    slug: 'cerez-politikasi',
    href: '/yasal/cerez-politikasi',
    titleTr: 'Çerez Politikası',
    summaryTr: 'Hangi çerezleri kullandığımız, ne kadar sakladığımız ve tercihinizi nasıl değiştireceğiniz.',
    audienceTr: 'Herkes',
  },
  {
    slug: 'veri-isleme-sozlesmesi',
    href: '/yasal/veri-isleme-sozlesmesi',
    titleTr: 'Veri İşleyen Sözleşmesi',
    summaryTr: 'Müvekkil verisi üzerinde büro veri sorumlusu, Mevzudar veri işleyendir (KVKK m.12/2).',
    audienceTr: 'Müvekkil kaydeden bürolar',
  },
  {
    slug: 'alt-isleyenler',
    href: '/yasal/alt-isleyenler',
    titleTr: 'Alt Veri İşleyenler',
    summaryTr: 'Hizmeti sunarken yararlandığımız sağlayıcılar, nerede oldukları ve onlara ne gittiği.',
    audienceTr: 'Herkes',
  },
  {
    slug: 'mesafeli-hizmet-sozlesmesi',
    href: '/yasal/mesafeli-hizmet-sozlesmesi',
    titleTr: 'Mesafeli Hizmet Sözleşmesi ve Ön Bilgilendirme',
    summaryTr: 'Ücretli aboneliğin kurulması, bedeli, ifası ve ödeme koşulları.',
    audienceTr: 'Kullanıcılar',
  },
  {
    slug: 'iptal-iade',
    href: '/yasal/iptal-iade',
    titleTr: 'İptal ve İade Koşulları',
    summaryTr: 'Deneme, aylık ve yıllık abonelikte iptal; hangi durumda ne iade edilir.',
    audienceTr: 'Kullanıcılar',
  },
  {
    slug: 'kvkk-basvuru',
    href: '/yasal/kvkk-basvuru',
    titleTr: 'KVKK Başvuru Rehberi',
    summaryTr: 'Kişisel verinizle ilgili bir talebi bize nasıl ileteceğiniz ve ne zaman cevap alacağınız.',
    audienceTr: 'Herkes',
  },
  {
    slug: 'muvekkil-aydinlatma-sablonu',
    href: '/yasal/muvekkil-aydinlatma-sablonu',
    titleTr: 'Müvekkil Aydınlatma Metni Şablonu',
    summaryTr: 'Büronuzun müvekkillerine vereceği aydınlatma metni için doldurulabilir taslak.',
    audienceTr: 'Bürolar için şablon',
  },
];

export function legalDoc(slug: string): LegalDoc {
  const doc = LEGAL_DOCS.find((d) => d.slug === slug);
  if (!doc) throw new Error(`Unknown legal document: ${slug}`);
  return doc;
}
