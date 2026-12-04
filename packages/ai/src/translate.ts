import type Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod';
import { cachedSystem, readUsage, wasRefused, type TokenUsage } from './client.js';

/**
 * Turning an approved-to-be Turkish summary into English for a client who reads
 * English.
 *
 * The input is the machine's Turkish summary of a public regulation and nothing
 * else - never a lawyer's edit, which can hold whatever they typed (red line #1).
 * The output is checked the way a summary is: a translation that changes a
 * number, a date or an amount is refused, because an English-reading client
 * acts on "within 30 days" exactly as a Turkish one acts on "otuz gün içinde".
 */

export const TRANSLATE_PROMPT_VERSION = 't1';

export const translationOutputSchema = z.object({
  subjectEn: z.string().min(5).max(200),
  bodyEn: z.string().min(20),
});
export type TranslationOutput = z.infer<typeof translationOutputSchema>;

/**
 * The institutions and instruments an English reader meets, named the way
 * English-language Turkish legal updates name them, so the same body is not
 * three different agencies across three emails.
 */
const GLOSSARY: readonly [string, string][] = [
  ['Resmî Gazete', 'Official Gazette'],
  ['Kanun', 'Law'],
  ['Cumhurbaşkanı Kararı', 'Presidential Decision'],
  ['Cumhurbaşkanlığı Kararnamesi', 'Presidential Decree'],
  ['Yönetmelik', 'Regulation'],
  ['Tebliğ', 'Communiqué'],
  ['Genelge', 'Circular'],
  ['Kurul Kararı', 'Board Decision'],
  ['yürürlüğe girer', 'enters into force'],
  ['geçici madde', 'provisional article'],
  ['TCMB', 'Central Bank of the Republic of Türkiye (CBRT)'],
  ['BDDK', 'Banking Regulation and Supervision Agency (BRSA)'],
  ['SPK', 'Capital Markets Board (CMB)'],
  ['KVKK / Kişisel Verileri Koruma Kurumu', 'Personal Data Protection Authority (KVKK)'],
  ['MASAK', 'Financial Crimes Investigation Board (MASAK)'],
  ['Rekabet Kurumu', 'Turkish Competition Authority'],
  ['EPDK', 'Energy Market Regulatory Authority (EMRA)'],
  ['BTK', 'Information and Communication Technologies Authority (ICTA)'],
  ['SEDDK', 'Insurance and Private Pension Regulation and Supervision Agency (IPRSA)'],
  ['GİB', 'Revenue Administration'],
  ['Yargıtay', 'Court of Cassation'],
  ['Danıştay', 'Council of State'],
  ['Anayasa Mahkemesi', 'Constitutional Court'],
  ['VERBİS', 'Data Controllers Registry (VERBİS)'],
  ['idari para cezası', 'administrative fine'],
  ['TL', 'TRY'],
];

export function buildTranslationSystemPrompt(): string {
  return [
    'You translate legal-update summaries written by a Turkish law firm for its clients into English,',
    'for clients who read English. The lawyer will review and approve your English before it is sent',
    'under their name, so an addition or an omission is a professional error, not a style choice.',
    '',
    'RULES:',
    '1. Translate what the Turkish says. Add no explanation, no advice, no background of your own.',
    '2. Every number, amount, percentage, article number and date must carry over exactly.',
    '   Write dates as "1 January 2027". Write amounts as "TRY 256,357" for "256.357 TL".',
    '3. Keep the structure: paragraphs stay paragraphs; a checklist stays a checklist with the same items.',
    '4. Plain, professional English. Keep the names of Turkish instruments and institutions recognisable',
    '   using the glossary below; give the Turkish name in brackets only where the glossary does.',
    '5. Do not translate or alter anything in quotation marks that is itself a quoted Turkish provision;',
    '   translate it and keep it in quotation marks.',
    '6. The subject line is a translation of the Turkish subject, at most 200 characters.',
    '',
    'GLOSSARY (Turkish → English):',
    ...GLOSSARY.map(([tr, en]) => `- ${tr} → ${en}`),
  ].join('\n');
}

export interface TranslationRequest {
  subjectTr: string;
  bodyTr: string;
  documentTitle: string;
  sourceNameTr: string;
}

export function buildTranslationUserPrompt(request: TranslationRequest): string {
  return [
    `KAYNAK / SOURCE: ${request.sourceNameTr}`,
    `RESMÎ BAŞLIK / OFFICIAL TITLE: ${request.documentTitle}`,
    '',
    'KONU / SUBJECT (translate):',
    request.subjectTr,
    '',
    'METİN / TEXT (translate):',
    '---',
    request.bodyTr,
    '---',
  ].join('\n');
}

/* -------------------------------------------------------------------------- */
/* Checking what came back                                                    */
/* -------------------------------------------------------------------------- */

const EN_MONTHS: Record<string, number> = {
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6,
  july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
};
const TR_MONTHS: Record<string, number> = {
  ocak: 1, şubat: 2, mart: 3, nisan: 4, mayıs: 5, haziran: 6,
  temmuz: 7, ağustos: 8, eylül: 9, ekim: 10, kasım: 11, aralık: 12,
};

const TR_NUMBER_WORDS: Record<string, number> = {
  bir: 1, iki: 2, üç: 3, dört: 4, beş: 5, altı: 6, yedi: 7, sekiz: 8, dokuz: 9, on: 10,
  yirmi: 20, otuz: 30, kırk: 40, elli: 50, altmış: 60, yetmiş: 70, seksen: 80, doksan: 90, yüz: 100,
};

