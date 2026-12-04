import { sql } from 'drizzle-orm';
import type { TranslationLanguage } from '@mr/core';
import type { Database } from './client.js';
import { withTenant } from './client.js';

/**
 * English and German text for summaries, shared by every firm.
 *
 * A translation is made from a machine summary - global content about public
 * legislation - and cached like the summary itself, so the hundredth firm with
 * a German-reading client pays nothing for it. A lawyer's own edit is never
 * translated here: it can hold anything they typed, and nothing a lawyer types
 * is sent to a model (red line #1).
 */

export interface SummaryForTranslation {
  summaryId: string;
  subjectTr: string;
  bodyTr: string;
  documentTitle: string;
  sourceNameTr: string;
}

export async function summaryForTranslation(db: Database, summaryId: string): Promise<SummaryForTranslation | null> {
  const rows = await db.execute<Record<string, unknown>>(sql`
    select s.id, s.subject_tr, s.body_tr, doc.title, src.name_tr
      from summaries s
      join documents doc on doc.id = s.document_id
      join sources src   on src.id = doc.source_id
     where s.id = ${summaryId}::uuid
       and s.body_tr is not null and s.subject_tr is not null
  `);
  const r = rows[0];
  return r
    ? {
        summaryId: String(r.id),
        subjectTr: String(r.subject_tr),
        bodyTr: String(r.body_tr),
        documentTitle: String(r.title),
        sourceNameTr: String(r.name_tr),
      }
    : null;
}

export type TranslationState = 'ready' | 'failed' | 'none';

/** Whether this prompt version has already produced an answer - ready or refused - for a summary. */
export async function translationState(
  db: Database,
  summaryId: string,
  promptVersion: string,
  language: TranslationLanguage = 'en',
): Promise<TranslationState> {
  const rows = await db.execute<{ status: string }>(sql`
    select status from summary_translations
     where summary_id = ${summaryId}::uuid and language = ${language} and prompt_version = ${promptVersion}
  `);
  const status = rows[0]?.status;
  return status === 'ready' || status === 'failed' ? status : 'none';
}

export interface StoreTranslationInput {
  summaryId: string;
  /** English when left out: the only language there was before German. */
  language?: TranslationLanguage | undefined;
  promptVersion: string;
  model: string;
  status: 'ready' | 'failed';
  subject?: string | undefined;
  body?: string | undefined;
  failureReason?: string | undefined;
  inputTokens: number;
  outputTokens: number;
}

/** Record the answer. A retry that succeeds replaces an earlier refusal; a ready one is never overwritten by a failure. */
export async function storeTranslation(db: Database, input: StoreTranslationInput): Promise<void> {
  await db.execute(sql`
    insert into summary_translations
      (summary_id, language, status, subject, body, failure_reason, model, prompt_version, input_tokens, output_tokens)
    values (
      ${input.summaryId}::uuid, ${input.language ?? 'en'}, ${input.status},
      ${input.subject ?? null}, ${input.body ?? null}, ${input.failureReason?.slice(0, 500) ?? null},
      ${input.model}, ${input.promptVersion}, ${input.inputTokens}, ${input.outputTokens}
    )
    on conflict (summary_id, language, prompt_version) do update
      set status = excluded.status,
          subject = excluded.subject,
          body = excluded.body,
          failure_reason = excluded.failure_reason,
          model = excluded.model,
          input_tokens = excluded.input_tokens,
          output_tokens = excluded.output_tokens,
          created_at = now()
      where summary_translations.status <> 'ready'
  `);
}

/**
 * Ask for the English or German of a summary, unless there already is one.
 *
 * Ids only on the queue (red line #9), and once: an identical request already
 * waiting is not written again. Must run inside a tenant context whose firm has
 * a draft of the summary - `app.enqueue_from_app` checks exactly that - so it is
 * called from inside other `withTenant` transactions: fan-out, a lawyer adding a
 * client, a lawyer opening a summary in that language.
 */
export async function requestTranslation(
  db: Database,
  summaryId: string,
  options: { retry?: boolean; language?: TranslationLanguage } = {},
): Promise<boolean> {
  const language = options.language ?? 'en';
  const ready = await db.execute<{ n: number }>(sql`
    select count(*)::int as n from summary_translations
     where summary_id = ${summaryId}::uuid and language = ${language} and status = 'ready'
  `);
  if (Number(ready[0]?.n ?? 0) > 0) return false;

  await db.execute(sql`
    select app.enqueue_from_app('summarise', jsonb_build_object(
      'job', 'translate', 'summaryId', ${summaryId}::text, 'language', ${language}::text,
      'retry', ${options.retry === true}
    ))
  `);
  return true;
}

export interface LatestTranslation {
  status: 'ready' | 'failed';
  subject: string | null;
  body: string | null;
  failureReason: string | null;
  createdAt: Date;
}

/** The newest answer for a summary, whichever prompt version produced it. */
export async function latestTranslation(
  db: Database,
  summaryId: string,
  language: TranslationLanguage = 'en',
): Promise<LatestTranslation | null> {
  const rows = await db.execute<Record<string, unknown>>(sql`
    select status, subject, body, failure_reason, created_at
      from summary_translations
     where summary_id = ${summaryId}::uuid and language = ${language}
     order by (status = 'ready') desc, created_at desc
     limit 1
  `);
  const r = rows[0];
  return r
    ? {
        status: String(r.status) === 'ready' ? 'ready' : 'failed',
        subject: (r.subject as string | null) ?? null,
        body: (r.body as string | null) ?? null,
        failureReason: (r.failure_reason as string | null) ?? null,
        createdAt: new Date(String(r.created_at)),
      }
    : null;
}

/**
 * A lawyer asking for the English or German of a draft - or, with `retry`,
 * asking again after a translation was refused. Null when the draft is not the
 * firm's. Any plan: reading a summary in another language is not client
 * delivery.
 */
export async function requestDraftTranslation(
  db: Database,
  orgId: string,
  draftId: string,
  options: { retry?: boolean; language?: TranslationLanguage } = {},
): Promise<{ requested: boolean } | null> {
  return withTenant(db, orgId, async (tx) => {
    const rows = await tx.execute<{ summary_id: string }>(sql`
      select summary_id from drafts where id = ${draftId}::uuid and org_id = ${orgId}::uuid
    `);
    const summaryId = rows[0]?.summary_id;
    if (!summaryId) return null;
    return { requested: await requestTranslation(tx, summaryId, options) };
  });
}
