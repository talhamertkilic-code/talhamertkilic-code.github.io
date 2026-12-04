import { sql } from 'drizzle-orm';
import { pseudonymiseEmail } from '@mr/core';
import type { Database } from './client.js';
import { withTenant } from './client.js';

/**
 * Data-subject requests under KVKK article 11.
 *
 * The roles matter more than the code here. The data subject is the law firm's
 * client, not our user: the firm is the controller and we are the processor, so
 * a client's request arrives at the firm and the firm fulfils it with these
 * tools. Nothing in this file lets us act on a client's behalf without the firm,
 * and nothing lets a firm reach another firm's clients.
 *
 * KVKK allows thirty days. `due_at` is set on insert, so an overdue request is a
 * query rather than something somebody has to remember.
 */

export type DsrType = 'access' | 'rectification' | 'erasure' | 'objection';
export type DsrStatus = 'received' | 'in_progress' | 'fulfilled' | 'rejected';

export interface DsrRequestRow {
  id: string;
  type: DsrType;
  status: DsrStatus;
  subjectRef: string;
  receivedAt: Date;
  dueAt: Date;
  resolvedAt: Date | null;
}

/**
 * Record that a client has asked something of their law firm.
 *
 * `subjectRef` is a pseudonym rather than the address. The request row exists to
 * track a deadline, and holding a second copy of the very address a person may
 * be asking us to erase would be its own small violation - the copy would
 * survive the erasure and nobody would think to look for it.
 */
export async function recordDsrRequest(
  db: Database,
  orgId: string,
  input: { type: DsrType; subjectEmail: string; actorUserId: string },
): Promise<DsrRequestRow> {
  return withTenant(db, orgId, async (tx) => {
    const rows = await tx.execute<{
      id: string;
      type: DsrType;
      status: DsrStatus;
      subject_ref: string;
      received_at: string;
      due_at: string;
      resolved_at: string | null;
    }>(sql`
      insert into dsr_requests (org_id, type, subject_ref, due_at)
      values (
        ${orgId}::uuid, ${input.type}::dsr_type, ${pseudonymiseEmail(input.subjectEmail)},
        -- KVKK gives thirty days. Set here rather than computed at read time, so
        -- the deadline is a fact about the request instead of a moving target.
        now() + interval '30 days'
      )
      returning id, type::text as type, status::text as status, subject_ref,
                received_at, due_at, resolved_at
    `);

    const row = rows[0];
    if (!row) throw new Error('dsr insert returned no row');

    await tx.execute(sql`
      insert into audit_log (org_id, actor_user_id, action, subject_type, subject_id, metadata)
      values (
        ${orgId}::uuid, ${input.actorUserId}::uuid, 'dsr.received', 'dsr_requests',
        ${row.id}::uuid, ${JSON.stringify({ type: input.type })}::jsonb
      )
    `);

    return {
      id: row.id,
      type: row.type,
      status: row.status,
      subjectRef: row.subject_ref,
      receivedAt: new Date(row.received_at),
      dueAt: new Date(row.due_at),
      resolvedAt: row.resolved_at ? new Date(row.resolved_at) : null,
    };
  });
}

/**
 * Everything the system holds about one client.
 *
 * Completeness is the whole obligation: an access response that omits a category
 * is not a partial answer, it is a wrong one. So this reads every table that can
 * reference a recipient rather than the obvious two, and any table added later
 * that references `recipients` has to be added here - which is why the list is
 * written out rather than derived from something clever.
 */
export interface SubjectExport {
  subject: {
    recipientId: string;
    email: string;
    fullName: string | null;
    segments: string[];
    topicInterests: string[];
    createdAt: Date;
    optedOutAt: Date | null;
    deletedAt: Date | null;
  };
  consent: {
    source: string;
    at: Date;
    evidence: string | null;
  };
  /** Whether the address is blocked, and why. */
  suppression: { reason: string; suppressedAt: Date } | null;
  /** Every email actually sent, which is what "what did you send me" means. */
  deliveries: {
    deliveryId: string;
    subjectTr: string;
    status: string;
    sentAt: Date | null;
    digestDate: string;
    documents: { title: string; sourceUrl: string; officialRef: string | null; bodyTr: string | null }[];
  }[];
  /** Drafts they were matched to, including ones the lawyer removed. */
  targeting: {
    draftId: string;
    documentTitle: string;
    selection: string;
    matchReason: Record<string, unknown>;
    decidedAt: Date | null;
  }[];
  /** Actions recorded against this person, for the accountability answer. */
  auditTrail: { action: string; occurredAt: Date; metadata: Record<string, unknown> }[];
  exportedAt: Date;
}

