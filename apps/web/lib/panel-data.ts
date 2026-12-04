/**
 * Stand-in data for the working panel, shaped exactly like the API's replies.
 *
 * The panel is built against these types rather than against whatever was
 * convenient to render, so wiring it to `/taslaklar` and `/muvekkiller` is a
 * fetch swap and not a rewrite. Field names follow the API's Turkish route
 * vocabulary and the database's column meanings for the same reason.
 *
 * Two shapes here encode product decisions rather than screen convenience:
 *
 * 1. Only the flash bulletin arrives with the document. Producing all eight
 *    styles for every publication is seven summaries nobody asked for; the
 *    flash bulletin is the one that answers "does this concern me", which is the
 *    question a lawyer has before they have any other. The rest are generated
 *    when somebody picks one, and `summaries` is cached per document rather than
 *    per firm, so the second firm to want a client letter pays nothing for it.
 *
 * 2. Targeting is a suggestion, not a gate. The classifier says who a change
 *    looks like it concerns; the lawyer decides who it actually concerns. The
 *    approval still covers exactly the list they chose.
 */

export type DraftStatus = 'pending_review' | 'edited' | 'approved' | 'sent' | 'discarded';
export type Audience = 'entrepreneur' | 'investor' | 'both';
export type Urgency = 'critical' | 'normal' | 'low';

/**
 * One passage the summary leaned on, and why.
 *
 * `quote` is verified against the source text before the summary is allowed to
 * exist. `reasonTr` is what turns provenance into trust: a lawyer asked "where
 * did this come from" needs the passage, and asked "why this passage" needs a
 * sentence. Offsets let the panel find it in the full text and mark it.
 */
export interface Citation {
  quote: string;
  verified: boolean;
  reasonTr: string;
  startOffset: number;
  endOffset: number;
}

export interface GeneratedSummary {
  style: string;
  styleNameTr: string;
  audience: Exclude<Audience, 'both'>;
  subjectTr: string;
  bodyTr: string;
  citations: Citation[];
  /** What it cost and when, so the archive can answer for itself. */
  generatedAt: string;
  model: string;
}

export interface ClientRecord {
  id: string;
  /** The only thing held about a client, besides their segments. */
  email: string;
  segmentler: Exclude<Audience, 'both'>[];
  consentTr: string;
  addedAt: string;
  optedOut?: boolean;
}

export interface PublishedChange {
  id: string;
  status: DraftStatus;
  title: string;
  sourceNameTr: string;
  sourceDomain: string;
  /** The page this was read from; the lawyer's way back to the original. */
  sourceUrl: string;
  officialRef: string;
  publishedAt: string;
  /** When we fetched it. Different from publication, and worth showing. */
  observedAt: string;
  /** The classifier's read. A suggestion the lawyer may ignore. */
  suggestedAudience: Audience;
  audienceConfidence: number;
  urgency: Urgency;
  topics: string[];
  /** Produced with the document. The notification's own content. */
  flash: GeneratedSummary;
  /** Styles already generated for this document, flash included. */
  generated: GeneratedSummary[];
  /** The document as published, in full. */
  fullText: string;
  /**
   * Where `fullText` came from.
   *
   * `ocr` means the institution published this as a picture of a page - KVKK's
   * board decisions reach the Gazette that way - and the text below it is our
   * machine reading of that picture. Everything still works: the summary is
   * produced from it and every quote is verified against it. But the quote is
   * then our transcription rather than the institution's sentence, and a lawyer
   * about to put their name to it has to be told which one they are looking at.
   */
  bodySource: 'published' | 'ocr';
}

/* -------------------------------------------------------------------------- */

