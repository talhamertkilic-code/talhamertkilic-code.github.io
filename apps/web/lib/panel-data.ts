import type { Decision, RelevanceRule } from './relevance';
import type { Language, License, Sector, Topic } from './taxonomy';
import type { DocumentAudience } from './targeting';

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
  /** The lens it was written through; `practice` is for the lawyer and reaches no client. */
  audience: Exclude<Audience, 'both'> | 'practice';
  subjectTr: string;
  bodyTr: string;
  citations: Citation[];
  /** What it cost and when, so the archive can answer for itself. */
  generatedAt: string;
  model: string;
}

export interface ClientRecord {
  id: string;
  /** The only contact detail held about a client. No name, anywhere. */
  email: string;
  segmentler: Exclude<Audience, 'both'>[];
  /**
   * The profile: closed lists, every one optional, none free text (CLAUDE.md red
   * line #6). Empty narrows nothing - the client is suggested for everything
   * their segment covers - so a firm that never fills it in loses nothing.
   */
  sektorler: Sector[];
  lisanslar: License[];
  /** Topic narrowing. Empty means every topic in the segment. */
  konular: Topic[];
  /** The language their alerts are written in. */
  dil: Language;
  consentTr: string;
  addedAt: string;
  optedOut?: boolean;
}

export interface PublishedChange {
  id: string;
  status: DraftStatus;
  /**
   * `backfill`: published in the thirty days before the firm signed up, and
   * given to it on the first day so the inbox is not empty. Shown with a note,
   * and not counted in the "waiting for you" email.
   */
  origin: 'live' | 'backfill';
  /** When a lawyer approved it; set for the approved examples. */
  approvedAt?: string;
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
  suggestedAudience: DocumentAudience;
  audienceConfidence: number;
  urgency: Urgency;
  topics: Topic[];
  /**
   * Who the instrument names as its addressees - "ödeme kuruluşları", "halka
   * açık ortaklıklar". Empty when it is general, which is most of the time.
   */
  sectors: Sector[];
  licenses: License[];
  /**
   * Concerns no business client but matters to a practising lawyer: procedure,
   * fees, family law. Written up once, for the lawyer, and sent to nobody.
   */
  practiceRelevant: boolean;
  /** Produced with the document. The notification's own content. */
  flash: GeneratedSummary;
  /** Styles already generated for this document, flash included. */
  generated: GeneratedSummary[];
  /** The document as published, in full. */
  fullText: string;
  /**
   * The laws the text cites or amends - what `extractLawReferences` reads out
   * of `fullText` (`watch.test.ts` checks it does).
   */
  lawRefs: { number: number; relation: 'amends' | 'mentions'; nameTr: string | null }[];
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

MADDE 2 — Aynı Yönetmeliğe aşağıdaki geçici maddeler eklenmiştir.

"GEÇİCİ MADDE 4 — (1) Bu maddenin yürürlüğe girdiği tarihten önce kurulmuş olan müşteri ilişkileri bakımından 12 nci maddenin üçüncü fıkrası uygulanmaz. Söz konusu müşteriler için yeniden kimlik tespiti yapılması zorunlu değildir.

GEÇİCİ MADDE 5 — (1) Ödeme hizmeti sağlayıcıları, uzaktan müşteri edinim süreçlerini bu Yönetmeliğin yürürlüğe girdiği tarihten itibaren altı ay içinde 12 nci maddenin üçüncü fıkrasına uygun hâle getirir."

MADDE 3 — Bu Yönetmelik 1/1/2027 tarihinde yürürlüğe girer.

MADDE 4 — Bu Yönetmelik, 6493 sayılı Ödeme ve Menkul Kıymet Mutabakat Sistemleri, Ödeme Hizmetleri ve Elektronik Para Kuruluşları Hakkında Kanuna dayanılarak hazırlanmıştır.

MADDE 5 — Bu Yönetmelik hükümlerini Türkiye Cumhuriyet Merkez Bankası Başkanı yürütür.`;

const KVKK_TEXT = `Kişisel Verileri Koruma Kurulunun 09/09/2026 tarihli ve 2026/1441 sayılı Kararı

Veri Sorumluları Siciline kayıt yükümlülüğüne ilişkin istisna kriterleri, 6698 sayılı Kişisel Verilerin Korunması Kanununun 16 ncı maddesinin ikinci fıkrası uyarınca aşağıdaki şekilde yeniden belirlenmiştir:

a) Yıllık çalışan sayısı 50'den az ve yıllık mali bilanço toplamı 100 milyon Türk Lirasından az olan gerçek veya tüzel kişi veri sorumluları, ana faaliyet konusu özel nitelikli kişisel veri işleme olmamak kaydıyla Sicile kayıt yükümlülüğünden istisna tutulmuştur.

