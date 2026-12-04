/**
 * Stand-in data for the working panel, shaped exactly like the API's replies.
 *
 * The panel is built against these types rather than against whatever was
 * convenient to render, so wiring it to `/taslaklar` and `/muvekkiller` is a
 * fetch swap and not a rewrite. Field names follow the API's Turkish route
 * vocabulary and the database's column meanings - `onayBekleyen`, `segmentler`,
 * `alintilar` - for the same reason.
 *
 * Nothing here invents a capability. Every field below is one the backend
 * already produces.
 */

export type DraftStatus = 'pending_review' | 'edited' | 'approved' | 'sent' | 'discarded';
export type Audience = 'entrepreneur' | 'investor' | 'both';
export type Urgency = 'critical' | 'normal' | 'low';

export interface Citation {
  quote: string;
  verified: boolean;
}

export interface DraftSummaryVariant {
  style: string;
  styleNameTr: string;
  subjectTr: string;
  bodyTr: string;
}

export interface DraftRecipient {
  id: string;
  /** Shown initials-only in lists; the address appears on the detail screen. */
  fullName: string | null;
  email: string;
  segmentler: Audience[];
  /** `suggested` by fan-out, or added/removed by the lawyer. */
  selection: 'suggested' | 'added_by_lawyer' | 'removed_by_lawyer';
}

export interface Draft {
  id: string;
  status: DraftStatus;
  title: string;
  sourceNameTr: string;
  sourceDomain: string;
  officialRef: string;
  publishedAt: string;
  observedAt: string;
  audience: Audience;
  urgency: Urgency;
  topics: string[];
  summaries: DraftSummaryVariant[];
  citations: Citation[];
  recipients: DraftRecipient[];
  /** Raw source text, one click away. Truncated here. */
  rawExcerpt: string;
}