const RG_33364_TEXT = `MADDE 1 — 1/12/2021 tarihli ve 31676 sayılı Resmî Gazete'de yayımlanan Ödeme Hizmetleri ve Elektronik Para İhracı ile Ödeme Hizmeti Sağlayıcıları Hakkında Yönetmeliğin 12 nci maddesinin üçüncü fıkrası aşağıdaki şekilde değiştirilmiştir.

"(3) Ödeme hizmeti sağlayıcısı, uzaktan iletişim aracıyla müşteri edinim sürecinde kimlik tespitini görüntülü görüşme ve canlılık doğrulaması yöntemlerini birlikte kullanarak yapar. Canlılık doğrulaması, müşterinin fiziksel olarak mevcut olduğunun teknik yöntemlerle tespit edilmesini ifade eder."

MADDE 2 — Aynı Yönetmeliğe aşağıdaki geçici madde eklenmiştir.

"GEÇİCİ MADDE 4 — (1) Bu maddenin yürürlüğe girdiği tarihten önce kurulmuş olan müşteri ilişkileri bakımından 12 nci maddenin üçüncü fıkrası uygulanmaz. Söz konusu müşteriler için yeniden kimlik tespiti yapılması zorunlu değildir."

MADDE 3 — Bu Yönetmelik 1/1/2027 tarihinde yürürlüğe girer.

MADDE 4 — Bu Yönetmelik hükümlerini Türkiye Cumhuriyet Merkez Bankası Başkanı yürütür.`;

const KVKK_TEXT = `Kişisel Verileri Koruma Kurulunun 09/09/2026 tarihli ve 2026/1441 sayılı Kararı

Veri Sorumluları Siciline kayıt yükümlülüğüne ilişkin istisna kriterleri aşağıdaki şekilde yeniden belirlenmiştir:

a) Yıllık çalışan sayısı 50'den az ve yıllık mali bilanço toplamı 100 milyon Türk Lirasından az olan gerçek veya tüzel kişi veri sorumluları, ana faaliyet konusu özel nitelikli kişisel veri işleme olmamak kaydıyla Sicile kayıt yükümlülüğünden istisna tutulmuştur.

b) İstisna kapsamında olup da sonradan bu kriterleri aşan veri sorumluları, kriterlerin aşıldığı tarihten itibaren otuz gün içinde Sicile kayıt olmak zorundadır.

c) Bu Karar yayımı tarihinde yürürlüğe girer.`;

const TBK_TEXT = `MADDE 1 — Bu Tebliğin amacı, 11/1/2011 tarihli ve 6098 sayılı Türk Borçlar Kanununun 344 üncü maddesi uyarınca konut ve çatılı işyeri kiralarında kira bedelinin belirlenmesine ilişkin usul ve esasları düzenlemektir.

MADDE 2 — Kira bedelinin belirlenmesinde esas alınacak değişim oranı, Türkiye İstatistik Kurumu tarafından açıklanan tüketici fiyat endeksinin on iki aylık ortalamalara göre değişim oranıdır.

MADDE 3 — İkinci maddede belirtilen oran, kira döneminin başladığı aydan bir önceki ayda açıklanan endeks değeri üzerinden hesaplanır.`;

function flash(
  subjectTr: string,
  bodyTr: string,
  audience: Exclude<Audience, 'both'>,
  citations: Citation[],
  generatedAt: string,
): GeneratedSummary {
  return {
    style: 'flash',
    styleNameTr: 'Flaş Bülten',
    audience,
    subjectTr,
    bodyTr,
    citations,
    generatedAt,
    model: 'claude-opus-5',
  };
}

