import { z } from 'zod';
import {
  TRANSLATE_PROMPT_VERSION,
  createAnthropic,
  estimateCostUsd,
  translateSummary,
  type TranslationResult,
} from '@mr/ai';
import { storeTranslation, summaryForTranslation, translationState, type Database } from '@mr/db';
import type { Handler } from '../consumer.js';

/**
 * The English or German text of a summary.
 *
 * Asked for by fan-out when a client who reads the language is suggested, by a
 * lawyer adding one, or by a lawyer opening the summary in that language. Made
 * once per summary, language and prompt version, and shared by every firm.
 *
 * A translation that moves a date or changes an amount is recorded as refused
 * rather than retried: the same input would produce the same kind of drift, and
 * the lawyer writing the English themselves is the better next step. A request
 * marked `retry` - the lawyer pressing "try again" - gets one more attempt.
 */

const payloadSchema = z.object({
  job: z.literal('translate'),
  summaryId: z.uuid(),
  // English until 20260915110000, when the language joined the payload: a
  // message written before that is an English request.
  language: z.enum(['en', 'de']).default('en'),
  retry: z.boolean().optional(),
});

export interface TranslateDeps {
  db: Database;
  anthropicKey: string;
  model: string;
  log: (event: Record<string, unknown>) => void;
  /** Injected in tests so nothing here reaches a model. */
  translate?:
    | ((request: Parameters<typeof translateSummary>[2], language: 'en' | 'de') => Promise<TranslationResult>)
    | undefined;
}

export function createTranslateHandler(deps: TranslateDeps): Handler {
  return async (message) => {
    const parsed = payloadSchema.safeParse(message.payload);
    if (!parsed.success) {
      return { ok: false, permanent: true, error: `summarise payload not understood: ${parsed.error.message}` };
    }
    const { summaryId, retry, language } = parsed.data;

    const state = await translationState(deps.db, summaryId, TRANSLATE_PROMPT_VERSION, language);
    if (state === 'ready' || (state === 'failed' && retry !== true)) {
      return { ok: true };
    }

    const summary = await summaryForTranslation(deps.db, summaryId);
    if (!summary) {
      // Purged, or a summary with no text: nothing to translate, and nothing a
      // retry would change.
      deps.log({ event: 'translation_skipped', summaryId, language, reason: 'no_text' });
      return { ok: true };
    }

    let result: TranslationResult;
    try {
      const request = {
        subjectTr: summary.subjectTr,
        bodyTr: summary.bodyTr,
        documentTitle: summary.documentTitle,
        sourceNameTr: summary.sourceNameTr,
      };
      result = deps.translate
        ? await deps.translate(request, language)
        : await translateSummary(createAnthropic(deps.anthropicKey), deps.model, request, language);
    } catch (error) {
      // The provider was unreachable or busy: that says nothing about the text,
      // so the message goes back on the queue.
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }

    const usage = result.usage;
    const tokens = { inputTokens: usage?.inputTokens ?? 0, outputTokens: usage?.outputTokens ?? 0 };

    if (!result.ok) {
      await storeTranslation(deps.db, {
        summaryId,
        language,
        promptVersion: TRANSLATE_PROMPT_VERSION,
        model: deps.model,
        status: 'failed',
        failureReason: `${result.reason}: ${result.detail}`,
        ...tokens,
      });
      deps.log({ event: 'translation_refused', summaryId, language, reason: result.reason, detail: result.detail });
      return { ok: true };
    }

    await storeTranslation(deps.db, {
      summaryId,
      language,
      promptVersion: TRANSLATE_PROMPT_VERSION,
      model: deps.model,
      status: 'ready',
      subject: result.output.subject,
      body: result.output.body,
      ...tokens,
    });
    deps.log({
      event: 'translated',
      summaryId,
      language,
      costUsd: usage ? estimateCostUsd(deps.model, usage) : 0,
    });
    return { ok: true };
  };
}
