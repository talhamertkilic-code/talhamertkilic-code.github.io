import {
  APPROVER_ROLES,
  ApprovalRefusedError,
  RecipientListChangedError,
  ValidationError,
  requireRole,
  type AuthProvider,
  type AuthenticatedUser,
  type TranslationLanguage,
} from '@mr/core';
import {
  approveDraft,
  changeDraftRecipient,
  discardDraft,
  draftRecipients,
  editDraft,
  editDraftTranslation,
  explainNotSuggested,
  requestDraftTranslation,
  getDraftView,
  listDrafts,
  relevanceSuggestions,
  type Database,
  type DiscardCategory,
  type DraftStatus,
} from '@mr/db';
import { z } from 'zod';
import { authenticate } from './authenticate.js';
import type { HttpResponse } from './unsubscribe.js';
import { intParam, parseBody, uuid } from './validation.js';

const editSchema = z.object({
  // Checked for content without trimming what is stored: the lawyer's own
  // whitespace is part of their wording.
  bodyTr: z
    .string({ error: '`bodyTr` boş olamaz.' })
    .max(50_000, 'Metin 50.000 karakteri aşamaz.')
    .refine((text) => text.trim().length > 0, '`bodyTr` boş olamaz.'),
  subjectTr: z.string().max(500, 'Konu en fazla 500 karakter olabilir.').optional(),
});

/** The firm's own text in a language: `bodyEn`/`subjectEn`, or `bodyDe`/`subjectDe`. */
function editTranslationSchema(language: TranslationLanguage) {
  const body = language === 'en' ? 'bodyEn' : 'bodyDe';
  const subject = language === 'en' ? 'subjectEn' : 'subjectDe';
  return z.object({
    [body]: z
      .string({ error: `\`${body}\` boş olamaz.` })
      .max(50_000, 'Metin 50.000 karakteri aşamaz.')
      .refine((text) => text.trim().length > 0, `\`${body}\` boş olamaz.`),
    [subject]: z.string().max(500, 'Konu en fazla 500 karakter olabilir.').optional(),
  });
}

/** The address segment each language is reached at: /taslaklar/:id/ingilizce, /almanca. */
export const TRANSLATION_PATHS: Record<string, TranslationLanguage> = { ingilizce: 'en', almanca: 'de' };

const LANGUAGE_NAME_TR: Record<TranslationLanguage, { name: string; possessive: string }> = {
  en: { name: 'İngilizce', possessive: 'İngilizcesi' },
  de: { name: 'Almanca', possessive: 'Almancası' },
};

const translationRequestSchema = z.object({
  tekrar: z.boolean().optional(),
});

const approveSchema = z.object({
  alicilar: z
    .array(uuid, {
      error:
        '`alicilar` zorunludur: ekranda gördüğünüz alıcı listesi. ' +
        'Kimseye gönderilmeyecekse boş dizi gönderin.',
    })
    .max(5_000, 'Alıcı listesi çok uzun.'),
});

/**
 * Why a draft was closed, from a closed list.
 *
 * The distinction the free-text reason used to carry alone: "not our subject"
 * and "not a source we need" teach the inbox what this firm reads, while "the
 * summary was wrong" is about us and must never teach it to hide a regulation.
 */
const DISCARD_REASONS = {
  konu_ilgisiz: { category: 'not_relevant_topic', labelTr: 'Konumuz değil' },
  kaynak_ilgisiz: { category: 'not_relevant_source', labelTr: 'Bu kaynağı izlememiz gerekmiyor' },
  onemsiz: { category: 'too_minor', labelTr: 'Rutin, işlem gerektirmiyor' },
  ozet_hatali: { category: 'summary_wrong', labelTr: 'Özet hatalı' },
  mukerrer: { category: 'duplicate', labelTr: 'Mükerrer' },
  diger: { category: 'other', labelTr: 'Diğer' },
} as const satisfies Record<string, { category: DiscardCategory; labelTr: string }>;

type DiscardReason = keyof typeof DISCARD_REASONS;
const DISCARD_REASON_KEYS = Object.keys(DISCARD_REASONS) as [DiscardReason, ...DiscardReason[]];

const discardSchema = z
  .object({
    neden: z
      .enum(DISCARD_REASON_KEYS, {
        error: '`neden` şunlardan biri olmalı: ' + DISCARD_REASON_KEYS.join(', ') + '.',
      })
      .optional(),
    gerekce: z
      .string({ error: '`gerekce` metin olmalı.' })
      .trim()
      .max(2_000, 'Gerekçe en fazla 2.000 karakter olabilir.')
      .optional(),
  })
  .superRefine((value, ctx) => {
    // A listed reason is enough on its own; "other", or no reason at all, has to
    // say what it is - otherwise the discard teaches nobody anything.
    const needsText = value.neden === undefined || value.neden === 'diger';
    if (needsText && (value.gerekce ?? '').length < 3) {
      ctx.addIssue({
        code: 'custom',
        path: ['gerekce'],
        message:
          value.neden === 'diger'
            ? '"Diğer" seçildiğinde kısa bir gerekçe yazın.'
            : '`neden` ya da `gerekce` gerekli: "konumuz değil" ile "özet yanlıştı" farklı düzeltme ister.',
      });
    }
  });