export const CHANGES: PublishedChange[] = [
  {
    id: 'd-1',
    status: 'pending_review',
    title:
      'Ödeme Hizmetleri ve Elektronik Para İhracı ile Ödeme Hizmeti Sağlayıcıları Hakkında Yönetmelikte Değişiklik Yapılmasına Dair Yönetmelik',
    sourceNameTr: 'Resmî Gazete',
    sourceDomain: 'resmigazete.gov.tr',
    sourceUrl: 'https://www.resmigazete.gov.tr/eskiler/2026/09/20260904-3.htm',
    officialRef: 'RG 33364',
    publishedAt: '2026-09-04',
    observedAt: '2026-09-04T06:12:00+03:00',
    suggestedAudience: 'investor',
    audienceConfidence: 91,
    urgency: 'critical',
    topics: ['ödeme sistemleri', 'uyum'],
    fullText: RG_33364_TEXT,
    bodySource: 'published',
    flash: flash(
      'Uzaktan kimlik tespitinde canlılık doğrulaması zorunlu',
      'Ödeme kuruluşlarında uzaktan müşteri kabulü için görüntülü görüşmeye ek olarak canlılık doğrulaması zorunlu hâle geldi. Yürürlük 01.01.2027. Mevcut müşteri ilişkileri kapsam dışı; yeniden kimlik tespiti gerekmiyor.',
      'investor',
      [
        {
          quote: 'görüntülü görüşme ve canlılık doğrulaması yöntemlerini birlikte kullanarak',
          verified: true,
          reasonTr:
            'Değişikliğin kendisi bu ibare. Eski metinde yalnızca görüntülü görüşme vardı; “birlikte” sözcüğü ikisinin de zorunlu olduğunu söylüyor.',
          startOffset: RG_33364_TEXT.indexOf('görüntülü görüşme ve canlılık'),
          endOffset:
            RG_33364_TEXT.indexOf('görüntülü görüşme ve canlılık') +
            'görüntülü görüşme ve canlılık doğrulaması yöntemlerini birlikte kullanarak'.length,
        },
        {
          quote: 'Bu Yönetmelik 1/1/2027 tarihinde yürürlüğe girer',
          verified: true,
          reasonTr:
            'Uyum takvimini belirleyen madde. Yürürlük tarihi, müvekkilin kaç ayı kaldığını söyleyen tek veri.',
          startOffset: RG_33364_TEXT.indexOf('Bu Yönetmelik 1/1/2027'),
          endOffset:
            RG_33364_TEXT.indexOf('Bu Yönetmelik 1/1/2027') +
            'Bu Yönetmelik 1/1/2027 tarihinde yürürlüğe girer'.length,
        },
        {
          quote: 'yeniden kimlik tespiti yapılması zorunlu değildir',
          verified: true,
          reasonTr:
            'Kapsam sınırı. Bu cümle olmasaydı müvekkil tüm müşteri tabanını yeniden doğrulaması gerektiğini sanırdı — özetin en pahalı yanlış anlaşılması burada olurdu.',
          startOffset: RG_33364_TEXT.indexOf('yeniden kimlik tespiti'),
          endOffset:
            RG_33364_TEXT.indexOf('yeniden kimlik tespiti') +
            'yeniden kimlik tespiti yapılması zorunlu değildir'.length,
        },
      ],
      '2026-09-04T06:14:00+03:00',
    ),
    generated: [],
  },
  {
    id: 'd-2',
    status: 'pending_review',
    title:
      'Veri Sorumluları Siciline Kayıt Yükümlülüğüne İlişkin İstisna Kriterlerinin Belirlenmesi Hakkında Kurul Kararı',
    sourceNameTr: 'Mevzuat Bilgi Sistemi',
    sourceDomain: 'mevzuat.gov.tr',
    sourceUrl: 'https://www.mevzuat.gov.tr/mevzuat?MevzuatNo=46277&MevzuatTur=9&MevzuatTertip=5',
    officialRef: 'Karar 2026/1441',
    publishedAt: '2026-09-09',
    observedAt: '2026-09-09T09:41:00+03:00',
    suggestedAudience: 'both',
    audienceConfidence: 78,
    urgency: 'normal',
    topics: ['kvkk', 'uyum'],
    fullText: KVKK_TEXT,
    bodySource: 'ocr',
    flash: flash(
      'VERBİS kayıt istisnası: eşikler yeniden belirlendi',
      'Sicile kayıt istisnası, yıllık 50 çalışan ve 100 milyon TL bilanço eşiğine bağlandı. Eşiği sonradan aşan veri sorumluları otuz gün içinde kayıt olmak zorunda. Karar yayımı tarihinde yürürlükte.',
      'entrepreneur',
      [
        {
          quote: "Yıllık çalışan sayısı 50'den az ve yıllık mali bilanço toplamı 100 milyon Türk Lirasından az",
          verified: true,
          reasonTr:
            'İstisnanın iki eşiği. Müvekkilin kapsamda olup olmadığı yalnızca bu iki sayıya bakılarak söylenebilir.',
          startOffset: KVKK_TEXT.indexOf('Yıllık çalışan sayısı'),
          endOffset:
            KVKK_TEXT.indexOf('Yıllık çalışan sayısı') +
            "Yıllık çalışan sayısı 50'den az ve yıllık mali bilanço toplamı 100 milyon Türk Lirasından az".length,
        },
        {
          quote: 'otuz gün içinde Sicile kayıt olmak zorundadır',
          verified: true,
          reasonTr:
            'Eşiği sonradan aşanlar için süre. Bugün kapsam dışı olan bir müvekkil için de takvim doğuran cümle bu.',
          startOffset: KVKK_TEXT.indexOf('otuz gün içinde'),
          endOffset:
            KVKK_TEXT.indexOf('otuz gün içinde') + 'otuz gün içinde Sicile kayıt olmak zorundadır'.length,
        },
      ],
      '2026-09-09T09:43:00+03:00',
    ),
    generated: [],
  },
  {
    id: 'd-3',
    status: 'edited',
    title: 'Konut ve Çatılı İşyeri Kiralarında Kira Bedelinin Belirlenmesine İlişkin Tebliğ',
    sourceNameTr: 'Resmî Gazete',
    sourceDomain: 'resmigazete.gov.tr',
    sourceUrl: 'https://www.resmigazete.gov.tr/eskiler/2026/09/20260902-5.htm',
    officialRef: 'RG 33361',
    publishedAt: '2026-09-02',
    observedAt: '2026-09-02T07:03:00+03:00',
    suggestedAudience: 'entrepreneur',
    audienceConfidence: 84,
    urgency: 'normal',
    topics: ['kira', 'borçlar hukuku'],
    fullText: TBK_TEXT,
    bodySource: 'published',
    flash: flash(
      'Kira artış tavanında hesaplama esası netleşti',
      'TBK m.344 uyarınca kira artışında esas alınacak oran, TÜFE’nin on iki aylık ortalamalara göre değişim oranı olarak teyit edildi. Hesaplama, kira döneminin başladığı aydan bir önceki ayda açıklanan endeks üzerinden yapılır.',
      'entrepreneur',
      [
        {
          quote: 'on iki aylık ortalamalara göre değişim oranıdır',
          verified: true,
          reasonTr:
            'Tavanı belirleyen ölçüt. Yıllık değişim ile on iki aylık ortalama farklı sayılardır; hangisinin esas alındığı kira artışının tamamını değiştirir.',
          startOffset: TBK_TEXT.indexOf('on iki aylık ortalamalara'),
          endOffset:
            TBK_TEXT.indexOf('on iki aylık ortalamalara') + 'on iki aylık ortalamalara göre değişim oranıdır'.length,
        },
        {
          quote: 'kira döneminin başladığı aydan bir önceki ayda açıklanan endeks değeri üzerinden',
          verified: true,
          reasonTr:
            'Hangi ayın endeksinin kullanılacağı. Uygulamada en çok tartışılan nokta ve tebliğin asıl katkısı.',
          startOffset: TBK_TEXT.indexOf('kira döneminin başladığı aydan'),
          endOffset:
            TBK_TEXT.indexOf('kira döneminin başladığı aydan') +
            'kira döneminin başladığı aydan bir önceki ayda açıklanan endeks değeri üzerinden'.length,
        },
      ],
      '2026-09-02T07:05:00+03:00',
    ),
    generated: [],
  },
];

