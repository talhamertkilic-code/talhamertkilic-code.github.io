import { z } from 'zod';
import {
  LICENSES,
  LICENSE_LABELS_TR,
  SECTORS,
  SECTOR_LABELS_TR,
  TOPIC_LABELS_TR,
  licenseSchema,
  sectorSchema,
  topicSchema,
} from '@mr/core';

/**
 * Classification: does this document concern anyone we serve, and how urgently?
 *
 * It runs on every document, before the expensive step, and its main job is to
 * say "no". Most of what the Official Gazette prints on a given day - appointments,
 * tender notices - concerns nobody here, and dropping those before summarisation
 * is what keeps the model bill proportional to the news rather than to the volume.
 *
 * Deliberately provider-agnostic. The classifier sees only public legislation, no
 * personal data, which makes it the one place in this system where a second
 * provider adds a sub-processor without adding a personal-data transfer.
 */

export const classificationSchema = z.object({
  /**
   * `none` is the point of this step. A document that concerns nobody is dropped
   * here and never reaches the summariser.
   */
  audience: z.enum(['entrepreneur', 'investor', 'both', 'none']),
  topics: z.array(topicSchema),
  /**
   * The sectors the instrument is addressed to - empty when it is general. Only
   * a document that names its addressees narrows who is suggested, so an empty
   * list is the safe answer and the common one.
   */
  sectors: z.array(sectorSchema),
  /** The regulated statuses it is addressed to ("ödeme kuruluşları"). Empty when general. */
  licenses: z.array(licenseSchema),
  /**
   * Does a practising lawyer need to know this, whoever the clients are?
   *
   * The audience split is about business clients, and a change to civil
   * procedure, court fees or family law concerns neither founders nor funds -
   * so it came back `none` and was dropped, and a litigator never heard about
   * the rules of their own cases. This keeps those documents, for the lawyer's
   * inbox only: `none` still reaches no client.
   */
  practiceRelevant: z.boolean(),
  urgency: z.enum(['critical', 'high', 'normal', 'info']),
  /** ISO date when the obligation starts to bind, if the text states one. */
  effectiveFrom: z.string().nullable(),
  /** 0-100. Low confidence is surfaced for human triage rather than dropped. */
  confidence: z.number().int().min(0).max(100),
  /**
   * Explanatory text, not data anything depends on. Truncated rather than
   * rejected: a model being expansive here must never cost us a document.
   */
  reasonTr: z.string().transform((v) => (v.length > 600 ? `${v.slice(0, 597)}...` : v)),
});
export type Classification = z.infer<typeof classificationSchema>;

/**
 * Below this, we do not trust a `none` verdict.
 *
 * The asymmetry is deliberate. Wrongly dropping a document means a client never
 * hears about a rule that binds them - silent, and the worst failure this system
 * has. Wrongly keeping one costs a few cents and a moment of a lawyer's time.
 */
export const MIN_CONFIDENCE_TO_DROP = 70;

export function shouldDrop(classification: Classification): boolean {
  return (
    classification.audience === 'none' &&
    !classification.practiceRelevant &&
    classification.confidence >= MIN_CONFIDENCE_TO_DROP
  );
}

/**
 * The lenses a document is summarised through.
 *
 * Business clients read through the entrepreneur and investor lenses; a document
 * that concerns neither but matters to legal practice is written up once, for the
 * lawyer. Empty only for a document that is being dropped anyway.
 */
export function summaryLensesFor(
  classification: Pick<Classification, 'audience' | 'practiceRelevant'>,
): ('entrepreneur' | 'investor' | 'practice')[] {
  if (classification.audience === 'both') return ['entrepreneur', 'investor'];
  if (classification.audience === 'entrepreneur' || classification.audience === 'investor') {
    return [classification.audience];
  }
  return classification.practiceRelevant ? ['practice'] : [];
}

/** Low-confidence documents are kept and flagged rather than silently discarded. */
export function needsHumanTriage(classification: Classification): boolean {
  return classification.confidence < MIN_CONFIDENCE_TO_DROP;
}