export const DRAFTS: Draft[] = [
  {
    id: 'd-1',
    status: 'pending_review',
    title: 'Ödeme Hizmetleri ve Elektronik Para İhracı Yönetmeliğinde Değişiklik Yapılmasına Dair Yönetmelik',
    sourceNameTr: 'Resmî Gazete',
    sourceDomain: 'resmigazete.gov.tr',
    officialRef: 'RG 33364',
    publishedAt: '2026-09-04',
    observedAt: '2026-09-04T06:12:00+03:00',
    audience: 'investor',
    urgency: 'critical',
    topics: ['ödeme sistemleri', 'uyum'],
    summaries: [
      {
        style: 'flash',
        styleNameTr: 'Flaş Bülten',
        subjectTr: 'Uzaktan kimlik tespitinde canlılık doğrulaması zorunlu',
        bodyTr:
          'Uzaktan kimlik tespitinde canlılık doğrulaması zorunlu hâle geldi. Ödeme kuruluşları ve elektronik para kuruluşları için geçiş süresi 01.01.2027. Mevcut sözleşmelerin yenilenmesi gerekmiyor; yeni müşteri kabul akışları güncellenmeli.',
      },
      {
        style: 'executive',
        styleNameTr: 'Yönetici Özeti',
        subjectTr: 'Ödeme kuruluşlarında kimlik tespiti: ne değişti, ne yapmalı',
        bodyTr:
          'Değişiklik, uzaktan müşteri kabulünde görüntülü görüşmeye ek olarak canlılık doğrulamasını zorunlu kılıyor. Uygulama 01.01.2027’de başlıyor ve yalnızca yeni müşteri kabul akışlarını kapsıyor — mevcut müşterilerin yeniden doğrulanması istenmiyor.\n\nPratik etki, teknik altyapıda: mevcut görüntülü görüşme çözümünüz canlılık tespiti içermiyorsa tedarikçi görüşmesi gerekiyor. Uyum takvimi yayım tarihinden itibaren işliyor.',
      },
      {
        style: 'client_letter',
        styleNameTr: 'Müvekkile Mektup',
        subjectTr: 'Ödeme kuruluşlarını ilgilendiren yönetmelik değişikliği',
        bodyTr:
          'Sayın …,\n\n4 Eylül 2026 tarihli Resmî Gazete’de yayımlanan değişiklikle, uzaktan müşteri kabulünde canlılık doğrulaması zorunlu hâle getirilmiştir. Düzenleme 1 Ocak 2027’de yürürlüğe girecek olup yalnızca yeni müşteri kabul süreçlerini kapsamaktadır.\n\nMevcut müşterilerinizin yeniden doğrulanması gerekmemektedir. Kimlik tespiti akışınızın güncellenmesi için teknik tedarikçinizle görüşmenizi öneririz.\n\nSaygılarımızla,',
      },
    ],
    citations: [
      { quote: 'canlılık doğrulaması', verified: true },
      { quote: '1/1/2027 tarihinde yürürlüğe girer', verified: true },
    ],
    recipients: [
      { id: 'r-1', fullName: 'Aylin Demir', email: 'aylin@ornekfintek.com', segmentler: ['investor'], selection: 'suggested' },
      { id: 'r-2', fullName: 'Kerem Yıldız', email: 'kerem@ornekodeme.com', segmentler: ['investor'], selection: 'suggested' },
      { id: 'r-3', fullName: 'Selin Arda', email: 'selin@ornekpay.com', segmentler: ['investor', 'entrepreneur'], selection: 'suggested' },
      { id: 'r-4', fullName: 'Mert Kaya', email: 'mert@ornekbank.com', segmentler: ['investor'], selection: 'suggested' },
    ],
    rawExcerpt:
      'MADDE 1 — 1/12/2021 tarihli ve 31676 sayılı Resmî Gazete’de yayımlanan Ödeme Hizmetleri ve Elektronik Para İhracı ile Ödeme Hizmeti Sağlayıcıları Hakkında Yönetmeliğin 12 nci maddesinin üçüncü fıkrasına aşağıdaki cümle eklenmiştir…',
  },
  {
    id: 'd-2',
    status: 'pending_review',
    title: 'Kişisel Verilerin Korunması Kanunu Uyarınca Veri Sorumlusu Siciline Kayıt Yükümlülüğüne İlişkin Kurul Kararı',
    sourceNameTr: 'Mevzuat Bilgi Sistemi',
    sourceDomain: 'mevzuat.gov.tr',
    officialRef: 'Karar 2026/1441',
    publishedAt: '2026-09-09',
    observedAt: '2026-09-09T09:41:00+03:00',
    audience: 'both',
    urgency: 'normal',
    topics: ['kvkk', 'uyum'],
    summaries: [
      {
        style: 'flash',
        styleNameTr: 'Flaş Bülten',
        subjectTr: 'VERBİS kayıt eşiği yeniden belirlendi',
        bodyTr:
          'Sicile kayıt yükümlülüğünün kapsamı, yıllık çalışan sayısı ve mali bilanço eşiklerine göre yeniden belirlendi. Eşiğin altındaki veri sorumluları için istisna sürüyor.',
      },
      {
        style: 'action_list',
        styleNameTr: 'Aksiyon Listesi',
        subjectTr: 'VERBİS: yapılacaklar',
        bodyTr:
          '☐ Çalışan sayısı ve bilanço verileriyle eşik kontrolü yapılsın — Mali İşler\n☐ Eşik aşılıyorsa sicil kaydı açılsın — Uyum\n☐ İrtibat kişisi atansın ve KEP adresi doğrulansın — İK',
      },
    ],
    citations: [{ quote: 'yıllık çalışan sayısı', verified: true }],
    recipients: [
      { id: 'r-5', fullName: 'Ece Tunç', email: 'ece@ornekyazilim.com', segmentler: ['entrepreneur'], selection: 'suggested' },
      { id: 'r-6', fullName: 'Barış Ok', email: 'baris@ornekticaret.com', segmentler: ['entrepreneur'], selection: 'suggested' },
      { id: 'r-3', fullName: 'Selin Arda', email: 'selin@ornekpay.com', segmentler: ['investor', 'entrepreneur'], selection: 'suggested' },
    ],
    rawExcerpt:
      'Kurulun 09/09/2026 tarihli ve 2026/1441 sayılı Kararı ile Veri Sorumluları Siciline kayıt yükümlülüğüne ilişkin istisna kriterleri…',
  },
  {
    id: 'd-3',
    status: 'edited',
    title: 'Türk Borçlar Kanunu Kapsamında Kira Bedelinin Belirlenmesine İlişkin Tebliğ',
    sourceNameTr: 'Resmî Gazete',
    sourceDomain: 'resmigazete.gov.tr',
    officialRef: 'RG 33361',
    publishedAt: '2026-09-02',
    observedAt: '2026-09-02T07:03:00+03:00',
    audience: 'entrepreneur',
    urgency: 'normal',
    topics: ['kira', 'borçlar hukuku'],
    summaries: [
      {
        style: 'before_after',
        styleNameTr: 'Önce / Sonra',
        subjectTr: 'Kira artış tavanında hesaplama yöntemi',
        bodyTr:
          'Eski: “bir önceki kira yılına ait tüketici fiyat endeksindeki on iki aylık ortalamalara göre değişim oranı”\n\nYeni: aynı ibare korunmuş; hesaplamanın hangi endeks serisine göre yapılacağı açıklığa kavuşturulmuştur.',
      },
    ],
    citations: [{ quote: 'on iki aylık ortalamalara göre değişim oranı', verified: true }],
    recipients: [
      { id: 'r-7', fullName: 'Nihan Sarı', email: 'nihan@ornekgayrimenkul.com', segmentler: ['entrepreneur'], selection: 'suggested' },
      { id: 'r-8', fullName: null, email: 'info@ornekinsaat.com', segmentler: ['entrepreneur'], selection: 'added_by_lawyer' },
    ],
    rawExcerpt: 'MADDE 1 — Bu Tebliğin amacı, 11/1/2011 tarihli ve 6098 sayılı Türk Borçlar Kanununun 344 üncü maddesi…',
  },
  {
    id: 'd-4',
    status: 'approved',
    title: 'Elektronik Ticarette Hizmet Sağlayıcı ve Aracı Hizmet Sağlayıcılar Hakkında Yönetmelikte Değişiklik',
    sourceNameTr: 'Resmî Gazete',
    sourceDomain: 'resmigazete.gov.tr',
    officialRef: 'RG 33358',
    publishedAt: '2026-08-30',
    observedAt: '2026-08-30T06:20:00+03:00',
    audience: 'entrepreneur',
    urgency: 'low',
    topics: ['e-ticaret'],
    summaries: [
      {
        style: 'executive',
        styleNameTr: 'Yönetici Özeti',
        subjectTr: 'E-ticarette bilgilendirme yükümlülükleri genişledi',
        bodyTr: 'Aracı hizmet sağlayıcıların bilgilendirme yükümlülüğü, kampanya koşullarının sunumunu da kapsayacak biçimde genişletildi.',
      },
    ],
    citations: [{ quote: 'kampanya koşulları', verified: true }],
    recipients: [
      { id: 'r-9', fullName: 'Deniz Akın', email: 'deniz@ornekmagaza.com', segmentler: ['entrepreneur'], selection: 'suggested' },
    ],
    rawExcerpt: 'MADDE 1 — …',
  },
];

export const ORG = {
  nameTr: 'Örnek Hukuk Bürosu',
  planTr: 'Büro',
  /** Trial state, exactly as `subscriptions.status = 'trialing'` would report it. */
  trialDaysLeft: 3,
  seatsUsed: 3,
  seatsTotal: 6,
} as const;

export const CURRENT_USER = {
  fullName: 'Av. Talha Kılıç',
  email: 'talha@ornekhukuk.com',
  roleTr: 'Yönetici',
} as const;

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
  pending_review: 'Onay bekliyor',
  edited: 'Düzenlendi',
  approved: 'Onaylandı',
  sent: 'Gönderildi',
  discarded: 'Reddedildi',
};
