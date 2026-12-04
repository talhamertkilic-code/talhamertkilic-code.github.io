import { z } from 'zod';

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
  topics: z.array(
    z.enum([
      'tax', 'capital_markets', 'banking', 'data_protection', 'competition',
      'labour', 'intellectual_property', 'incentives_and_grants', 'foreign_trade',
      'energy', 'insurance', 'public_procurement', 'aml_and_fx', 'corporate',
    ]),
  ),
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
  return classification.audience === 'none' && classification.confidence >= MIN_CONFIDENCE_TO_DROP;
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
