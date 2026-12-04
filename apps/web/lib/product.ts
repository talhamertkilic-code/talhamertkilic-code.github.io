/**
 * What Mevzudar actually does, in one place.
 *
 * Marketing copy drifts. Somebody writes "sınırsız kaynak" on a landing page,
 * the catalogue says otherwise, and the first firm to count discovers the
 * difference. Every number and capability on the public site is read from here,
 * and everything here is copied from the running system - the `plans` and
 * `plan_entitlements` tables, the summary-style enum in packages/core, the
 * source catalogue - not from what would sound good.
 *
 * If a claim below is not true of the product, the fix is the product or the
 * claim, never a nicer sentence.
 */

/** Prices are integer kuruş, like everywhere else in this codebase. */
export type PriceMinor = number;

export interface Plan {
  key: 'solo' | 'buro' | 'partner';
  nameTr: string;
  /** One line under the name, on the card. */
  taglineTr: string;
  monthlyMinor: PriceMinor | null;
  /**
   * Yearly is billed once and priced at ten months, so two are free. Stated as
   * a monthly-equivalent on the card, because that is the number a firm
   * compares.
   */
  yearlyMinor: PriceMinor | null;
  /** Seats, from `plan_entitlements.users.max`. Null means no ceiling. */
  seats: number | null;
  /** `client_delivery.enabled` - the one entitlement the package line rests on. */
  clientDelivery: boolean;
  trialDays: number | null;
  featuresTr: readonly string[];
  /** Marked on the card as the one most firms take. */
  featured: boolean;
  ctaTr: string;
}

/**
 * Solo is not a limited edition.
 *
 * It carries the whole product - every source, all eight summary styles, the raw
 * text, provenance, editing, approval, the archive. The one thing it does not do
 * is send email to the firm's own clients, which is also the only part that
 * makes the firm a data controller over somebody else's personal data. The line
 * is drawn where the obligation starts, not where the value stops.
 */
const SOLO_CORE: readonly string[] = [
  '23 kurumluk kaynak kataloğu',
  'Sekiz özet stilinin tamamı',
  'Yatırımcı / girişimci hedef kitle ayrımı',
  'Ham metin ve provenans: her cümlenin kaynağı',
  'Alıntı doğrulaması — doğrulanmayan özet üretime çıkmaz',
  'Taslak düzenleme, onay ve arşiv',
  'Kritik mevzuat için anında bildirim',
];

export const PLANS: readonly Plan[] = [
  {
    key: 'solo',
    nameTr: 'Solo',
    taglineTr: 'Tek avukat ve küçük ofisler için',
    monthlyMinor: 200_000,
    yearlyMinor: 166_700,
    seats: 2,
    clientDelivery: false,
    trialDays: 5,
    featuresTr: [...SOLO_CORE, '2 kullanıcı koltuğu'],
    featured: false,
    ctaTr: '5 gün ücretsiz dene',
  },
  {
    key: 'buro',
    nameTr: 'Büro',
    taglineTr: 'Müvekkiline kendi adıyla yazan bürolar için',
    monthlyMinor: 350_000,
    yearlyMinor: 291_700,
    seats: 6,
    clientDelivery: true,
    trialDays: 5,
    featuresTr: [
      'Solo’daki her şey',
      '50 müvekkile kadar liste ve gönderim',
      'Büronun kendi Gmail hesabından, büronun adıyla',
      'Onay alıcı listesini de kapsar — liste değişirse gönderim durur',
      'Otomatik abonelikten çıkma ve bastırma listesi',
      'KVKK: veri sahibi dışa aktarma ve silme',
      '6 kullanıcı koltuğu, rol ayrımı',
    ],
    featured: true,
    ctaTr: '5 gün ücretsiz dene',
  },
  {
    key: 'partner',
    nameTr: 'Partner',
    taglineTr: 'Kurumsal ölçek ve özel ihtiyaçlar',
    monthlyMinor: null,
    yearlyMinor: null,
    seats: null,
    clientDelivery: true,
    trialDays: null,
    featuresTr: [
      'Büro’daki her şey',
      'Sınırsız kullanıcı koltuğu ve sınırsız müvekkil',
      'Büronuza özel kaynak ekleme',
      'Özel özet stili ve şablon',
      'Öncelikli destek ve devreye alma',
      'Kurumsal sözleşme ve faturalandırma',
    ],
    featured: false,
    ctaTr: 'Görüşme talep et',
  },
] as const;

