import { CATALOGUE, CATALOGUE_EXPORTED_AT, type CatalogueSource, type CatalogueWindow } from './catalogue.generated';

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

/**
 * The catalogue, as the scheduler runs it.
 *
 * Windows, rhythm and status come from `catalogue.generated.ts`, which is
 * written from the `sources` table by `npm run site:sources` - so the page
 * cannot claim a source the worker does not read, or forget one it does. The
 * site said "2'si bugün canlı" for days after nineteen were live; that is the
 * drift this closes.
 *
 * What is written by hand is only what the table does not know: which lists
 * of an institution we read, and - for the ones we do not read directly - the
 * honest reason and route.
 */

export type SourceState =
  /** Read directly, on its schedule. */
  | 'live'
  /** Not read on its own site; its notices are followed in the Resmî Gazete. */
  | 'via_gazette'
  /** Not read yet, and the page says why. */
  | 'pending';

export interface SourceEntry {
  key: string;
  nameTr: string;
  domain: string;
  state: SourceState;
  /** What we read there, in a lawyer's words. */
  coverageTr: string;
  /** For `via_gazette` and `pending`: why, and what happens next. */
  noteTr?: string;
  windows: readonly CatalogueWindow[];
  inWindowMinutes: number;
  offWindowMinutes: number;
}

const COVERAGE: Record<string, { coverageTr: string; state?: SourceState; noteTr?: string }> = {
  'resmi-gazete': { coverageTr: 'Günün sayısı ve mükerrer sayılar: kanun, yönetmelik, tebliğ, kurul ve yargı kararları' },
  'mevzuat-bilgi-sistemi': { coverageTr: 'Bugün güncellenen mevzuatın listesi' },
  kvkk: { coverageTr: 'İlke kararları ve kurul kararları' },
  spk: { coverageTr: 'SPK Bülteni, karar karar' },
  sgk: { coverageTr: 'Duyurular' },
  'ticaret-bakanligi': { coverageTr: 'Duyurular' },
  kosgeb: { coverageTr: 'Destek ve program duyuruları' },
  turkpatent: { coverageTr: 'Duyurular' },
  btk: { coverageTr: 'Haberler ve kurum duyuruları' },
  tcmb: { coverageTr: 'Basın duyuruları: para politikası, zorunlu karşılık, döviz düzenlemeleri' },
  'aym-kararlar': { coverageTr: 'Norm denetimi kararları' },
  masak: { coverageTr: 'Duyurular' },
  hmb: { coverageTr: 'Basın ve bakanlık duyuruları' },
  kik: { coverageTr: 'Kurum duyuruları' },
  gib: { coverageTr: 'Sirküler, özelgeler ve görüşe açılan taslaklar' },
  bddk: { coverageTr: 'Resmî Gazete’de yayımlanmayan kurul kararları, lisans işlemleri, taslaklar, mevzuat duyuruları' },
  tuik: { coverageTr: 'Haber bültenleri — kira artış tavanını belirleyen TÜFE dahil' },
  epdk: { coverageTr: 'Duyurular' },
  'sanayi-bakanligi': { coverageTr: 'Duyurular (ekli dosyalar hariç)' },
  'yargitay-hgk': { coverageTr: 'Hukuk Genel Kurulu kararları (içtihadı birleştirme kararları Resmî Gazete’den)' },
  'danistay-kurullar': { coverageTr: 'İdare ve Vergi Dava Daireleri Kurulu kararları' },
  'tbmm-teklifler': { coverageTr: 'Grup teklifleri ve komisyonu geçen kanun teklifleri — yasalaşmadan önce' },
  'rekabet-kurumu': {
    state: 'via_gazette',
    coverageTr: 'Resmî Gazete’de yayımlanan ilanları',
    noteTr: 'Kurumun sitesi otomatik erişime kapalı; erişim izni için kurumla yazışılıyor.',
  },
  seddk: {
    state: 'via_gazette',
    coverageTr: 'Resmî Gazete’de yayımlanan ilanları',
    noteTr: 'Kurumun sitesi yalnızca arama motorlarına açık; yazılı izin bekleniyor.',
  },
  kap: {
    state: 'pending',
    coverageTr: 'Özel durum açıklamaları',
    noteTr: 'KAP bildirimleri yalnızca veri yayın sözleşmesiyle alınabiliyor; süreç başlatılacak.',
  },
  'ticaret-sicil-gazetesi': {
    state: 'pending',
    coverageTr: 'Şirket ilanları',
    noteTr: 'İlanlar kişisel veri içeriyor ve üyelikle erişiliyor; ayrı bir ürün kararı bekliyor.',
  },
};

