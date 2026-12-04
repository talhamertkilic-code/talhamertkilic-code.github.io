import type Anthropic from '@anthropic-ai/sdk';
import { readUsage, wasRefused, type TokenUsage } from './client.js';

/**
 * Reading a PDF that was published as a picture.
 *
 * A real and specific problem rather than a nice-to-have. Measured 2026-09-11:
 * KVKK's board decisions reach the Resmî Gazette as scans with no text layer and
 * no HTML sibling - `20260813-3.htm` is a 404 - so decision 2026/1491 arrives as
 * sixty-three characters of masthead and nothing else. The source is open, the
 * document is fetched, the lawyer is told it exists, and nobody can read it.
 * Half the value of an active source, lost to a missing font.
 *
 * No new vendor for this. The Anthropic client is already here, it reads PDFs
 * natively, and the input is a page of the official gazette - public legislation
 * text, which is the only thing red line #1 permits sending anyway. A separate
 * OCR service would mean a second contract, a second data-processing
 * relationship to document under KVKK, and a second thing to be down.
 *
 * ---------------------------------------------------------------------------
 * Why this is transcription and not summarisation
 * ---------------------------------------------------------------------------
 *
 * Everything downstream treats `documents.body_text` as the source of truth: the
 * summariser reads it, and every claim in a summary is verified by finding a
 * verbatim quote inside it. If this step paraphrased even slightly, those quotes
 * would still verify - against our paraphrase - and a lawyer would be shown, as
 * the institution's own words, a sentence the institution never wrote.
 *
 * That is the worst failure this product can have, so the prompt asks for a
 * transcription and nothing else, and the result is marked as machine-read all
 * the way to the screen (`documents.body_source = 'ocr'`).
 */

/** Anthropic's own ceiling, and comfortably above anything a decision runs to. */
const MAX_PDF_BYTES = 30 * 1024 * 1024;
const MAX_PAGES = 100;

const SYSTEM_TR = `Sen bir belge transkripsiyon aracısın. Görevin, sana verilen \
taranmış PDF'teki metni BİREBİR yazıya dökmek.

Kurallar:
- Metni aynen aktar. Özetleme, kısaltma, düzeltme, sadeleştirme YAPMA.
- Yazım hatası, eski imla ya da tuhaf noktalama görürsen olduğu gibi bırak.
- Madde numaralarını, fıkra ve bent işaretlerini, tarihleri ve sayıları aynen koru.
- Tablo varsa satır satır, sütunları boşlukla ayırarak aktar.
- Okuyamadığın bir yer varsa oraya [okunamadı] yaz; tahmin etme, uydurma.
- Sayfa başlıklarını ve sayfa numaralarını da aktar.
- Kendi yorumunu, açıklamanı ya da not düşmeni isteyen hiçbir şey yok. Sadece metin.

Bu metin bir hukukçunun önüne kaynak belge olarak çıkacak ve içindeki cümleler \
kurumun kendi cümlesi sayılacak. Bu yüzden eklediğin ya da güzelleştirdiğin her \
kelime, kurumun yazmadığı bir şeyi ona söyletmek olur.`;

export interface TranscriptionResult {
  ok: boolean;
  /** The transcribed text. Empty when `ok` is false. */
  text: string;
  usage: TokenUsage | null;
  /** Why it failed, for the run log and the operator. */
  reasonTr?: string;
}

export async function transcribePdf(
  client: Anthropic,
  model: string,
  pdf: Uint8Array,
  context: { title: string; pageCount: number },
): Promise<TranscriptionResult> {
  if (pdf.byteLength > MAX_PDF_BYTES) {
    return {
      ok: false,
      text: '',
      usage: null,
      reasonTr: `PDF çok büyük (${Math.round(pdf.byteLength / 1024 / 1024)} MB); transkripsiyon denenmedi.`,
    };
  }
  if (context.pageCount > MAX_PAGES) {
    return {
      ok: false,
      text: '',
      usage: null,
      reasonTr: `PDF ${context.pageCount} sayfa; transkripsiyon sınırı ${MAX_PAGES} sayfa.`,
    };
  }

  const response = await client.messages.create({
    model,
    max_tokens: 16_000,
    // Not cached. The system prompt is short and every document is different, so
    // there is no shared prefix worth paying the cache write for.
    system: SYSTEM_TR,
    messages: [
      {
        role: 'user',
        content: [
          {
            type: 'document',
            source: {
              type: 'base64',
              media_type: 'application/pdf',
              data: Buffer.from(pdf).toString('base64'),
            },
          },
          {
            type: 'text',
            text:
              `Bu belgenin başlığı: "${context.title}"\n\n` +
              'Belgedeki metni birebir yazıya dök. Yalnızca metni ver.',
          },
        ],
      },
    ],
  });

  if (wasRefused(response)) {
    // Public legislation is not sensitive material, so a refusal here almost
    // certainly means the wrong file was fetched - a login page, a form, some
    // other institution's document. Worth a human look rather than a retry.
    return {
      ok: false,
      text: '',
      usage: readUsage(response),
      reasonTr: 'Model transkripsiyonu reddetti — yanlış belge çekilmiş olabilir.',
    };
  }

  const text = response.content
    .filter((block): block is Anthropic.TextBlock => block.type === 'text')
    .map((block) => block.text)
    .join('\n')
    .trim();

  // A scan that yields almost nothing is a scan we could not read. Returning it
  // as a success would put a near-empty body in front of the summariser, which
  // would then have nothing to quote and would fail verification anyway - but
  // only after paying for the attempt.
  if (text.length < 200) {
    return {
      ok: false,
      text: '',
      usage: readUsage(response),
      reasonTr: `Transkripsiyondan yalnızca ${text.length} karakter çıktı; görüntü okunamadı.`,
    };
  }

  // The model was told to write this when it could not read a passage. A
  // document that is mostly unreadable must not be presented as a source: a
  // lawyer skimming it would take the readable parts as complete.
  const unreadable = (text.match(/\[okunamadı\]/g) ?? []).length;
  if (unreadable > 0 && unreadable * 40 > text.length / 10) {
    return {
      ok: false,
      text: '',
      usage: readUsage(response),
      reasonTr: `Metnin büyük kısmı okunamadı (${unreadable} yer); transkripsiyon kullanılmadı.`,
    };
  }

  return { ok: true, text, usage: readUsage(response) };
}