export const CLASSIFIER_SYSTEM_PROMPT_TR = [
  'Türkiye mevzuatını takip eden bir hukuk bürosu için belge sınıflandırıyorsun.',
  'Büronun müvekkilleri iki gruba ayrılıyor: GİRİŞİMCİLER (şirket sahipleri) ve',
  'YATIRIMCILAR (fonlar, melek yatırımcılar).',
  '',
  'Görevin: bu belge bu iki gruptan birini gerçekten ilgilendiriyor mu?',
  '',
  'audience değerleri:',
  '- entrepreneur: sadece girişimciyi ilgilendiriyor',
  '- investor: sadece yatırımcıyı ilgilendiriyor',
  '- both: ikisini de',
  '- none: hiçbirini ilgilendirmiyor',
  '',
  'none örnekleri (Resmî Gazete hacminin çoğu bunlardır):',
  '- Atama, görevden alma, kadro kararları',
  '- İhale ve artırma ilanları',
  '- Kamulaştırma ilanları',
  '- Belirli bir kişiye/kuruma özgü, genel kural koymayan kararlar',
  '- Tek bir taşınmaza ilişkin imar kararları',
  '',
  'İlgilendiren örnekleri:',
  '- Vergi, sermaye piyasası, bankacılık, rekabet, veri koruma düzenlemeleri',
  '- İş hukuku, asgari ücret, prim değişiklikleri',
  '- Teşvik, destek, hibe çağrıları',
  '- Şirketler hukuku, pay devri, kuruluş şartları',
  '',
  'urgency:',
  '- critical: kısa uyum takvimi var veya derhal yürürlüğe giriyor',
  '- high: yakın zamanda yükümlülük doğuruyor',
  '- normal: rutin düzenleme',
  '- info: dolaylı ilgili, bilgi amaçlı',
  '',
  'practiceRelevant: bu belgeyi müvekkilleri kim olursa olsun bir AVUKATIN kendi',
  'mesleki takibi için bilmesi gerekiyor mu? true örnekleri: yargılama usulü, icra ve',
  'iflas, harç ve avukatlık ücret tarifeleri, arabuluculuk, ceza ve ceza muhakemesi,',
  'aile ve miras hukuku, kira ve tapu, tüketici hukuku, idari yargı, yüksek mahkeme',
  'kararları. Atama, ihale ilanı, tek bir kişiye/taşınmaza ilişkin karar: false.',
  'audience none olsa bile practiceRelevant true olabilir; o belge yalnızca avukata',
  'gösterilir, hiçbir müvekkile gitmez.',
  '',
  'sectors: belge BELİRLİ sektörlere yöneliyorsa onları seç; herkesi ilgilendiren genel',
  'bir düzenlemeyse (ör. tüm şirketler için vergi) BOŞ bırak. Emin değilsen boş bırak:',
  'boş liste kimseyi elemez, yanlış etiket ilgili müvekkili dışarıda bırakır.',
  ...SECTORS.map((key) => `- ${key}: ${SECTOR_LABELS_TR[key]}`),
  '',
  'licenses: belge yalnızca belirli bir lisans/statü sahiplerine hitap ediyorsa seç',
  '(ör. "elektronik para kuruluşları", "halka açık ortaklıklar"). Genel düzenlemede BOŞ.',
  ...LICENSES.map((key) => `- ${key}: ${LICENSE_LABELS_TR[key]}`),
  '',
  'topics: belgenin konuları (birden fazla olabilir).',
  ...topicSchema.options.map((key) => `- ${key}: ${TOPIC_LABELS_TR[key]}`),
  '',
  'confidence: ne kadar eminsin (0-100).',
  'ÖNEMLİ: emin değilsen düşük confidence ver. Yanlışlıkla "none" demek,',
  'müvekkilin kendisini bağlayan bir kuraldan hiç haberdar olmaması demektir.',
  'Şüphedeysen ilgili say ve düşük confidence ver.',
].join('\n');

export function buildClassifierUserPrompt(input: {
  sourceNameTr: string;
  title: string;
  docType: string | null;
  bodyText: string;
}): string {
  // Classification needs the opening of a document, not all of it: the nature of
  // an instrument is clear from its heading and first articles, and sending the
  // whole text would multiply the cost of the cheap step for no gain.
  const excerpt = input.bodyText.slice(0, 4000);
  return [
    `KAYNAK: ${input.sourceNameTr}`,
    `TÜR: ${input.docType ?? 'belirsiz'}`,
    `BAŞLIK: ${input.title}`,
    '',
    'METİN:',
    '---',
    excerpt,
    '---',
  ].join('\n');
}

/**
 * Provider-agnostic classifier.
 *
 * The pipeline depends on this interface, not on a vendor. Switching providers -
 * or falling back to a second one during an outage - is a configuration change,
 * not a rewrite.
 */
export interface Classifier {
  readonly name: string;
  classify(input: {
    sourceNameTr: string;
    title: string;
    docType: string | null;
    bodyText: string;
  }): Promise<{ classification: Classification; usage: { inputTokens: number; outputTokens: number } }>;
}

/** Rates in USD per million tokens, for cost accounting. */
export const CLASSIFIER_RATES: Record<string, { input: number; output: number }> = {
  'gpt-5.6-luna': { input: 0.2, output: 1.2 },
  'claude-haiku-4-5': { input: 1, output: 5 },
};

export function estimateClassifyCostUsd(
  model: string,
  usage: { inputTokens: number; outputTokens: number },
): number {
  const rate = CLASSIFIER_RATES[model];
  if (!rate) return 0;
  return (usage.inputTokens * rate.input + usage.outputTokens * rate.output) / 1_000_000;
}