const recipientSchema = z.object({
  muvekkilId: z.uuid({ error: '`muvekkilId` gerekli.' }),
  islem: z.enum(['ekle', 'cikar'], { error: '`islem` "ekle" veya "cikar" olmalı.' }),
});

/**
 * What a lawyer does every morning: read what changed, fix the wording, check
 * who it goes to, approve or reject.
 *
 * The roles split at exactly one point. An assistant may read, edit and adjust
 * the recipient list; only a lawyer or the owner may approve or discard. That is
 * not a permissions matrix for its own sake - approval is the moment the product
 * starts acting on a firm's behalf, and it has to carry a name.
 */

export interface DraftDeps {
  db: Database;
  auth: AuthProvider;
  log?: (event: Record<string, unknown>) => void;
}

function json(status: number, payload: unknown): HttpResponse {
  return {
    status,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(payload),
    // Draft text is the firm's work and, once a recipient list is attached, is
    // adjacent to personal data. Nothing here belongs in a shared cache.
    headers: { 'Cache-Control': 'no-store, private' },
  };
}

const STATUSES: readonly DraftStatus[] = [
  'pending_review', 'edited', 'approved', 'queued', 'sent', 'discarded',
];

/** GET /taslaklar - the inbox. */
export async function getDraftInbox(
  deps: DraftDeps,
  authorization: string | undefined,
  query: URLSearchParams,
): Promise<HttpResponse> {
  const user = await authenticate(deps, authorization);

  const requested = query.getAll('durum').filter((s): s is DraftStatus =>
    (STATUSES as readonly string[]).includes(s),
  );
  const before = query.get('once');
  const beforeDate = before ? new Date(before) : undefined;
  if (beforeDate && Number.isNaN(beforeDate.getTime())) {
    return json(400, { error: '`once` geçerli bir tarih olmalı.' });
  }
  const limit = intParam(query, 'adet', { fallback: 25, min: 1, max: 100 });
  if (!limit.ok) return limit.response;
  const priority = query.get('oncelik');
  if (priority !== null && priority !== 'normal' && priority !== 'dusuk') {
    return json(400, { error: '`oncelik` "normal" veya "dusuk" olmalı.' });
  }

  const page = await listDrafts(deps.db, user.orgId, {
    ...(requested.length > 0 ? { statuses: requested } : {}),
    limit: limit.value,
    ...(beforeDate ? { before: beforeDate } : {}),
    ...(priority ? { priority: priority === 'dusuk' ? 'low' : 'normal' } : {}),
  });

  return json(200, {
    taslaklar: page.drafts,
    // The number that decides whether the lawyer opens the product today.
    bekleyen: page.pendingTotal,
    // Waiting too, but moved aside by the firm's own rules.
    dusukOncelikBekleyen: page.lowPriorityPending,
    sonrakiSayfa: page.nextCursor?.toISOString() ?? null,
  });
}

/**
 * GET /taslaklar/:id - everything needed to decide.
 *
 * The summary, the machine's original beside the firm's edit, the source text,
 * the verified quotes, the provenance, and the recipient list in one response.
 * A lawyer who has to make four requests to answer "can I sign this?" will stop
 * using the product; a lawyer who has to leave it to find the source certainly will.
 */
export async function getDraft(
  deps: DraftDeps,
  authorization: string | undefined,
  draftId: string,
): Promise<HttpResponse> {
  const user = await authenticate(deps, authorization);

  const view = await getDraftView(deps.db, user.orgId, draftId);
  // Tenant-scoped, so this covers "no such draft" and "another firm's draft" and
  // answers the same for both.
  if (!view) return json(404, { error: 'Taslak bulunamadı.' });

  const recipients = await draftRecipients(deps.db, user.orgId, draftId);
  const others = await explainNotSuggested(deps.db, user.orgId, draftId);

  return json(200, {
    ...view,
    alicilar: {
      // What approval will actually cover. The lawyer's own removals are already
      // excluded, so this is the list they are agreeing to.
      onaylanacak: recipients.filter((r) => r.selection !== 'removed_by_lawyer'),
      cikarilanlar: recipients.filter((r) => r.selection === 'removed_by_lawyer'),
      // The rest of the firm's clients, each with the gate that left them off, so
      // "why isn't my client here" has an answer on the screen that asked it.
      onerilmeyenler: others.clients,
      // Opted out or undeliverable: counted, never offered.
      ulasilamayan: others.unreachable,
    },
  });
}

