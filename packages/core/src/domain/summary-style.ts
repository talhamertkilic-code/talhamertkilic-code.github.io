import { z } from 'zod';

/**
 * The eight summary styles (design §6.1). A single Claude call produces every
 * style requested for a document; the style shown to a given recipient is chosen
 * per firm and per audience segment.
 */
export const summaryStyleSchema = z.enum([
  'flash',        // 60-90 words: what happened / who it touches / when it binds
  'executive',    // 200-300 words: context, change, practical effect, action
  'action_list',  // checklist items, each with an owner and a deadline
  'before_after', // old provision vs new provision, side by side
  'risk_card',    // sanction exposure, fine range, compliance timeline
  'client_letter',// ready-to-send prose, jargon stripped
  'faq',          // 3-5 questions a client actually asks
  'technical',    // lawyer-to-lawyer: article numbers, citation chain
]);
export type SummaryStyle = z.infer<typeof summaryStyleSchema>;

export const SUMMARY_STYLE_LABELS_TR: Record<SummaryStyle, string> = {
  flash: 'Flaş Bülten',
  executive: 'Yönetici Özeti',
  action_list: 'Aksiyon Listesi',
  before_after: 'Önce/Sonra',
  risk_card: 'Risk & Yaptırım Kartı',
  client_letter: 'Müvekkile Mektup',
  faq: 'Soru-Cevap',
  technical: 'Teknik Şerh',
};

/** Style used when a firm has expressed no preference. */
export const DEFAULT_SUMMARY_STYLE: SummaryStyle = 'executive';
