import type Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod';
import { lensInstructionsTr, type Audience } from './prompts/audience-lens.js';
import { verifyAll, unsupportedFacts, type Citation } from './citations.js';
import { EFFORT, cachedSystem, readUsage, wasRefused, type TokenUsage } from './client.js';

/**
 * Summarisation.
 *
 * One call produces every style requested for one document and one audience.
 * Doing it per style would multiply the cost of reading the document, which is
 * most of the input, for no gain - the model has already understood the text.
 */

export const summaryStyleSchema = z.enum([
  'flash', 'executive', 'action_list', 'before_after',
  'risk_card', 'client_letter', 'faq', 'technical',
]);
export type SummaryStyle = z.infer<typeof summaryStyleSchema>;

/** What the model must return. Enforced by structured outputs, then re-validated. */
export const summaryOutputSchema = z.object({
  /** True when the lens found nothing for this reader; the rest is then empty. */
  notRelevant: z.boolean(),
  /** Why, in Turkish, when notRelevant. Helps tune the classifier. */
  notRelevantReasonTr: z.string().optional(),
  summaries: z.array(
    z.object({
      style: summaryStyleSchema,
      subjectTr: z.string().min(5).max(200),
      bodyTr: z.string().min(20),
    }),
  ),
  /** Verbatim quotes from the source supporting the claims above. */
  citations: z.array(z.object({ quote: z.string() })),
});
export type SummaryOutput = z.infer<typeof summaryOutputSchema>;

const STYLE_SPECS_TR: Record<SummaryStyle, string> = {
  flash: 'Flaş Bülten (60-90 kelime): ne oldu, kime dokunuyor, ne zaman yürürlükte. Telefonda tek bakışta okunur.',
  executive: 'Yönetici Özeti (200-300 kelime): bağlam, değişen ne, pratik etki, önerilen aksiyon.',
  action_list: 'Aksiyon Listesi: madde madde "şunu yap" cümleleri; her maddede sorumlu ve son tarih varsa yazılır.',
  before_after: 'Önce/Sonra: eski hüküm ve yeni hüküm karşılaştırması. Değişen ibare aynen alıntılanır.',
  risk_card: 'Risk & Yaptırım Kartı: ihlalde ne olur, idari para cezası aralığı, uyum takvimi.',
  client_letter: 'Müvekkile Mektup: doğrudan gönderilebilecek, hukuki jargonu azaltılmış, nazik e-posta metni.',
  faq: 'Soru-Cevap: müvekkilin gerçekten soracağı 3-5 soru ve kısa cevapları.',
  technical: 'Teknik Şerh: hukukçudan hukukçuya. Madde numaraları, atıf zinciri, geçiş hükümleri.',
};

/**
 * The stable half of the prompt.
 *
 * Identical for every document, so it sits behind a cache breakpoint and is read
 * at roughly a tenth of the price after the first call. Anything that varies per
 * document must stay out of here or the cache never hits.
 */
export function buildSystemPrompt(audience: Audience, styles: readonly SummaryStyle[]): string {
  return [
    'Türkiye mevzuatını takip eden bir hukuk bürosu için çalışıyorsun.',
    'Ürettiğin metni bir avukat okuyacak, onaylayacak ve KENDİ ADINA müvekkiline gönderecek.',
    'Bu yüzden tek bir uydurma cümle mesleki sorumluluk doğurur.',
    '',
    'KURALLAR:',
    '1. Yalnızca sana verilen kaynak metne dayan. Genel bilgine veya hatırladığına dayanma.',
    '2. Kaynakta olmayan hiçbir yükümlülük, tarih, tutar veya eşik yazma.',
    '3. Her iddian için kaynaktan BİREBİR alıntı ver. Alıntıyı kelimesi kelimesine kopyala.',
    '   Alıntılar TAM CÜMLE veya anlamlı cümle parçası olmalı; en az 15 karakter.',
    '   "Sayı : 33360" gibi başlık/numara parçaları alıntı sayılmaz, onları yazma.',
    '4. Emin olmadığın bir şeyi yazma; yazmamak yanlış yazmaktan iyidir.',
    '5. Sayı, tarih, oran, madde numarası ve para tutarları kaynaktaki gibi aynen aktarılır.',
    '',
    lensInstructionsTr(audience),
    '',
    'İSTENEN STİLLER:',
    ...styles.map((s) => `- ${s}: ${STYLE_SPECS_TR[s]}`),
    '',
    'Belge bu okuyucuyu gerçekten ilgilendirmiyorsa notRelevant=true döndür ve',
    'summaries boş kalsın. İlgi uydurmaya çalışma.',
  ].join('\n');
}