export const CLIENTS: ClientRecord[] = [
  { id: 'c-1', email: 'aylin@ornekfintek.com', segmentler: ['investor'], consentTr: 'Mevcut müvekkil', addedAt: '2026-06-14' },
  { id: 'c-2', email: 'kerem@ornekodeme.com', segmentler: ['investor'], consentTr: 'Yazılı onay', addedAt: '2026-06-14' },
  { id: 'c-3', email: 'selin@ornekpay.com', segmentler: ['investor', 'entrepreneur'], consentTr: 'Mevcut müvekkil', addedAt: '2026-07-02' },
  { id: 'c-4', email: 'mert@ornekbank.com', segmentler: ['investor'], consentTr: 'İYS', addedAt: '2026-07-19' },
  { id: 'c-5', email: 'ece@ornekyazilim.com', segmentler: ['entrepreneur'], consentTr: 'Web formu', addedAt: '2026-08-03' },
  { id: 'c-6', email: 'baris@ornekticaret.com', segmentler: ['entrepreneur'], consentTr: 'Mevcut müvekkil', addedAt: '2026-08-11' },
  { id: 'c-7', email: 'nihan@ornekgayrimenkul.com', segmentler: ['entrepreneur'], consentTr: 'Yazılı onay', addedAt: '2026-08-22' },
  { id: 'c-8', email: 'info@ornekinsaat.com', segmentler: ['entrepreneur'], consentTr: 'Web formu', addedAt: '2026-09-01' },
  { id: 'c-9', email: 'deniz@ornekmagaza.com', segmentler: ['entrepreneur'], consentTr: 'Mevcut müvekkil', addedAt: '2026-05-30', optedOut: true },
];