/** PATCH /taslaklar/:id - the firm's wording, copy-on-write. */
export async function patchDraft(
  deps: DraftDeps,
  authorization: string | undefined,
  draftId: string,
  body: unknown,
): Promise<HttpResponse> {
  const user = await authenticate(deps, authorization);
  // Deliberately open to an assistant: preparing the text is the work, and it is
  // reversible - the machine's original is never overwritten.
  const parsed = parseBody(editSchema, body ?? {});
  if (!parsed.ok) return parsed.response;
  const input = parsed.data;

  try {
    const { revisionNo } = await editDraft(deps.db, user.orgId, {
      draftId,
      userId: user.userId,
      bodyTr: input.bodyTr,
      subjectTr: input.subjectTr,
    });
    deps.log?.({ event: 'draft_edited', orgId: user.orgId, draftId, revisionNo });
    return json(200, { revizyon: revisionNo });
  } catch (error) {
    if (error instanceof ApprovalRefusedError) return json(409, { error: error.message });
    if (error instanceof Error && /draft not found/i.test(error.message)) {
      return json(404, { error: 'Taslak bulunamadı.' });
    }
    throw error;
  }
}

/**
 * PATCH /taslaklar/:id/ingilizce and /almanca - the firm's own English or
 * German, for clients who read it.
 *
 * Open to an assistant, like the Turkish: preparing text is the work, and it is
 * reversible. Saving a language after editing the Turkish is what lets the
 * draft be approved for that language's readers.
 */
export async function patchDraftTranslation(
  deps: DraftDeps,
  authorization: string | undefined,
  draftId: string,
  language: TranslationLanguage,
  body: unknown,
): Promise<HttpResponse> {
  const user = await authenticate(deps, authorization);
  const parsed = parseBody(editTranslationSchema(language), body ?? {});
  if (!parsed.ok) return parsed.response;
  const fields = parsed.data as Record<string, string | undefined>;

  try {
    const { revisionNo } = await editDraftTranslation(deps.db, user.orgId, {
      draftId,
      userId: user.userId,
      language,
      body: String(fields[language === 'en' ? 'bodyEn' : 'bodyDe']),
      subject: fields[language === 'en' ? 'subjectEn' : 'subjectDe'],
    });
    deps.log?.({ event: 'draft_edited', orgId: user.orgId, draftId, revisionNo, language });
    return json(200, { revizyon: revisionNo });
  } catch (error) {
    if (error instanceof ApprovalRefusedError) return json(409, { error: error.message });
    if (error instanceof Error && /draft not found/i.test(error.message)) {
      return json(404, { error: 'Taslak bulunamadı.' });
    }
    throw error;
  }
}

/**
 * POST /taslaklar/:id/ingilizce and /almanca - ask for the English or German,
 * or ask again after a translation was refused (`tekrar: true`). Answered when
 * the translation is ready; the draft view says so. Any plan: reading a summary
 * in another language is not client delivery.
 */
export async function postDraftTranslation(
  deps: DraftDeps,
  authorization: string | undefined,
  draftId: string,
  language: TranslationLanguage,
  body: unknown,
): Promise<HttpResponse> {
  const user = await authenticate(deps, authorization);
  const parsed = parseBody(translationRequestSchema, body ?? {});
  if (!parsed.ok) return parsed.response;

  const result = await requestDraftTranslation(deps.db, user.orgId, draftId, {
    retry: parsed.data.tekrar === true,
    language,
  });
  if (!result) return json(404, { error: 'Taslak bulunamadı.' });
  deps.log?.({ event: 'translation_requested', orgId: user.orgId, draftId, language, requested: result.requested });
  const words = LANGUAGE_NAME_TR[language];
  return json(202, {
    istendi: result.requested,
    notTr: result.requested
      ? `${words.name} metin hazırlanıyor; genellikle bir dakika içinde taslakta görünür.`
      : `Bu özetin ${words.possessive} zaten hazır.`,
  });
}

/**
 * POST /taslaklar/:id/onayla - the approval.
 *
 * `alicilar` is required and is not a formality: it is the list the lawyer had
 * in front of them. If fan-out has run since - a client added that morning, an
 * opt-out arriving - the approval is refused with both lists rather than
 * reconciled, because approval covers who as well as what (red line #2).
 */