function entry(source: CatalogueSource): SourceEntry {
  const coverage = COVERAGE[source.key];
  const state: SourceState =
    source.status === 'active' ? 'live' : (coverage?.state ?? 'pending');
  return {
    key: source.key,
    nameTr: source.nameTr,
    domain: source.domain,
    state,
    coverageTr: coverage?.coverageTr ?? '',
    ...(coverage?.noteTr && state !== 'live' ? { noteTr: coverage.noteTr } : {}),
    windows: source.windows,
    inWindowMinutes: source.inWindowMinutes,
    offWindowMinutes: source.offWindowMinutes,
  };
}

/** The Gazette first - it carries the most - then the rest alphabetically. */
export const SOURCES: readonly SourceEntry[] = CATALOGUE.map(entry).sort((a, b) =>
  a.key === 'resmi-gazete' ? -1 : b.key === 'resmi-gazete' ? 1 : a.nameTr.localeCompare(b.nameTr, 'tr'),
);

export const LIVE_SOURCE_COUNT = SOURCES.filter((s) => s.state === 'live').length;
export const VIA_GAZETTE_COUNT = SOURCES.filter((s) => s.state === 'via_gazette').length;
export const TOTAL_SOURCE_COUNT = SOURCES.length;
export const SOURCES_UPDATED_AT = CATALOGUE_EXPORTED_AT;