/** The eight styles, exactly as `packages/core/src/domain/summary-style.ts` names them. */
export interface SummaryStyle {
  key: string;
  nameTr: string;
  /** What the prompt actually asks for, shortened. */
  descTr: string;
  /**
   * When a lawyer would reach for this one.
   *
   * Eight names on a screen is a menu in a language the reader does not speak.
   * The name says what it is called; this says what it is for, which is the
   * only thing that makes the choice obvious in the two seconds it deserves.
   */
  whenTr: string;
  /** Roughly how long the output runs, so the choice carries its cost. */
  lengthTr: string;
}

export const SUMMARY_STYLES: readonly SummaryStyle[] = [
  { key: 'flash', nameTr: 'Flaş Bülten', descTr: '60–90 kelime. Ne oldu, kime dokunuyor, ne zaman yürürlükte. Telefonda tek bakışta.' , whenTr: 'Aciliyeti ölçmek için. Önce buna bakıp devam edip etmeyeceğinize karar verirsiniz.', lengthTr: '60–90 kelime' },
  { key: 'executive', nameTr: 'Yönetici Özeti', descTr: '200–300 kelime. Bağlam, değişen ne, pratik etki, önerilen aksiyon.' , whenTr: 'Ortağınıza ya da kendinize not. Konuyu bir kerede oturtur.', lengthTr: '200–300 kelime' },
  { key: 'action_list', nameTr: 'Aksiyon Listesi', descTr: 'Madde madde “şunu yap”. Her maddede sorumlu ve varsa son tarih.' , whenTr: 'Müvekkilin uyum ekibine verilecekse. Kim, neyi, ne zaman yapacak.', lengthTr: '5–10 madde' },
  { key: 'before_after', nameTr: 'Önce / Sonra', descTr: 'Eski hüküm ve yeni hüküm yan yana. Değişen ibare aynen alıntılanır.' , whenTr: 'Hangi ibarenin değiştiğini kanıtlamanız gerektiğinde. Dilekçeye de girer.', lengthTr: 'değişen madde kadar' },
  { key: 'risk_card', nameTr: 'Risk & Yaptırım Kartı', descTr: 'İhlalde ne olur, idari para cezası aralığı, uyum takvimi.' , whenTr: 'Müvekkil “ne olur yapmazsak” diye sorduğunda. Yaptırım ve takvim bir arada.', lengthTr: '1 sayfa' },
  { key: 'client_letter', nameTr: 'Müvekkile Mektup', descTr: 'Doğrudan gönderilebilecek, jargonu azaltılmış nazik e-posta metni.' , whenTr: 'Doğrudan göndereceğiniz metin. Düzenleyip imzalamanız yeterli.', lengthTr: '150–250 kelime' },
  { key: 'faq', nameTr: 'Soru-Cevap', descTr: 'Müvekkilin gerçekten soracağı 3–5 soru ve kısa cevapları.' , whenTr: 'Birden çok müvekkil aynı şeyi soracaksa. Cevabı bir kez yazın.', lengthTr: '3–5 soru' },
  { key: 'technical', nameTr: 'Teknik Şerh', descTr: 'Hukukçudan hukukçuya. Madde numaraları, atıf zinciri, geçiş hükümleri.' , whenTr: 'Dosyaya koyacaksanız ya da hukukçu meslektaşa göndereceksiniz.', lengthTr: '300–500 kelime' },
] as const;

/**
 * The catalogue, from the `sources` table.
 *
 * `live` is the honest column: two adapters are written and running, the rest
 * are catalogued and paused. Saying "23 kaynak" without that distinction would
 * be the first lie on the page, and the first one a careful buyer catches.
 */
export interface SourceEntry {
  nameTr: string;
  domain: string;
  live: boolean;
}