b) İstisna kapsamında olup da sonradan bu kriterleri aşan veri sorumluları, kriterlerin aşıldığı tarihten itibaren otuz gün içinde Sicile kayıt olmak zorundadır.

c) Sicile kayıtlı veri sorumluları, istisna kapsamına girip girmediklerini değerlendirerek Sicil kayıtlarını 31/12/2026 tarihine kadar günceller.

ç) Bu Karar yayımı tarihinde yürürlüğe girer.`;

const ARB_TEXT = `MADDE 1 — 31/12/2025 tarihli ve 33124 sayılı Resmî Gazete'de yayımlanan Arabuluculuk Asgari Ücret Tarifesinin ikinci kısmının birinci bölümünde yer alan tablo, dava şartı olarak arabulucuya başvurulan uyuşmazlıklarda ilk iki saatlik ücret ve taraf sayısına göre belirlenen saat ücretleri bakımından yeniden düzenlenmiştir.

MADDE 2 — Bu Tebliğ ile belirlenen ücretler, bu tarihten sonra başlayan arabuluculuk süreçlerine uygulanır. Bu Tebliğin yürürlüğe girdiği tarihte devam eden arabuluculuk süreçleri, başladıkları tarihte yürürlükte bulunan tarifeye göre tamamlanır.

MADDE 3 — Bu Tebliğ 1/1/2027 tarihinde yürürlüğe girer.

MADDE 4 — Bu Tebliğ, 6325 sayılı Hukuk Uyuşmazlıklarında Arabuluculuk Kanununa dayanılarak hazırlanmıştır.

MADDE 4 — Bu Tebliğ hükümlerini Adalet Bakanı yürütür.`;

const EVL_TEXT = `MADDE 1 — Evlendirme Yönetmeliğinin 16 ncı maddesinin birinci fıkrasına aşağıdaki cümle eklenmiştir.

"Evlenme başvurusunda istenen sağlık raporu, Sağlık Bakanlığının elektronik sisteminden doğrulanabildiği hâllerde ayrıca istenmez."

MADDE 2 — Bu Yönetmelik yayımı tarihinde yürürlüğe girer.

MADDE 3 — Bu Yönetmelik hükümlerini İçişleri Bakanı yürütür.`;

const TC_TEXT = `MADDE 1 — Tıbbi Cihaz Satış, Reklam ve Tanıtım Yönetmeliğinin 20 nci maddesine aşağıdaki fıkra eklenmiştir.

"(4) Satış merkezlerinin sosyal medya hesapları üzerinden yaptığı paylaşımlar da bu Yönetmelikte yer alan reklam ve tanıtım hükümlerine tabidir."

MADDE 2 — Bu Yönetmelik yayımı tarihinde yürürlüğe girer.

MADDE 3 — Bu Yönetmelik hükümlerini Sağlık Bakanı yürütür.`;

const TBK_TEXT = `MADDE 1 — Bu Tebliğin amacı, 11/1/2011 tarihli ve 6098 sayılı Türk Borçlar Kanununun 344 üncü maddesi uyarınca konut ve çatılı işyeri kiralarında kira bedelinin belirlenmesine ilişkin usul ve esasları düzenlemektir.

MADDE 2 — Kira bedelinin belirlenmesinde esas alınacak değişim oranı, Türkiye İstatistik Kurumu tarafından açıklanan tüketici fiyat endeksinin on iki aylık ortalamalara göre değişim oranıdır.