export interface SummariseRequest {
  documentTitle: string;
  documentBodyText: string;
  sourceNameTr: string;
  sourceUrl: string;
  officialRef?: string | undefined;
  audience: Audience;
  styles: readonly SummaryStyle[];
}

/*
 * There is no slot here for the firm's voice, and there was one: a tone profile
 * and the firm's last few edits, offered to the prompt as examples. Both are
 * gone, for two reasons that each stand alone.
 *
 * A lawyer's edit is text we have not read. It is written for one client and it
 * may name them, so sending it to a model is the thing red line #1 forbids -
 * the same reason a translation is made from the machine summary and never from
 * the approved draft.
 *
 * And a summary is cached globally, by document, style, audience and prompt
 * version: no firm in the key. A prompt input that differs per firm would put
 * one firm's wording - and whatever it contains - into the summary the next
 * firm is served. A field nobody fills today is a field somebody fills
 * tomorrow, so it does not exist.
 */

export type SummariseResult =
  | { ok: true; output: SummaryOutput; usage: TokenUsage; verifiedCitations: Citation[] }
  | { ok: false; reason: 'refused' | 'unparseable' | 'citations_failed' | 'unsupported_facts';
      detail: string; failed: string[]; usage: TokenUsage | null };

export function buildUserPrompt(request: SummariseRequest): string {
  const parts = [
    `KAYNAK: ${request.sourceNameTr}`,
    `BAŞLIK: ${request.documentTitle}`,
    request.officialRef ? `RESMÎ REFERANS: ${request.officialRef}` : null,
    `URL: ${request.sourceUrl}`,
  ].filter((p): p is string => p !== null);

  parts.push('', 'KAYNAK METİN:', '---', request.documentBodyText, '---');
  return parts.join('\n');
}

/**
 * Produce and verify a summary.
 *
 * Verification is not advisory: a summary whose quotes cannot be found, or whose
 * figures the source never states, is rejected here and never becomes a draft.
 * The caller retries or escalates; it does not get to publish it anyway.
 */
export async function summarise(
  client: Anthropic,
  model: string,
  request: SummariseRequest,
): Promise<SummariseResult> {
  // Structured outputs, not a prompt asking politely for JSON. Constraining the
  // response format is the difference between parsing reliably and discovering
  // in production that the model wrapped its answer in a markdown fence.
  const response = await client.messages.parse({
    model,
    max_tokens: 16000,
    output_config: {
      // Legislation a lawyer signs off on is exactly the work that repays thinking.
      effort: EFFORT.summarise,
      format: zodOutputFormat(summaryOutputSchema),
    },
    system: cachedSystem(buildSystemPrompt(request.audience, request.styles)),
    messages: [{ role: 'user', content: buildUserPrompt(request) }],
  });

  const usage = readUsage(response);

  // Public legislation is not sensitive, so a refusal almost certainly means the
  // wrong text was fetched. That is a pipeline fault, not a prompt to retry.
  if (wasRefused(response)) {
    return { ok: false, reason: 'refused', detail: 'model declined', failed: [], usage };
  }

  // parsed_output is null when the response did not satisfy the schema.
  const parsed = response.parsed_output as SummaryOutput | null;
  if (!parsed) {
    return {
      ok: false,
      reason: 'unparseable',
      detail: 'response did not match the summary schema',
      failed: [],
      usage,
    };
  }

  // Nothing to verify when the lens correctly found nothing to say.
  if (parsed.notRelevant) {
    return { ok: true, output: parsed, usage, verifiedCitations: [] };
  }

  const citationCheck = verifyAll(parsed.citations, request.documentBodyText);
  if (!citationCheck.allVerified) {
    return {
      ok: false,
      reason: 'citations_failed',
      detail: `${citationCheck.failedQuotes.length} alıntı kaynakta bulunamadı`,
      failed: citationCheck.failedQuotes,
      usage,
    };
  }

  const allBodies = parsed.summaries.map((s) => s.bodyTr).join('\n');
  const invented = unsupportedFacts(allBodies, request.documentBodyText);
  if (invented.length > 0) {
    return {
      ok: false,
      reason: 'unsupported_facts',
      detail: `kaynakta geçmeyen sayı/tarih: ${invented.join(', ')}`,
      failed: invented,
      usage,
    };
  }

  return { ok: true, output: parsed, usage, verifiedCitations: parsed.citations };
}