export async function exportSubjectData(
  db: Database,
  orgId: string,
  recipientId: string,
): Promise<SubjectExport | null> {
  return withTenant(db, orgId, async (tx) => {
    // The org predicate is redundant when row-level security is doing its job,
    // and it is here precisely because that assumption was once false: the API
    // fell back to a BYPASSRLS connection and a cross-tenant export succeeded.
    // RLS is the control; this is the backstop that does not depend on a
    // connection string being right.
    const base = await tx.execute<Record<string, unknown>>(sql`
      select id, email, full_name, segments, topic_interests, created_at,
             opted_out_at, deleted_at, consent_source::text as consent_source,
             consent_at, consent_evidence
      from recipients
      where id = ${recipientId}::uuid and org_id = ${orgId}::uuid
    `);
    const r = base[0];
    if (!r) return null;

    const suppression = await tx.execute<{ reason: string; suppressed_at: string }>(sql`
      select s.reason, s.suppressed_at
      from suppression_list s
      join recipients rc on rc.org_id = s.org_id and rc.email = s.email
      where rc.id = ${recipientId}::uuid
    `);

    const deliveries = await tx.execute<Record<string, unknown>>(sql`
      select
        d.id as delivery_id, d.subject_tr, d.status::text as status, d.sent_at, d.digest_date,
        coalesce(
          jsonb_agg(
            jsonb_build_object(
              'title', doc.title,
              'sourceUrl', doc.source_url,
              'officialRef', doc.official_ref,
              -- The lawyer's edit if there was one, otherwise the shared summary:
              -- what actually went out, not what was generated.
              'bodyTr', coalesce(dr.body_tr, s.body_tr)
            )
          ) filter (where doc.id is not null),
          '[]'::jsonb
        ) as documents
      from deliveries d
      left join delivery_items di on di.delivery_id = d.id
      left join drafts dr        on dr.id = di.draft_id
      left join summaries s      on s.id = dr.summary_id
      left join documents doc    on doc.id = dr.document_id
      where d.recipient_id = ${recipientId}::uuid
      group by d.id
      order by d.sent_at nulls last
    `);

    const targeting = await tx.execute<Record<string, unknown>>(sql`
      select dr.draft_id, doc.title as document_title, dr.selection::text as selection,
             dr.match_reason, dr.decided_at
      from draft_recipients dr
      join drafts d   on d.id = dr.draft_id
      join documents doc on doc.id = d.document_id
      where dr.recipient_id = ${recipientId}::uuid
      order by dr.created_at
    `);

    const auditTrail = await tx.execute<Record<string, unknown>>(sql`
      select action::text as action, occurred_at, metadata
      from audit_log
      where subject_type = 'recipients' and subject_id = ${recipientId}::uuid
      order by occurred_at
    `);

    return {
      subject: {
        recipientId: String(r.id),
        email: String(r.email),
        fullName: (r.full_name as string | null) ?? null,
        segments: (r.segments as string[]) ?? [],
        topicInterests: (r.topic_interests as string[]) ?? [],
        createdAt: new Date(String(r.created_at)),
        optedOutAt: r.opted_out_at ? new Date(String(r.opted_out_at)) : null,
        deletedAt: r.deleted_at ? new Date(String(r.deleted_at)) : null,
      },
      consent: {
        source: String(r.consent_source),
        at: new Date(String(r.consent_at)),
        evidence: (r.consent_evidence as string | null) ?? null,
      },
      suppression: suppression[0]
        ? { reason: suppression[0].reason, suppressedAt: new Date(suppression[0].suppressed_at) }
        : null,
      deliveries: [...deliveries].map((d) => ({
        deliveryId: String(d.delivery_id),
        subjectTr: String(d.subject_tr),
        status: String(d.status),
        sentAt: d.sent_at ? new Date(String(d.sent_at)) : null,
        digestDate: String(d.digest_date),
        documents: (d.documents ?? []) as SubjectExport['deliveries'][number]['documents'],
      })),
      targeting: [...targeting].map((t) => ({
        draftId: String(t.draft_id),
        documentTitle: String(t.document_title),
        selection: String(t.selection),
        matchReason: (t.match_reason ?? {}) as Record<string, unknown>,
        decidedAt: t.decided_at ? new Date(String(t.decided_at)) : null,
      })),
      auditTrail: [...auditTrail].map((a) => ({
        action: String(a.action),
        occurredAt: new Date(String(a.occurred_at)),
        metadata: (a.metadata ?? {}) as Record<string, unknown>,
      })),
      exportedAt: new Date(),
    };
  });
}