export const SOURCES: readonly SourceEntry[] = [
  { nameTr: 'Resmî Gazete', domain: 'resmigazete.gov.tr', live: true },
  { nameTr: 'Mevzuat Bilgi Sistemi', domain: 'mevzuat.gov.tr', live: true },
  { nameTr: 'Gelir İdaresi Başkanlığı', domain: 'gib.gov.tr', live: false },
  { nameTr: 'Kişisel Verileri Koruma Kurumu', domain: 'kvkk.gov.tr', live: false },
  { nameTr: 'Rekabet Kurumu', domain: 'rekabet.gov.tr', live: false },
  { nameTr: 'Sermaye Piyasası Kurulu', domain: 'spk.gov.tr', live: false },
  { nameTr: 'Bankacılık Düzenleme ve Denetleme Kurumu', domain: 'bddk.org.tr', live: false },
  { nameTr: 'Türkiye Cumhuriyet Merkez Bankası', domain: 'tcmb.gov.tr', live: false },
  { nameTr: 'Kamuyu Aydınlatma Platformu', domain: 'kap.org.tr', live: false },
  { nameTr: 'Ticaret Bakanlığı', domain: 'ticaret.gov.tr', live: false },
  { nameTr: 'Hazine ve Maliye Bakanlığı', domain: 'hmb.gov.tr', live: false },
  { nameTr: 'Sosyal Güvenlik Kurumu', domain: 'sgk.gov.tr', live: false },
  { nameTr: 'Türk Patent ve Marka Kurumu', domain: 'turkpatent.gov.tr', live: false },
  { nameTr: 'Kamu İhale Kurumu', domain: 'kik.gov.tr', live: false },
  { nameTr: 'AYM Kararlar Bilgi Bankası', domain: 'anayasa.gov.tr', live: false },
  { nameTr: 'Enerji Piyasası Düzenleme Kurumu', domain: 'epdk.gov.tr', live: false },
  { nameTr: 'Bilgi Teknolojileri ve İletişim Kurumu', domain: 'btk.gov.tr', live: false },
  { nameTr: 'MASAK', domain: 'masak.hmb.gov.tr', live: false },
  { nameTr: 'Sanayi ve Teknoloji Bakanlığı', domain: 'sanayi.gov.tr', live: false },
  { nameTr: 'KOSGEB', domain: 'kosgeb.gov.tr', live: false },
  { nameTr: 'SEDDK', domain: 'seddk.gov.tr', live: false },
  { nameTr: 'Türkiye İstatistik Kurumu', domain: 'tuik.gov.tr', live: false },
  { nameTr: 'Türkiye Ticaret Sicili Gazetesi', domain: 'ticaretsicil.gov.tr', live: false },
] as const;

export const LIVE_SOURCE_COUNT = SOURCES.filter((s) => s.live).length;
export const TOTAL_SOURCE_COUNT = SOURCES.length;

/** Where a firm asking about Partner reaches a person. From `.env`. */
export const CONTACT = {
  email: 'infomevzudar@gmail.com',
  instagram: 'https://www.instagram.com/infomevzudar/',
} as const;

/** `200000` -> `2.000`. Kuruş in, Turkish thousands out, no decimals shown. */
export function formatTry(minor: PriceMinor): string {
  return new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 0 }).format(minor / 100);
}

/**
 * The trial, and the one rule that makes it survivable.
 *
 * No card up front: asking for one before a firm has seen a single draft is the
 * commonest reason a good product never gets tried. A card is required the
 * moment the trial ends and the subscription begins, not before.
 *
 * The rule that pays for that generosity is that a trial is claimed **once per
 * email address, permanently** - including after the account is deleted. Which
 * is a real design constraint rather than a checkbox: to refuse a second trial
 * to an address whose account no longer exists, something derived from that
 * address has to outlive the account. So the system keeps a salted hash of the
 * *normalised* address and nothing else - not the address, not a name.
 *
 * Normalisation is the half that is easy to skip and trivial to bypass without:
 * `a.h.m.e.t+deneme@gmail.com` and `ahmet@gmail.com` are one mailbox, and a
 * guard that cannot see that is a guard that stops nobody.
 */
export const TRIAL = {
  days: 5,
  cardRequired: false,
  /** Once per mailbox, for good. Deleting the account does not return it. */
  oncePerEmailForever: true,
} as const;