export async function postApproveDraft(
  deps: DraftDeps,
  authorization: string | undefined,
  draftId: string,
  body: unknown,
): Promise<HttpResponse> {
  const user = await authenticate(deps, authorization);
  requireRole(user, APPROVER_ROLES, 'taslak onaylama');

  const parsed = parseBody(approveSchema, body ?? {});
  if (!parsed.ok) return parsed.response;

  try {
    const result = await approveDraft(deps.db, user.orgId, {
      draftId,
      userId: user.userId,
      expectedRecipientIds: parsed.data.alicilar,
    });

    deps.log?.({
      event: 'draft_approved',
      orgId: user.orgId,
      draftId,
      recipients: result.approvedRecipientCount,
      queued: result.queuedItems,
    });

    return json(200, {
      onaylandi: true,
      aliciSayisi: result.approvedRecipientCount,
      kuyrugaAlinan: result.queuedItems,
      // A firm without client delivery (since 2026-10-05: a lapsed one) approves
      // and sends nothing, which is the normal path rather than a failure - so it
      // is stated instead of looking like a silent no-op.
      gonderimAcik: result.clientDeliveryEnabled,
      acil: result.isCritical,
      notTr: result.clientDeliveryEnabled
        ? result.isCritical
          ? 'Acil olarak işaretlendi: akşam bültenini beklemeden gönderilecek.'
          : 'Onaylandı. Akşam bülteninde gönderilecek.'
        : 'Onaylandı ve arşive alındı. Paketiniz müvekkile gönderimi içermiyor.',
    });
  } catch (error) {
    if (error instanceof RecipientListChangedError) {
      // 409, because nothing is wrong with the request - the world moved. The
      // client re-reads the draft and asks again.
      return json(409, {
        error: 'Alıcı listesi siz görüntüledikten sonra değişti. Listeyi tekrar gözden geçirin.',
        beklenen: error.expected,
        guncel: error.actual,
      });
    }
    if (error instanceof ApprovalRefusedError) {
      return json(409, { error: error.message });
    }
    throw error;
  }
}

/** POST /taslaklar/:id/reddet - the lawyer saying no, with a reason. */
export async function postDiscardDraft(
  deps: DraftDeps,
  authorization: string | undefined,
  draftId: string,
  body: unknown,
): Promise<HttpResponse> {
  const user = await authenticate(deps, authorization);
  requireRole(user, APPROVER_ROLES, 'taslak reddetme');

  const parsed = parseBody(discardSchema, body ?? {});
  if (!parsed.ok) return parsed.response;

  const reason = parsed.data.neden ? DISCARD_REASONS[parsed.data.neden] : DISCARD_REASONS.diger;
  const { discarded } = await discardDraft(deps.db, user.orgId, {
    draftId,
    userId: user.userId,
    // The lawyer's words when there are any, the listed reason otherwise.
    reason: parsed.data.gerekce || reason.labelTr,
    category: reason.category,
  });

  if (!discarded) {
    return json(409, {
      error: 'Taslak bulunamadı veya artık reddedilebilecek bir durumda değil.',
    });
  }

  deps.log?.({ event: 'draft_discarded', orgId: user.orgId, draftId, category: reason.category });
  // The moment to ask is the moment the pattern shows: the third "not our
  // subject" in a month comes back with the question, not a week later in a
  // settings page nobody opens.
  const suggestions = await relevanceSuggestions(deps.db, user.orgId);
  return json(200, { reddedildi: true, oneriler: suggestions });
}

/** POST /taslaklar/:id/alicilar - the lawyer overruling the targeting engine. */
export async function postDraftRecipient(
  deps: DraftDeps,
  authorization: string | undefined,
  draftId: string,
  body: unknown,
): Promise<HttpResponse> {
  const user = await authenticate(deps, authorization);

  const parsed = parseBody(recipientSchema, body ?? {});
  if (!parsed.ok) return parsed.response;
  const input = parsed.data;

  try {
    await changeDraftRecipient(deps.db, user.orgId, {
      draftId,
      recipientId: input.muvekkilId,
      change: input.islem === 'ekle' ? 'add' : 'remove',
      userId: user.userId,
    });
  } catch (error) {
    if (error instanceof ApprovalRefusedError) return json(409, { error: error.message });
    if (error instanceof ValidationError) return json(400, { error: error.message });
    throw error;
  }

  const recipients = await draftRecipients(deps.db, user.orgId, draftId);
  deps.log?.({ event: 'draft_recipient_changed', orgId: user.orgId, draftId, change: input.islem });

  // The new list comes back, so the caller approves against what it just saw
  // rather than against what it remembers.
  return json(200, {
    onaylanacak: recipients.filter((r) => r.selection !== 'removed_by_lawyer'),
    cikarilanlar: recipients.filter((r) => r.selection === 'removed_by_lawyer'),
  });
}

/** Shared by the routes above; exported for the client routes too. */
export type { AuthenticatedUser };