/**
 * Carry out an erasure request.
 *
 * The same in-place erasure the retention sweep performs, for the same reason:
 * `deliveries` references the recipient ON DELETE RESTRICT and those rows are
 * the firm's ETK proof for three years. What KVKK requires is that the personal
 * data goes, not that the row does.
 *
 * What survives is listed back to the caller, because a firm answering a client
 * has to be able to say what it kept and why. "We deleted everything" is both
 * untrue and, under ETK, not what they should have done.
 */
export interface ErasureOutcome {
  erased: boolean;
  retained: {
    deliveryRecords: number;
    /** Plain-language reason, for the firm's reply to the client. */
    reasonTr: string;
  };
}

export async function fulfilErasure(
  db: Database,
  orgId: string,
  input: { recipientId: string; actorUserId: string; dsrRequestId?: string | undefined },
): Promise<ErasureOutcome> {
  return withTenant(db, orgId, async (tx) => {
    const counted = await tx.execute<{ n: number }>(sql`
      select count(*)::int as n from deliveries
      where recipient_id = ${input.recipientId}::uuid and org_id = ${orgId}::uuid
    `);
    const deliveryRecords = counted[0]?.n ?? 0;

    // Erasure is irreversible, so the tenant is confirmed here rather than
    // assumed from the connection: app.erase_recipient is SECURITY DEFINER and
    // would happily erase any id it is handed.
    const owns = await tx.execute<{ n: number }>(sql`
      select count(*)::int as n from recipients
      where id = ${input.recipientId}::uuid and org_id = ${orgId}::uuid
    `);
    if (owns[0]?.n !== 1) {
      return {
        erased: false,
        retained: { deliveryRecords: 0, reasonTr: 'Kayıt bu büroya ait değil.' },
      };
    }

    const done = await tx.execute<{ ok: boolean }>(sql`
      select app.erase_recipient(${input.recipientId}::uuid) as ok
    `);
    const erased = done[0]?.ok === true;

    if (erased) {
      await tx.execute(sql`
        insert into audit_log (org_id, actor_user_id, action, subject_type, subject_id, metadata)
        values (
          ${orgId}::uuid, ${input.actorUserId}::uuid, 'personal_data.erased', 'recipients',
          ${input.recipientId}::uuid,
          ${JSON.stringify({
            reason: 'data subject request',
            dsrRequestId: input.dsrRequestId ?? null,
            deliveryRecordsRetained: deliveryRecords,
          })}::jsonb
        )
      `);
    }

    if (input.dsrRequestId) {
      await tx.execute(sql`
        update dsr_requests
           set status = 'fulfilled', resolved_at = now(),
               resolution_note = ${`Kişisel veri silindi. ${deliveryRecords} gönderim kaydı ETK ispat yükümlülüğü nedeniyle korundu.`}
         where id = ${input.dsrRequestId}::uuid
      `);
    }

    return {
      erased,
      retained: {
        deliveryRecords,
        reasonTr:
          deliveryRecords > 0
            ? `Kimlik bilgileriniz silindi. ${deliveryRecords} adet gönderim kaydı, ` +
              '6563 sayılı Elektronik Ticaretin Düzenlenmesi Hakkında Kanun uyarınca ' +
              'ticari elektronik iletinin gönderildiğini ve onayın alındığını kanıtlama ' +
              'yükümlülüğü nedeniyle 3 yıl süreyle saklanmaktadır. Bu kayıtlarda adınız ' +
              've e-posta adresiniz yer almaz.'
            : 'Kimlik bilgileriniz silindi. Saklanan başka bir kaydınız bulunmamaktadır.',
      },
    };
  });
}

/**
 * Requests whose deadline is near or past.
 *
 * A thirty-day statutory clock that nobody watches is a thirty-day clock that
 * runs out. Surfaced as a query so the alerting can be automatic rather than
 * dependent on somebody opening a screen.
 */
export async function pendingDsrRequests(
  db: Database,
  options: { withinDays?: number } = {},
): Promise<{ id: string; orgId: string; type: DsrType; dueAt: Date; overdue: boolean }[]> {
  const within = options.withinDays ?? 7;
  const rows = await db.execute<{
    id: string;
    org_id: string;
    type: DsrType;
    due_at: string;
    overdue: boolean;
  }>(sql`
    select id, org_id, type::text as type, due_at, (due_at < now()) as overdue
    from dsr_requests
    where status in ('received', 'in_progress')
      and due_at < now() + make_interval(days => ${within})
    order by due_at
  `);

  return [...rows].map((r) => ({
    id: r.id,
    orgId: r.org_id,
    type: r.type,
    dueAt: new Date(r.due_at),
    overdue: r.overdue,
  }));
}
