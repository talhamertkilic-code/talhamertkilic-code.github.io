import {
  APPROVER_ROLES,
  ApprovalRefusedError,
  RecipientListChangedError,
  ValidationError,
  requireRole,
  type AuthProvider,
  type AuthenticatedUser,
} from '@mr/core';
import {
  approveDraft,
  changeDraftRecipient,
  discardDraft,
  draftRecipients,
  editDraft,
  getDraftView,
  listDrafts,
  type Database,
  type DraftStatus,
} from '@mr/db';
import { authenticate } from './oauth-routes.js';
import type { HttpResponse } from './unsubscribe.js';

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

  const page = await listDrafts(deps.db, user.orgId, {
    ...(requested.length > 0 ? { statuses: requested } : {}),
    limit: Number(query.get('adet') ?? 25),
    ...(beforeDate ? { before: beforeDate } : {}),
  });

  return json(200, {
    taslaklar: page.drafts,
    // The number that decides whether the lawyer opens the product today.
    bekleyen: page.pendingTotal,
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

  return json(200, {
    ...view,
    alicilar: {
      // What approval will actually cover. The lawyer's own removals are already
      // excluded, so this is the list they are agreeing to.
      onaylanacak: recipients.filter((r) => r.selection !== 'removed_by_lawyer'),
      cikarilanlar: recipients.filter((r) => r.selection === 'removed_by_lawyer'),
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
  const input = (body ?? {}) as { bodyTr?: unknown; subjectTr?: unknown };

  if (typeof input.bodyTr !== 'string' || input.bodyTr.trim().length === 0) {
    return json(400, { error: '`bodyTr` boş olamaz.' });
  }
  if (input.bodyTr.length > 50_000) {
    return json(400, { error: 'Metin 50.000 karakteri aşamaz.' });
  }

  try {
    const { revisionNo } = await editDraft(deps.db, user.orgId, {
      draftId,
      userId: user.userId,
      bodyTr: input.bodyTr,
      subjectTr: typeof input.subjectTr === 'string' ? input.subjectTr : undefined,
    });
    deps.log?.({ event: 'draft_edited', orgId: user.orgId, draftId, revisionNo });
    return json(200, { revizyon: revisionNo });
  } catch (error) {
    if (error instanceof Error && /draft not found/i.test(error.message)) {
      return json(404, { error: 'Taslak bulunamadı.' });
    }
    throw error;
  }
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

  const input = (body ?? {}) as { alicilar?: unknown };
  if (!Array.isArray(input.alicilar) || input.alicilar.some((id) => typeof id !== 'string')) {
    return json(400, {
      error:
        '`alicilar` zorunludur: ekranda gördüğünüz alıcı listesi. ' +
        'Kimseye gönderilmeyecekse boş dizi gönderin.',
    });
  }

  try {
    const result = await approveDraft(deps.db, user.orgId, {
      draftId,
      userId: user.userId,
      expectedRecipientIds: input.alicilar as string[],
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
      // Solo approves and sends nothing, which is the normal path rather than a
      // failure - so it is stated instead of looking like a silent no-op.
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

  const input = (body ?? {}) as { gerekce?: unknown };
  if (typeof input.gerekce !== 'string' || input.gerekce.trim().length < 3) {
    return json(400, {
      error:
        '`gerekce` zorunludur. Bu alan "özet yanlıştı" ile "bu kaynak gereksiz" ' +
        'arasındaki farkı gösteren tek sinyaldir ve ikisi farklı düzeltme gerektirir.',
    });
  }

  const { discarded } = await discardDraft(deps.db, user.orgId, {
    draftId,
    userId: user.userId,
    reason: input.gerekce.trim(),
  });

  if (!discarded) {
    return json(409, {
      error: 'Taslak bulunamadı veya artık reddedilebilecek bir durumda değil.',
    });
  }

  deps.log?.({ event: 'draft_discarded', orgId: user.orgId, draftId });
  return json(200, { reddedildi: true });
}

/** POST /taslaklar/:id/alicilar - the lawyer overruling the targeting engine. */
export async function postDraftRecipient(
  deps: DraftDeps,
  authorization: string | undefined,
  draftId: string,
  body: unknown,
): Promise<HttpResponse> {
  const user = await authenticate(deps, authorization);

  const input = (body ?? {}) as { muvekkilId?: unknown; islem?: unknown };
  if (typeof input.muvekkilId !== 'string') {
    return json(400, { error: '`muvekkilId` gerekli.' });
  }
  if (input.islem !== 'ekle' && input.islem !== 'cikar') {
    return json(400, { error: '`islem` "ekle" veya "cikar" olmalı.' });
  }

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