const DAY_SHORT = ['Paz', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'];

function daysTr(days: readonly number[]): string {
  if (days.length === 0 || days.length === 7) return 'Her gün';
  const sorted = [...days].sort();
  if (sorted.join(',') === '1,2,3,4,5') return 'Hafta içi';
  return sorted.map((d) => DAY_SHORT[d] ?? '').join(', ');
}

function rhythmTr(minutes: number): string {
  if (minutes < 60) return `${minutes} dakikada bir`;
  const hours = minutes / 60;
  return hours === 1 ? 'saatte bir' : `${hours} saatte bir`;
}

const hourTr = (h: number) => `${String(h).padStart(2, '0')}:00`;

/**
 * "Hafta içi 08:00–19:00 · saatte bir" - the window a source is read in, and
 * how often. Windows on the same days share one day label: the Gazette reads
 * "Her gün 06:00–11:00 ve 17:00–23:00", not "Her gün … ve Her gün …".
 */
export function scheduleTr(source: SourceEntry): string {
  if (source.windows.length === 0) return '';
  const groups = new Map<string, string[]>();
  for (const w of source.windows) {
    const days = daysTr(w.daysOfWeek);
    groups.set(days, [...(groups.get(days) ?? []), `${hourTr(w.startHour)}–${hourTr(w.endHour)}`]);
  }
  const windows = [...groups.entries()].map(([days, spans]) => `${days} ${spans.join(' ve ')}`).join('; ');
  return `${windows} · ${rhythmTr(source.inWindowMinutes)}`;
}

/** Outside the window: still checked, never at night. */
export function offWindowTr(source: SourceEntry): string {
  return `Pencere dışında ${rhythmTr(source.offWindowMinutes)} kontrol (00:00–06:00 hariç)`;
}

/**
 * Sending from Outlook / Microsoft 365: built and tested end to end, and not
 * offered yet (2026-09-21).
 *
 * The Microsoft app registration has to belong to an account the firm owns - a
 * personal or a university account would take every firm's connection down
 * with it the day that account closes - and until it exists the API keeps the
 * route off (MICROSOFT_OAUTH_* unset). While this is false, every sentence on
 * the site and in the panel that names it says "yakında", and `copy.test.ts`
 * holds them to it. Turning it on is this line, the three variables, and the
 * test telling you which sentences to rewrite.
 *
 * The legal texts are left as they are, on purpose: they describe Microsoft
 * conditionally ("if the firm connected Outlook") and list it as a
 * sub-processor now, so that switching it on does not need the thirty days'
 * notice the processing agreement requires for a new one.
 */
export const MICROSOFT_SENDING_AVAILABLE = false as boolean;

/** Prices are integer kuruş, like everywhere else in this codebase. */
export type PriceMinor = number;

export interface Plan {
  key: 'solo' | 'buro' | 'partner';
  nameTr: string;
  /** One line under the name, on the card. */
  taglineTr: string;
  monthlyMinor: PriceMinor | null;
  /**
   * Yearly is billed once and priced at ten months, so two are free. The card
   * shows it as a monthly equivalent, because that is the number a firm
   * compares, and the one-off total under it. Stored as the total so the
   * total is a round number: the earlier monthly-equivalent field times twelve
   * printed "yıllık 20.004 ₺".
   */
  yearlyTotalMinor: PriceMinor | null;
  /** Seats, from `plan_entitlements.users.max`. Null means no ceiling. */
  seats: number | null;
  /** `client_delivery.enabled` - the one entitlement the package line rests on. */
  clientDelivery: boolean;
  /** Clients, from `plan_entitlements.recipients.max`. Null means no ceiling. */
  clientLimit: number | null;
  /** Sources added for one firm - Partner's, agreed case by case. */
  customSources: boolean;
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
 *
 * The card lists what a buyer compares; the full list is the comparison table
 * below the cards (`PLAN_COMPARISON`). Seats are not repeated here - the card
 * prints them above the list, and it printed them twice until 2026-09-14.
 */
const SOLO_CORE: readonly string[] = [
  `${LIVE_SOURCE_COUNT} kurumdan düzenli veri — Yargıtay, Danıştay ve Meclis dahil`,
  'Sekiz özet stili, ham metin ve alıntı doğrulaması',
  'Özetler Türkçe, İngilizce ve Almanca',
  'Takip listesi: kanunu numarasıyla takip edin',
  'Öğrenen gelen kutusu ve “Bugün” şeridi',
  'Uyum takvimi: Outlook / Google Takvim, 7 ve 1 gün önce hatırlatma',
  'Web siteniz ve Word için dışa aktarma, haftalık derleme',
  'İlk gün dolu: bu haftanın değişiklikleri ve süresi dolmamış her yükümlülük',
];

export const PLANS: readonly Plan[] = [
  {
    key: 'solo',
    nameTr: 'Solo',
    taglineTr: 'Tek avukat ve küçük ofisler için',
    monthlyMinor: 240_000,
    yearlyTotalMinor: 2_400_000,
    // The lawyer who signed up, and nobody else (20260915100000). Team work is
    // Büro's and Partner's.
    seats: 1,
    clientDelivery: false,
    clientLimit: 0,
    customSources: false,
    trialDays: 5,
    featuresTr: SOLO_CORE,
    featured: false,
    ctaTr: '5 gün ücretsiz dene',
  },
  {
    key: 'buro',
    nameTr: 'Büro',
    taglineTr: 'Müvekkiline kendi hesabından yazan bürolar için',
    monthlyMinor: 480_000,
    yearlyTotalMinor: 4_800_000,
    seats: 6,
    clientDelivery: true,
    clientLimit: 50,
    customSources: false,
    trialDays: 5,
    featuresTr: [
      'Solo’daki her şey',
      'Ekip: asistan hazırlar, avukat onaylar',
      'Büronun kendi Gmail hesabından gönderim (Outlook / Microsoft 365 yakında)',
      '50 müvekkile kadar liste; Excel / CSV ile toplu yükleme',
      'Müvekkil profiline göre hedefleme — onay alıcı listesini de kapsar',
      'Günlük ya da haftalık müvekkil bülteni, büronuzun renginde',
      'İngilizce ve Almanca okuyan müvekkile onaylı çeviri',
    ],
    featured: true,
    ctaTr: '5 gün ücretsiz dene',
  },
  {
    key: 'partner',
    nameTr: 'Partner',
    taglineTr: 'Kurumsal ölçek ve özel ihtiyaçlar',
    monthlyMinor: null,
    yearlyTotalMinor: null,
    seats: null,
    clientDelivery: true,
    clientLimit: null,
    customSources: true,
    trialDays: null,
    featuresTr: [
      'Büro’daki her şey',
      'Sınırsız müvekkil',
      'Büronuza özel kaynak ekleme',
      'Özel özet stili ve şablon',
      'Öncelikli destek ve devreye alma',
      'Kurumsal sözleşme ve faturalandırma',
    ],
    featured: false,
    ctaTr: 'Görüşme talep et',
  },
] as const;

/**
 * What the panel does, for whom - the landing page's two desks and the rows of
 * the comparison table, from one list so the two cannot disagree.
 *
 * `plans` follows the entitlements: everything the lawyer does alone is in
 * every plan (Solo is not a limited edition), and everything that touches a
 * client's address needs `client_delivery.enabled`, which Büro and Partner have.
 */
export interface Capability {
  key: string;
  /** As the comparison table names it. */
  nameTr: string;
  /** As a desk on the landing page heads it, when the table's name is a mouthful. */
  shortTr?: string;
  /** One or two sentences, for the landing page. */
  bodyTr: string;
  /** Which desk it sits on: the lawyer's own day, or the firm's clients. */
  desk: 'solo' | 'buro';
  plans: readonly Plan['key'][];
}

const EVERY_PLAN: readonly Plan['key'][] = ['solo', 'buro', 'partner'];
const CLIENT_PLANS: readonly Plan['key'][] = ['buro', 'partner'];
/** More than one person: Solo is the lawyer alone. */
const TEAM_PLANS: readonly Plan['key'][] = ['buro', 'partner'];

export const CAPABILITIES: readonly Capability[] = [
  {
    key: 'watch',
    nameTr: 'Takip listesi',
    desk: 'solo',
    plans: EVERY_PLAN,
    bodyTr:
      'Takip ettiğiniz kanunları numarasıyla seçin: 6698, 6102, 4857. Bu kanunlara atıf yapan her yeni düzenleme ayrıca işaretlenir ve hiçbir filtre onu geri plana atamaz.',
  },
  {
    key: 'today',
    nameTr: '“Bugün” şeridi',
    desk: 'solo',
    plans: EVERY_PLAN,
    bodyTr:
      'İncelemenizi bekleyenler, yaklaşan uyum tarihleri, takip ettiğiniz kanuna dokunanlar ve son yedi günde onaylananlar: güne dört sayıyla başlarsınız, her biri arkasındaki listeyi açar.',
  },
  {
    key: 'learning-inbox',
    nameTr: 'Öğrenen gelen kutusu',
    desk: 'solo',
    plans: EVERY_PLAN,
    bodyTr:
      'Bir belgeyi kapatırken nedenini seçersiniz. Aynı konu ya da kaynak otuz günde üç kez işinize yaramadıysa panel sorar: bundan sonra düşük önceliğe alalım mı? Siz onaylamadan hiçbir şeyi kenara koymaz; kritik olanlar hiç düşmez.',
  },
  {
    key: 'languages',
    shortTr: 'Üç dilde özet',
    nameTr: 'Özetler Türkçe, İngilizce ve Almanca',
    desk: 'solo',
    plans: EVERY_PLAN,
    bodyTr:
      'Her özeti tek tıkla İngilizce ya da Almanca okuyun. Çeviri, kaynak metindeki her tarih ve tutarı birebir taşımazsa kullanılmaz.',
  },
  {
    key: 'early',
    shortTr: 'Yasalaşmadan önce',
    nameTr: 'Yasalaşmadan önce: teklifler, taslaklar, yüksek mahkeme kararları',
    desk: 'solo',
    plans: EVERY_PLAN,
    bodyTr:
      'Meclis’teki kanun teklifleri, kurumların görüşe açtığı taslaklar, Yargıtay ve Danıştay kurul kararları. Değişiklik gelmeden müvekkilinizi hazırlayabilirsiniz.',
  },
  {
    key: 'publish',
    shortTr: 'Sitenizde yayımlayın',
    nameTr: 'Web siteniz ve Word için dışa aktarma, haftalık derleme',
    desk: 'solo',
    plans: EVERY_PLAN,
    bodyTr:
      'Onayladığınız yazıyı HTML, Markdown ya da antetli Word olarak alın; WordPress, Wix ya da Webflow’daki yazınıza yapıştırın. Haftanın yazıları tek makale olarak da çıkar. Sitenize biz erişmeyiz.',
  },
  {
    key: 'calendar',
    nameTr: 'Uyum takvimi ve hatırlatma',
    desk: 'solo',
    plans: EVERY_PLAN,
    bodyTr:
      'Yürürlük ve son tarihler Outlook ya da Google Takviminize düşer; 7 gün ve 1 gün önce hatırlatılır.',
  },
  {
    key: 'first-day',
    shortTr: 'İlk gün dolu',
    nameTr: 'İlk gün dolu: bu haftanın değişiklikleri',
    desk: 'solo',
    plans: EVERY_PLAN,
    bodyTr:
      'Kaydolduğunuz gün panel boş açılmaz: bu haftanın değişiklikleri özetleriyle hazırdır — yanında da, ne zaman yayımlanmış olursa olsun, uyum tarihi henüz gelmemiş her düzenleme. Bir aylık yığın değil: çoğu çoktan geçmiş olurdu.',
  },
  {
    key: 'own-mailbox',
    shortTr: 'Kendi adresinizden',
    nameTr: 'Büronun kendi Gmail hesabından gönderim (Outlook / Microsoft 365 yakında)',
    desk: 'buro',
    plans: CLIENT_PLANS,
    bodyTr:
      'Müvekkile giden e-posta büronuzun kendi adresinden çıkar. Yalnızca gönderme izni isteriz; posta kutunuzu okumayız, taslak yazmayız.',
  },
  {
    key: 'targeting',
    shortTr: 'Doğru müvekkile',
    nameTr: 'Müvekkil profiline göre hedefleme',
    desk: 'buro',
    plans: CLIENT_PLANS,
    bodyTr:
      'Profil sabit listelerden seçilir: konu, sektör, lisans, dil. Yatırımcıyı ilgilendiren yatırımcıya, girişimciyi ilgilendiren girişimciye gider; onayınız alıcı listesini de kapsar.',
  },
  {
    key: 'import',
    shortTr: 'Excel ile toplu yükleme',
    nameTr: 'Excel / CSV ile toplu müvekkil yükleme',
    desk: 'buro',
    plans: CLIENT_PLANS,
    bodyTr:
      'Müvekkil listenizi Excel ya da CSV ile bir kerede yükleyin. Dosya bilgisayarınızda, tarayıcıda okunur; adresten başka kişisel veri istemeyiz, adını bile.',
  },
  {
    key: 'cadence',
    shortTr: 'Haftalık bülten',
    nameTr: 'Günlük ya da haftalık müvekkil bülteni',
    desk: 'buro',
    plans: CLIENT_PLANS,
    bodyTr:
      'Her akşam ya da haftada bir gün: müvekkiliniz beş ayrı e-posta yerine cuma günü tek bir derleme alır. Kritik olanlar yine onaylandığı an gider.',
  },
  {
    key: 'identity',
    shortTr: 'Büronuzun rengi',
    nameTr: 'Büronuzun marka rengi',
    desk: 'buro',
    plans: CLIENT_PLANS,
    bodyTr:
      'E-postalar büronuzun rengini taşır. Logo, büro adı ve imza tarayıcınızda kalır; sunucumuzda tutulmaz.',
  },
  {
    key: 'client-languages',
    shortTr: 'Müvekkilin dilinde',
    nameTr: 'İngilizce ve Almanca okuyan müvekkile onaylı çeviri',
    desk: 'buro',
    plans: CLIENT_PLANS,
    bodyTr:
      'Müvekkilin dili İngilizce ya da Almanca ise o dilde gider. Türkçesini düzenlediyseniz çeviriyi de gözden geçirmeden onay verilemez.',
  },
  {
    key: 'team',
    nameTr: 'Ekip: asistan hazırlar, avukat onaylar',
    desk: 'buro',
    plans: TEAM_PLANS,
    bodyTr:
      'Büro’da altı kişiye kadar ekip: asistan taslağı hazırlar ve düzenler, onayı avukat verir. Kimin neyi, hangi alıcı listesiyle onayladığı kayıtlıdır. Solo tek kullanıcılıdır.',
  },
];

/** A row of the comparison table: a mark, a dash, or a figure. */
export type ComparisonCell = boolean | string;

export interface ComparisonRow {
  /** A capability's key, or the row's own for the few that are not capabilities. */
  key: string;
  labelTr: string;
  cells: Record<Plan['key'], ComparisonCell>;
}

export interface ComparisonGroup {
  key: string;
  titleTr: string;
  rows: readonly ComparisonRow[];
}

/** Solo has no seats to speak of: it is the lawyer alone, so the table marks it off. */
const seatsTr = (plan: Plan): ComparisonCell =>
  plan.seats === null ? 'Sınırsız' : plan.seats === 1 ? false : String(plan.seats);
const clientsTr = (plan: Plan): ComparisonCell =>
  !plan.clientDelivery ? false : plan.clientLimit === null ? 'Sınırsız' : String(plan.clientLimit);

function byPlan(cell: (plan: Plan) => ComparisonCell): Record<Plan['key'], ComparisonCell> {
  return Object.fromEntries(PLANS.map((plan) => [plan.key, cell(plan)])) as Record<Plan['key'], ComparisonCell>;
}

function capabilityRow(key: string): ComparisonRow {
  const capability = CAPABILITIES.find((c) => c.key === key);
  if (!capability) throw new Error(`Unknown capability: ${key}`);
  return { key, labelTr: capability.nameTr, cells: byPlan((plan) => capability.plans.includes(plan.key)) };
}

/**
 * The whole offer, plan by plan. Figures come from `PLANS`, marks from
 * `CAPABILITIES`; the only rows written here are the ones that are neither.
 */
export const PLAN_COMPARISON: readonly ComparisonGroup[] = [
  {
    key: 'reading',
    titleTr: 'Okuma ve özet',
    rows: [
      {
        key: 'sources',
        labelTr: `${LIVE_SOURCE_COUNT} kurumdan düzenli veri, ${VIA_GAZETTE_COUNT} kurum Resmî Gazete üzerinden`,
        cells: byPlan(() => true),
      },
      capabilityRow('early'),
      { key: 'styles', labelTr: 'Sekiz özet stili, ham metin ve provenans', cells: byPlan(() => true) },
      capabilityRow('languages'),
      { key: 'verification', labelTr: 'Alıntı doğrulaması: doğrulanmayan özet çıkmaz', cells: byPlan(() => true) },
      capabilityRow('first-day'),
    ],
  },
  {
    key: 'daily',
    titleTr: 'Her gün',
    rows: [
      capabilityRow('watch'),
      capabilityRow('today'),
      capabilityRow('learning-inbox'),
      capabilityRow('calendar'),
      capabilityRow('publish'),
      { key: 'drafts', labelTr: 'Taslak düzenleme, onay ve arşiv', cells: byPlan(() => true) },
    ],
  },
  {
    key: 'clients',
    titleTr: 'Müvekkile gönderim',
    rows: [
      { key: 'client-count', labelTr: 'Müvekkil sayısı', cells: byPlan(clientsTr) },
      capabilityRow('own-mailbox'),
      capabilityRow('targeting'),
      capabilityRow('import'),
      capabilityRow('cadence'),
      capabilityRow('identity'),
      capabilityRow('client-languages'),
      // In the words a lawyer would use. "Bastırma listesi" and "KVKK dışa
      // aktarma" meant nothing to the product's own owner (2026-09-15).
      {
        key: 'unsubscribe',
        labelTr: 'Müvekkil e-postanızdaki bağlantıyla listeden çıkabilir; çıkana bir daha yazılmaz',
        cells: byPlan((p) => p.clientDelivery),
      },
      {
        key: 'dsr',
        labelTr: 'Müvekkil “verimi verin” ya da “silin” derse tek tıkla (KVKK)',
        cells: byPlan((p) => p.clientDelivery),
      },
    ],
  },
  {
    key: 'team',
    titleTr: 'Ekip ve hizmet',
    rows: [
      { key: 'seats', labelTr: 'Kullanıcı koltuğu', cells: byPlan(seatsTr) },
      capabilityRow('team'),
      {
        key: 'cancel',
        labelTr: 'Aboneliği istediğiniz an bitirme, bildirimleri kapatma — taahhüt yok',
        cells: byPlan(() => true),
      },
      { key: 'custom-source', labelTr: 'Büronuza özel kaynak ekleme', cells: byPlan((p) => p.customSources) },
      { key: 'custom-style', labelTr: 'Özel özet stili ve şablon', cells: byPlan((p) => p.key === 'partner') },
      { key: 'support', labelTr: 'Öncelikli destek ve devreye alma', cells: byPlan((p) => p.key === 'partner') },
      {
        key: 'trial',
        labelTr: 'Deneme',
        cells: byPlan((p) => (p.trialDays ? `${p.trialDays} gün, kartsız` : 'Görüşmeyle')),
      },
    ],
  },
];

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

/** One real line of output per style, so the card shows rather than claims. */
export const STYLE_SAMPLES_TR: Record<string, string> = {
  flash: 'Uzaktan kimlik tespitinde canlılık doğrulaması zorunlu hâle geldi. Geçiş: 01.01.2027.',
  executive: 'Değişiklik, yeni müşteri kabul akışlarını doğrudan etkiliyor; mevcut sözleşmeler yenilenmiyor…',
  action_list: '☐ Kimlik akışına canlılık adımı eklensin — BT · 01.01.2027',
  before_after: 'Eski: “görüntülü görüşme” · Yeni: “görüntülü görüşme ve canlılık doğrulaması”',
  risk_card: 'İhlal: idari para cezası. Uyum takvimi: 4 ay. Sorumlu: uyum birimi.',
  client_letter: 'Sayın Yetkili, ödeme kuruluşlarını ilgilendiren bir değişikliği bilginize sunmak isteriz…',
  faq: '“Mevcut müşterilerimizi yeniden doğrulamak zorunda mıyız?” — Hayır.',
  technical: 'm.12/3’te yapılan değişiklik, geçici m.4 ile birlikte okunmalıdır. Atıf: RG 33364.',
};

/** Where a firm asking about Partner reaches a person. From `.env`. */
export const CONTACT = {
  email: 'infomevzudar@gmail.com',
  instagram: 'https://www.instagram.com/infomevzudar/',
} as const;

/** What a yearly plan comes to per month, rounded to the lira. */
export function yearlyMonthlyMinor(plan: Plan): PriceMinor | null {
  return plan.yearlyTotalMinor === null ? null : Math.round(plan.yearlyTotalMinor / 12 / 100) * 100;
}

export function planByKey(key: Plan['key']): Plan {
  const plan = PLANS.find((p) => p.key === key);
  if (!plan) throw new Error(`Unknown plan: ${key}`);
  return plan;
}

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

/**
 * The packages a five-day trial may run on.
 *
 * Partner is quoted rather than sold (`pricing_mode = 'contact'`), so there is
 * nothing for a trial of it to become. The same list is a zod enum in the API
 * and a check inside `app.sign_up`: a value three layers disagree about is a
 * value one of them will get wrong.
 */
export const TRIAL_PLANS = ['solo', 'buro'] as const;
export type TrialPlanKey = (typeof TRIAL_PLANS)[number];