MADDE 3 — İkinci maddede belirtilen oran, kira döneminin başladığı aydan bir önceki ayda açıklanan endeks değeri üzerinden hesaplanır.`;

function flash(
  subjectTr: string,
  bodyTr: string,
  audience: GeneratedSummary['audience'],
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
    origin: 'backfill',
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
    topics: ['banking', 'aml_and_fx'],
    sectors: ['fintech_payments'],
    licenses: ['payment_institution', 'e_money_institution'],
    practiceRelevant: false,
    fullText: RG_33364_TEXT,
    lawRefs: [
      {
        number: 6493,
        relation: 'mentions',
        nameTr:
          'Ödeme ve Menkul Kıymet Mutabakat Sistemleri, Ödeme Hizmetleri ve Elektronik Para Kuruluşları Hakkında Kanun',
      },
    ],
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
    status: 'approved',
    origin: 'live',
    approvedAt: '2026-09-10T16:05:00+03:00',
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
    topics: ['data_protection'],
    sectors: [],
    licenses: [],
    practiceRelevant: false,
    fullText: KVKK_TEXT,
    lawRefs: [{ number: 6698, relation: 'mentions', nameTr: 'Kişisel Verilerin Korunması Kanunu' }],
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
    origin: 'backfill',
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
    topics: ['real_estate'],
    sectors: [],
    licenses: [],
    practiceRelevant: true,
    fullText: TBK_TEXT,
    lawRefs: [{ number: 6098, relation: 'mentions', nameTr: 'Türk Borçlar Kanunu' }],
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
  {
    id: 'd-4',
    status: 'approved',
    origin: 'live',
    approvedAt: '2026-09-11T14:20:00+03:00',
    title: 'Arabuluculuk Asgari Ücret Tarifesinde Değişiklik Yapılmasına Dair Tebliğ',
    sourceNameTr: 'Resmî Gazete',
    sourceDomain: 'resmigazete.gov.tr',
    sourceUrl: 'https://www.resmigazete.gov.tr/eskiler/2026/09/20260911-7.htm',
    officialRef: 'RG 33371',
    publishedAt: '2026-09-11',
    observedAt: '2026-09-11T06:40:00+03:00',
    // Concerns no founder and no fund; concerns every litigator.
    suggestedAudience: 'none',
    audienceConfidence: 93,
    urgency: 'normal',
    topics: ['procedure_and_enforcement'],
    sectors: [],
    licenses: [],
    practiceRelevant: true,
    fullText: ARB_TEXT,
    lawRefs: [{ number: 6325, relation: 'mentions', nameTr: 'Hukuk Uyuşmazlıklarında Arabuluculuk Kanunu' }],
    bodySource: 'published',
    flash: flash(
      'Arabuluculuk ücretleri 1 Ocak 2027’den itibaren artıyor',
      'Dava şartı arabuluculukta ilk iki saatlik ücret ile taraf başına saat ücretleri yükseltildi. Yeni tutarlar 01.01.2027’den sonra başlayan arabuluculuk süreçlerine uygulanır; o tarihte devam eden süreçler eski tarifeyle tamamlanır. Müvekkile yapılacak masraf bilgilendirmelerinde 2027 tutarları esas alınmalı.',
      'practice',
      [
        {
          quote: 'bu tarihten sonra başlayan arabuluculuk süreçlerine uygulanır',
          verified: true,
          reasonTr:
            'Geçiş kuralı. Derdest dosyalarda eski tarifenin mi yenisinin mi uygulanacağını belirleyen cümle; masraf avansı hesabı buna göre yapılır.',
          startOffset: ARB_TEXT.indexOf('bu tarihten sonra başlayan'),
          endOffset:
            ARB_TEXT.indexOf('bu tarihten sonra başlayan') +
            'bu tarihten sonra başlayan arabuluculuk süreçlerine uygulanır'.length,
        },
        {
          quote: 'Bu Tebliğ 1/1/2027 tarihinde yürürlüğe girer',
          verified: true,
          reasonTr: 'Yürürlük tarihi. Takviminize düşen tarih bu.',
          startOffset: ARB_TEXT.indexOf('Bu Tebliğ 1/1/2027'),
          endOffset:
            ARB_TEXT.indexOf('Bu Tebliğ 1/1/2027') + 'Bu Tebliğ 1/1/2027 tarihinde yürürlüğe girer'.length,
        },
      ],
      '2026-09-11T06:43:00+03:00',
    ),
    generated: [],
  },
  {
    // A family-law amendment in a fintech practice's inbox: the kind of item the
    // firm has closed three times this month, which is what the suggestion
    // card in the inbox is about.
    id: 'd-5',
    status: 'pending_review',
    origin: 'live',
    title: 'Evlendirme Yönetmeliğinde Değişiklik Yapılmasına Dair Yönetmelik',
    sourceNameTr: 'Resmî Gazete',
    sourceDomain: 'resmigazete.gov.tr',
    sourceUrl: 'https://www.resmigazete.gov.tr/eskiler/2026/09/20260912-3.htm',
    officialRef: 'RG 33372',
    publishedAt: '2026-09-12',
    observedAt: '2026-09-12T06:38:00+03:00',
    suggestedAudience: 'none',
    audienceConfidence: 91,
    urgency: 'normal',
    topics: ['family_and_inheritance'],
    sectors: [],
    licenses: [],
    practiceRelevant: true,
    fullText: EVL_TEXT,
    lawRefs: [],
    bodySource: 'published',
    flash: flash(
      'Evlenme başvurusunda sağlık raporu e-sistemden doğrulanabilecek',
      'Sağlık raporu Sağlık Bakanlığının elektronik sisteminden doğrulanabiliyorsa evlenme başvurusunda ayrıca istenmeyecek. Değişiklik yayımı tarihinde yürürlüğe girdi.',
      'practice',
      [
        {
          quote: 'elektronik sisteminden doğrulanabildiği hâllerde ayrıca istenmez',
          verified: true,
          reasonTr: 'Değişikliğin tamamı bu cümlede: rapor kalkmıyor, doğrulanabiliyorsa ayrıca istenmiyor.',
          startOffset: EVL_TEXT.indexOf('elektronik sisteminden doğrulanabildiği'),
          endOffset:
            EVL_TEXT.indexOf('elektronik sisteminden doğrulanabildiği') +
            'elektronik sisteminden doğrulanabildiği hâllerde ayrıca istenmez'.length,
        },
      ],
      '2026-09-12T06:41:00+03:00',
    ),
    generated: [],
  },
  {
    // Moved aside by the firm's own rule (health, accepted in August): still here,
    // in the low-priority tab, and not counted in the notification email.
    id: 'd-6',
    status: 'pending_review',
    origin: 'live',
    title: 'Tıbbi Cihaz Satış, Reklam ve Tanıtım Yönetmeliğinde Değişiklik Yapılmasına Dair Yönetmelik',
    sourceNameTr: 'Resmî Gazete',
    sourceDomain: 'resmigazete.gov.tr',
    sourceUrl: 'https://www.resmigazete.gov.tr/eskiler/2026/09/20260913-4.htm',
    officialRef: 'RG 33373',
    publishedAt: '2026-09-13',
    observedAt: '2026-09-13T06:44:00+03:00',
    suggestedAudience: 'entrepreneur',
    audienceConfidence: 72,
    urgency: 'normal',
    topics: ['health'],
    sectors: [],
    licenses: [],
    practiceRelevant: false,
    fullText: TC_TEXT,
    lawRefs: [],
    bodySource: 'published',
    flash: flash(
      'Tıbbi cihaz tanıtım kuralları sosyal medyayı da kapsıyor',
      'Satış merkezlerinin sosyal medya hesaplarından yaptığı paylaşımlar da yönetmeliğin reklam ve tanıtım hükümlerine tabi. Değişiklik yayımı tarihinde yürürlüğe girdi.',
      'entrepreneur',
      [
        {
          quote: 'sosyal medya hesapları üzerinden yaptığı paylaşımlar da',
          verified: true,
          reasonTr: 'Kapsamı genişleten ifade: sosyal medya paylaşımı artık ayrı bir alan değil.',
          startOffset: TC_TEXT.indexOf('sosyal medya hesapları'),
          endOffset:
            TC_TEXT.indexOf('sosyal medya hesapları') + 'sosyal medya hesapları üzerinden yaptığı paylaşımlar da'.length,
        },
      ],
      '2026-09-13T06:47:00+03:00',
    ),
    generated: [],
  },
];

/**
 * The laws the example firm follows: its payments and financial-crime practice
 * (6493, 5549) and data protection (6698). `GET /mevzuat/takip` when wired.
 */
export const WATCHED_LAWS: number[] = [5549, 6493, 6698];

/**
 * "Now" for the stand-in panel, the same day the calendar counts from - so the
 * thirty-day window below holds whatever the viewer's clock says.
 */
export const STAND_IN_NOW = '2026-09-14T12:00:00+03:00';

/**
 * The firm's rules: one accepted in August (health - it closed four such items
 * in a fortnight), which is why d-6 waits in the low-priority tab.
 */
export const RELEVANCE_RULES: RelevanceRule[] = [
  { id: 'r-1', kind: 'topic', topic: 'health', sourceNameTr: null, state: 'active', decidedAt: '2026-08-27T10:05:00+03:00' },
];

/**
 * The firm's decisions over the last thirty days, as `relevanceSuggestions`
 * reads them from its drafts. Three family-law items closed as "not ours" and
 * none approved is the suggestion the inbox shows; two tax summaries closed as
 * wrong teach nothing, and tax is approved regularly anyway.
 */
export const DECISIONS: Decision[] = [
  { topics: ['family_and_inheritance'], sourceNameTr: 'Resmî Gazete', outcome: 'discarded', reason: 'konu_ilgisiz', at: '2026-08-21T09:10:00+03:00' },
  { topics: ['family_and_inheritance'], sourceNameTr: 'Resmî Gazete', outcome: 'discarded', reason: 'konu_ilgisiz', at: '2026-09-01T08:52:00+03:00' },
  { topics: ['family_and_inheritance', 'procedure_and_enforcement'], sourceNameTr: 'Resmî Gazete', outcome: 'discarded', reason: 'onemsiz', at: '2026-09-08T10:31:00+03:00' },
  { topics: ['tax'], sourceNameTr: 'Gelir İdaresi Başkanlığı', outcome: 'discarded', reason: 'ozet_hatali', at: '2026-09-03T11:02:00+03:00' },
  { topics: ['tax'], sourceNameTr: 'Gelir İdaresi Başkanlığı', outcome: 'discarded', reason: 'ozet_hatali', at: '2026-09-05T09:40:00+03:00' },
  { topics: ['tax'], sourceNameTr: 'Gelir İdaresi Başkanlığı', outcome: 'approved', at: '2026-09-09T14:20:00+03:00' },
  { topics: ['banking', 'aml_and_fx'], sourceNameTr: 'Resmî Gazete', outcome: 'approved', at: '2026-09-04T09:15:00+03:00' },
  { topics: ['data_protection'], sourceNameTr: 'Kişisel Verileri Koruma Kurumu', outcome: 'approved', at: '2026-09-10T16:05:00+03:00' },
  { topics: ['procedure_and_enforcement'], sourceNameTr: 'Resmî Gazete', outcome: 'approved', at: '2026-09-02T08:30:00+03:00' },
];

/**
 * Nine clients, profiled the way a firm with a fintech practice would profile
 * them - and one left blank, because most firms will not fill every profile in
 * on the first day and the product has to work for that client too.
 */
export const CLIENTS: ClientRecord[] = [
  { id: 'c-1', email: 'aylin@ornekfintek.com', segmentler: ['investor'], sektorler: ['fintech_payments'], lisanslar: ['payment_institution'], konular: [], dil: 'tr', consentTr: 'Mevcut müvekkil', addedAt: '2026-06-14' },
  { id: 'c-2', email: 'kerem@ornekodeme.com', segmentler: ['investor'], sektorler: ['fintech_payments'], lisanslar: ['e_money_institution'], konular: [], dil: 'en', consentTr: 'Yazılı onay', addedAt: '2026-06-14' },
  { id: 'c-3', email: 'selin@ornekpay.com', segmentler: ['investor', 'entrepreneur'], sektorler: ['fintech_payments'], lisanslar: [], konular: [], dil: 'tr', consentTr: 'Mevcut müvekkil', addedAt: '2026-07-02' },
  { id: 'c-4', email: 'mert@ornekbank.com', segmentler: ['investor'], sektorler: ['banking_finance'], lisanslar: ['bank'], konular: [], dil: 'tr', consentTr: 'İYS', addedAt: '2026-07-19' },
  { id: 'c-5', email: 'ece@ornekyazilim.com', segmentler: ['entrepreneur'], sektorler: ['telecom_it'], lisanslar: ['technopark_rnd'], konular: [], dil: 'tr', consentTr: 'Web formu', addedAt: '2026-08-03' },
  { id: 'c-6', email: 'baris@ornekticaret.com', segmentler: ['entrepreneur'], sektorler: ['ecommerce_retail'], lisanslar: ['ecommerce_intermediary'], konular: ['consumer', 'it_and_telecom', 'data_protection'], dil: 'tr', consentTr: 'Mevcut müvekkil', addedAt: '2026-08-11' },
  { id: 'c-7', email: 'nihan@ornekgayrimenkul.com', segmentler: ['entrepreneur'], sektorler: [], lisanslar: [], konular: [], dil: 'tr', consentTr: 'Yazılı onay', addedAt: '2026-08-22' },
  { id: 'c-8', email: 'info@ornekinsaat.com', segmentler: ['entrepreneur'], sektorler: ['construction_real_estate'], lisanslar: ['public_contractor'], konular: ['public_procurement', 'real_estate', 'labour'], dil: 'tr', consentTr: 'Web formu', addedAt: '2026-09-01' },
  { id: 'c-9', email: 'deniz@ornekmagaza.com', segmentler: ['entrepreneur'], sektorler: ['ecommerce_retail'], lisanslar: [], konular: [], dil: 'tr', consentTr: 'Mevcut müvekkil', addedAt: '2026-05-30', optedOut: true },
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

/**
 * The legal texts.
 *
 * `GET /ben` answers `bekleyenMetinler` and `GET /yasal/kabuller` the register
 * - both wired since 2026-09-27 (PanelContext.tsx). What is left here is the
 * shape and the display labels, shared by the gate, the DPA dialog and the
 * settings screen's register.
 */
export type LegalDocumentKey = 'kvkk_aydinlatma' | 'kullanim_kosullari' | 'veri_isleme_sozlesmesi';

export interface LegalAcceptance {
  document: LegalDocumentKey;
  titleTr: string;
  version: string;
  href: string;
  acceptedAt: string;
  byUsername: string;
}

export const LEGAL_VERSION = '2026-09-28';

export const LEGAL_TITLES: Record<LegalDocumentKey, string> = {
  kvkk_aydinlatma: 'KVKK Aydınlatma Metni',
  kullanim_kosullari: 'Kullanım Koşulları',
  veri_isleme_sozlesmesi: 'Veri İşleyen Sözleşmesi',
};

export const LEGAL_HREFS: Record<LegalDocumentKey, string> = {
  kvkk_aydinlatma: '/yasal/kvkk-aydinlatma',
  kullanim_kosullari: '/yasal/kullanim-kosullari',
  veri_isleme_sozlesmesi: '/yasal/veri-isleme-sozlesmesi',
};

export const LEGAL_ACCEPTANCES: readonly LegalAcceptance[] = [
  {
    document: 'veri_isleme_sozlesmesi',
    titleTr: LEGAL_TITLES.veri_isleme_sozlesmesi,
    version: LEGAL_VERSION,
    href: LEGAL_HREFS.veri_isleme_sozlesmesi,
    acceptedAt: '2026-09-10T09:12:00+03:00',
    byUsername: 'talha',
  },
];

/** The three roles `GET /ben` and every membership row use. */
export type MembershipRoleKey = 'owner' | 'lawyer' | 'assistant';

/** The Turkish label for a role, wherever one is shown - one mapping, not six. */
export function roleLabelTr(role: MembershipRoleKey): 'Yönetici' | 'Hukukçu' | 'Asistan' {
  return role === 'owner' ? 'Yönetici' : role === 'lawyer' ? 'Hukukçu' : 'Asistan';
}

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

/** The classifier's read of a document, including the one that reaches no client. */
export const DOCUMENT_AUDIENCE_LABEL: Record<DocumentAudience, string> = {
  ...AUDIENCE_LABEL,
  none: 'Avukat için',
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
  discarded: 'Kapatıldı',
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