/**
 * The firm this stand-in panel belongs to.
 *
 * Only the facts the API's `GET /ben` returns, under the names the panel uses.
 * Seats, limits and what is switched on are not stored here: they follow from
 * the package (`lib/plan.ts`), the way they follow from `plan_entitlements` in
 * the database, so previewing another package changes all of them at once.
 *
 * No firm name, and no person's name anywhere below: the product does not ask
 * for either (decided 2026-09-13), so the panel identifies people by address.
 * A name that is never collected is a name that cannot leak.
 */
export const ORG = {
  planKey: 'buro' as 'solo' | 'buro' | 'partner',
  trialDaysLeft: 3,
  /**
   * When the owner accepted the data-processing agreement. `app.accept_dpa`
   * records it, and until it is set no client can be added - a trigger on
   * `recipients` refuses the insert.
   */
  dpaAcceptedAt: '2026-09-10T09:12:00+03:00' as string | null,
} as const;

export const CURRENT_USER = {
  email: 'talha@ornekhukuk.com',
  roleTr: 'Yönetici',
  role: 'owner' as 'owner' | 'lawyer' | 'assistant',
} as const;

export interface Member {
  email: string;
  roleTr: 'Yönetici' | 'Hukukçu' | 'Asistan';
  state: 'active' | 'invited';
}

/** Pending invitations hold a seat, so they are members for the count. */
export const MEMBERS: Member[] = [
  { email: 'talha@ornekhukuk.com', roleTr: 'Yönetici', state: 'active' },
  { email: 'selin@ornekhukuk.com', roleTr: 'Hukukçu', state: 'active' },
  { email: 'deniz@ornekhukuk.com', roleTr: 'Asistan', state: 'active' },
  { email: 'yeni.avukat@ornekhukuk.com', roleTr: 'Hukukçu', state: 'invited' },
];

/** What `onayKaynagi` accepts, as the add form offers it. From the `consent_source` enum. */
export const CONSENT_SOURCES = [
  {
    key: 'existing_client',
    labelTr: 'Mevcut müvekkil',
    hintTr: 'Büronuzla süregelen bir hizmet ilişkisi var ve bilgilendirme bu ilişkinin parçası.',
  },
  {
    key: 'written',
    labelTr: 'Yazılı onay',
    hintTr: 'Sözleşme eki, imzalı form ya da e-postayla alınmış açık onay.',
  },
  {
    key: 'iys',
    labelTr: 'İYS kaydı',
    hintTr: 'Onay İleti Yönetim Sistemi’ne kayıtlı.',
  },
  {
    key: 'web_form',
    labelTr: 'Web formu',
    hintTr: 'Büronuzun sitesindeki bülten formu gibi, kişinin kendisinin doldurduğu bir form.',
  },
] as const;

export type ConsentSourceKey = (typeof CONSENT_SOURCES)[number]['key'];

export const AUDIENCE_LABEL: Record<Audience, string> = {
  entrepreneur: 'Girişimci',
  investor: 'Yatırımcı',
  both: 'Her ikisi',
};

export const URGENCY_LABEL: Record<Urgency, string> = {
  critical: 'Kritik',
  normal: 'Normal',
  low: 'Düşük',
};

export const STATUS_LABEL: Record<DraftStatus, string> = {
  pending_review: 'İncelenmedi',
  edited: 'Düzenlendi',
  approved: 'Onaylandı',
  sent: 'Gönderildi',
  discarded: 'Reddedildi',
};

/** Turkish long date, the way a citation is written. */
export function formatDateTr(iso: string): string {
  return new Intl.DateTimeFormat('tr-TR', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  }).format(new Date(iso));
}

export function formatDateTimeTr(iso: string): string {
  return new Intl.DateTimeFormat('tr-TR', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));
}