function isoOf(y: number, m: number, d: number): string {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Dates as ISO strings and every other number as its value, from Turkish text. */
function turkishFacts(text: string): { dates: Set<string>; numbers: Set<string> } {
  const dates = new Set<string>();
  const numbers = new Set<string>();
  let rest = text;

  rest = rest.replace(/(\d{1,2})[./](\d{1,2})[./](\d{4})/g, (_, d: string, m: string, y: string) => {
    dates.add(isoOf(Number(y), Number(m), Number(d)));
    return ' ';
  });
  rest = rest.replace(/(\d{1,2})\s+(ocak|şubat|mart|nisan|mayıs|haziran|temmuz|ağustos|eylül|ekim|kasım|aralık)\s+(\d{4})/giu, (_, d: string, m: string, y: string) => {
    dates.add(isoOf(Number(y), TR_MONTHS[m.toLocaleLowerCase('tr')] ?? 0, Number(d)));
    return ' ';
  });
  // 256.357,50 → 256357.50 ; 1,5 → 1.5 ; 30 → 30
  for (const m of rest.matchAll(/\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+(?:,\d+)?/g)) {
    numbers.add(String(Number(m[0].replace(/\./g, '').replace(',', '.'))));
  }
  // A period written out ("otuz gün") is still a number the English may write as digits.
  for (const m of text.toLocaleLowerCase('tr').matchAll(/(?:(?:bir|iki|üç|dört|beş|altı|yedi|sekiz|dokuz|on|yirmi|otuz|kırk|elli|altmış|yetmiş|seksen|doksan|yüz)\s*)+/gu)) {
    const words = m[0].trim().split(/\s+/);
    let total = 0;
    let current = 0;
    for (const word of words) {
      const value = TR_NUMBER_WORDS[word];
      if (value === undefined) continue;
      if (value === 100) {
        total += (current || 1) * 100;
        current = 0;
      } else {
        current += value;
      }
    }
    if (total + current > 0) numbers.add(String(total + current));
  }
  return { dates, numbers };
}

/** The same, from English text. */
function englishFacts(text: string): { dates: Set<string>; numbers: Set<string> } {
  const dates = new Set<string>();
  const numbers = new Set<string>();
  let rest = text;

  rest = rest.replace(/(\d{1,2})\s+(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{4})/gi, (_, d: string, m: string, y: string) => {
    dates.add(isoOf(Number(y), EN_MONTHS[m.toLowerCase()] ?? 0, Number(d)));
    return ' ';
  });
  rest = rest.replace(/(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{1,2}),?\s+(\d{4})/gi, (_, m: string, d: string, y: string) => {
    dates.add(isoOf(Number(y), EN_MONTHS[m.toLowerCase()] ?? 0, Number(d)));
    return ' ';
  });
  rest = rest.replace(/(\d{1,2})[./](\d{1,2})[./](\d{4})/g, (_, d: string, m: string, y: string) => {
    dates.add(isoOf(Number(y), Number(m), Number(d)));
    return ' ';
  });
  // 256,357.50 → 256357.50
  for (const m of rest.matchAll(/\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/g)) {
    numbers.add(String(Number(m[0].replace(/,/g, ''))));
  }
  return { dates, numbers };
}

/**
 * What the English states that the Turkish does not: dates, and numbers above
 * ten. Small bare numbers are prose ("two parties", "3 items") on both sides and
 * checking them would refuse sound translations for word choice.
 */
export function translationDrift(turkish: string, english: string): string[] {
  const tr = turkishFacts(turkish);
  const en = englishFacts(english);
  const drift: string[] = [];
  for (const date of en.dates) if (!tr.dates.has(date)) drift.push(date);
  for (const number of en.numbers) {
    if (Number(number) <= 10) continue;
    // A year written alone ("in 2027") is part of a date on the Turkish side.
    const asYear = [...tr.dates].some((d) => d.startsWith(`${number}-`));
    if (!tr.numbers.has(number) && !asYear) drift.push(number);
  }
  return drift;
}

/* -------------------------------------------------------------------------- */
/* The call                                                                   */
/* -------------------------------------------------------------------------- */

export type TranslationResult =
  | { ok: true; output: TranslationOutput; usage: TokenUsage }
  | { ok: false; reason: 'refused' | 'unparseable' | 'drift'; detail: string; usage: TokenUsage | null };

export async function translateSummary(
  client: Pick<Anthropic, 'messages'>,
  model: string,
  request: TranslationRequest,
): Promise<TranslationResult> {
  const response = await client.messages.parse({
    model,
    max_tokens: 8000,
    output_config: {
      // A translation is closer to careful copying than to analysis.
      effort: 'medium',
      format: zodOutputFormat(translationOutputSchema),
    },
    system: cachedSystem(buildTranslationSystemPrompt()),
    messages: [{ role: 'user', content: buildTranslationUserPrompt(request) }],
  });

  const usage = readUsage(response);
  if (wasRefused(response)) return { ok: false, reason: 'refused', detail: 'model declined', usage };

  const parsed = response.parsed_output as TranslationOutput | null;
  if (!parsed) return { ok: false, reason: 'unparseable', detail: 'response did not match the translation schema', usage };

  const drift = translationDrift(`${request.subjectTr}\n${request.bodyTr}`, `${parsed.subjectEn}\n${parsed.bodyEn}`);
  if (drift.length > 0) {
    return { ok: false, reason: 'drift', detail: `Türkçe metinde olmayan tarih/sayı: ${drift.join(', ')}`, usage };
  }

  return { ok: true, output: parsed, usage };
}
