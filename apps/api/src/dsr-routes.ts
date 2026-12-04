import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { APPROVER_ROLES, requireRole, type AuthProvider } from '@mr/core';
import {
  exportSubjectData,
  fulfilErasure,
  recordDsrRequest,
  withTenant,
  type Database,
  type DsrType,
} from '@mr/db';
import { authenticate } from './authenticate.js';
import type { HttpResponse } from './unsubscribe.js';
import { badRequest, parseBody, uuid } from './validation.js';

const eraseSchema = z.object({
  dsrRequestId: uuid.optional(),
});

/**
 * The firm's tooling for answering its own clients under KVKK article 11.
 *
 * The firm is the controller and we are the processor, so nothing here acts on a
 * client's behalf: a request reaches the firm, and the firm uses these endpoints
 * to answer it. Every one is authenticated and tenant-scoped, because the worst
 * possible bug in this file would be one firm exporting another firm's client.
 *
 * An access response *is* personal data - the most complete copy of it the
 * system can produce. So it is never logged, never cached, and the log line that
 * accompanies it records that an export happened and for which request, not what
 * was in it.
 */

export interface DsrDeps {
  db: Database;
  auth: AuthProvider;
  log?: (event: Record<string, unknown>) => void;
}

function json(status: number, payload: unknown, extraHeaders: Record<string, string> = {}): HttpResponse {
  return {
    status,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(payload),
    headers: {
      // An access response must not sit in a proxy or a browser cache: it is the
      // fullest copy of one person's data the system can make.
      'Cache-Control': 'no-store, no-cache, must-revalidate, private',
      Pragma: 'no-cache',
      ...extraHeaders,
    },
  };
}

const DSR_TYPES: readonly DsrType[] = ['access', 'rectification', 'erasure', 'objection'];

function isDsrType(value: unknown): value is DsrType {
  return typeof value === 'string' && (DSR_TYPES as readonly string[]).includes(value);
}

/**
 * Record that a client has asked something.
 *
 * Opening the request starts the thirty-day clock, which is the point: the row
 * exists so the deadline is watched by a scheduled job rather than by whoever
 * happens to remember.
 */
export async function createDsrRequest(
  deps: DsrDeps,
  authorization: string | undefined,
  body: unknown,
): Promise<HttpResponse> {
  // KVKK duty, not a paid feature: a lapsed firm must still be able to answer a data subject.
  const user = await authenticate(deps, authorization, { allowLapsed: true });
  // An assistant may prepare, a lawyer decides. Answering a statutory request is
  // the firm speaking, so it carries the same bar as approving a draft.
  requireRole(user, APPROVER_ROLES, 'ilgili kişi başvurusu kaydetme');

  const input = (typeof body === 'object' && body !== null ? body : {}) as {
    type?: unknown;
    subjectEmail?: unknown;
  };
  if (
    !isDsrType(input.type) ||
    typeof input.subjectEmail !== 'string' ||
    !z.email().max(320).safeParse(input.subjectEmail.trim()).success
  ) {
    return json(400, {
      error: `type alanı ${DSR_TYPES.join(' | ')} olmalı ve subjectEmail geçerli bir e-posta adresi olmalı.`,
    });
  }

  const request = await recordDsrRequest(deps.db, user.orgId, {
    type: input.type,
    subjectEmail: input.subjectEmail.trim(),
    actorUserId: user.userId,
  });

  // The address is not logged. The request row already stores a pseudonym rather
  // than the address, for the same reason: keeping a copy of what somebody may
  // be asking us to erase would leave it behind after the erasure.
  deps.log?.({ event: 'dsr_recorded', orgId: user.orgId, dsrId: request.id, type: request.type });

  return json(201, {
    id: request.id,
    type: request.type,
    status: request.status,
    dueAt: request.dueAt.toISOString(),
    noteTr: 'KVKK uyarınca bu başvuru 30 gün içinde cevaplanmalıdır.',
  });
}

/**
 * Everything held about one client, for the firm to hand over.
 *
 * Completeness is the obligation: an access response that omits a category is
 * not a partial answer but a wrong one.
 */
export async function exportSubject(
  deps: DsrDeps,
  authorization: string | undefined,
  recipientId: string,
): Promise<HttpResponse> {
  // KVKK duty, not a paid feature: a lapsed firm must still be able to answer a data subject.
  const user = await authenticate(deps, authorization, { allowLapsed: true });
  requireRole(user, APPROVER_ROLES, 'ilgili kişi verisi dışa aktarma');

  const data = await exportSubjectData(deps.db, user.orgId, recipientId);
  if (!data) {
    // Tenant-scoped, so this covers both "no such client" and "not this firm's
    // client", and it answers the same for both. Distinguishing them would let
    // one firm probe another's client list one id at a time.
    return json(404, { error: 'Kayıt bulunamadı.' });
  }

  await recordExportInAudit(deps, user.orgId, user.userId, recipientId);

  deps.log?.({
    event: 'dsr_export',
    orgId: user.orgId,
    // Counts only. The export itself is the most complete copy of this person's
    // data the system can produce, and a log is the wrong place for any of it.
    deliveries: data.deliveries.length,
    targetingRows: data.targeting.length,
  });

  return json(200, data, {
    'Content-Disposition': `attachment; filename="kvkk-veri-disa-aktarim-${recipientId}.json"`,
  });
}

/** Carry out an erasure, and say plainly what was kept and why. */
export async function eraseSubject(
  deps: DsrDeps,
  authorization: string | undefined,
  recipientId: string,
  body: unknown,
): Promise<HttpResponse> {
  // KVKK duty, not a paid feature: a lapsed firm must still be able to answer a data subject.
  const user = await authenticate(deps, authorization, { allowLapsed: true });
  requireRole(user, APPROVER_ROLES, 'ilgili kişi verisi silme');

  const parsed = parseBody(eraseSchema, body ?? {});
  if (!parsed.ok) {
    return badRequest('`dsrRequestId` verilecekse başvurunun kimliği (UUID) olmalı.');
  }
  const dsrRequestId = parsed.data.dsrRequestId;

  const outcome = await fulfilErasure(deps.db, user.orgId, {
    recipientId,
    actorUserId: user.userId,
    dsrRequestId,
  });

  if (!outcome.erased) {
    // Already erased, or not this firm's client. Same answer either way.
    return json(404, { error: 'Silinecek kayıt bulunamadı.' });
  }

  deps.log?.({ event: 'dsr_erased', orgId: user.orgId, dsrRequestId: dsrRequestId ?? null });

  return json(200, {
    erased: true,
    retained: outcome.retained,
  });
}

async function recordExportInAudit(
  deps: DsrDeps,
  orgId: string,
  userId: string,
  recipientId: string,
): Promise<void> {
  await withTenant(deps.db, orgId, async (tx) => {
    // Exporting somebody's data is itself an act worth accounting for: if a
    // firm's account is misused, "who read this client's file, and when" has to
    // be answerable.
    await tx.execute(sql`
      insert into audit_log (org_id, actor_user_id, action, subject_type, subject_id, metadata)
      values (
        ${orgId}::uuid, ${userId}::uuid, 'personal_data.exported', 'recipients',
        ${recipientId}::uuid, '{"channel":"api"}'::jsonb
      )
    `);
  });
}
