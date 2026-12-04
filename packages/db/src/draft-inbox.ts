import { sql } from 'drizzle-orm';
import { ApprovalRefusedError } from '@mr/core';
import type { Database } from './client.js';
import { withTenant } from './client.js';
import type { DiscardCategory } from './relevance.js';
import { requestTranslation } from './translations.js';

/**
 * The lawyer's working surface: the queue of drafts, and the decisions taken on
 * each one.
 *
 * Everything here takes an id from a request and pairs it with an org id from a
 * verified token, in the query itself. Row-level security is the control; the
 * predicate is the backstop that does not depend on a connection string being
 * right - and the one place where that assumption failed cost a cross-tenant
 * export in testing.
 */

export type DraftStatus =
  | 'pending_review'
  | 'edited'
  | 'approved'
  | 'queued'
  | 'sent'
  | 'discarded';

export interface DraftSummaryRow {
  id: string;
  status: DraftStatus;
  /** Subject as it stands: the firm's edit if there is one, else the machine's. */
  subjectTr: string;
  documentTitle: string;
  sourceNameTr: string;
  officialRef: string | null;
  publishedAt: Date | null;
  /** entrepreneur | investor | both | none, from the classifier. */
  audience: string | null;
  urgency: string | null;
  topics: string[];
  /** How many clients this is currently addressed to. */
  recipientCount: number;
  isEdited: boolean;
  /** `backfill` for the thirty days before the firm signed up; shown, never announced. */
  origin: 'live' | 'backfill';
  /** `low` when one of the firm's relevance rules demoted it; never for a critical one. */
  priority: 'normal' | 'low';
  /** Laws on the firm's watch list that this document cites or amends. */
  watchedLaws: number[];
  createdAt: Date;
  /** Publication, or the day we first saw it. What the inbox is ordered by. */
  sortAt: Date;
  approvedAt: Date | null;
}

export interface ListDraftsOptions {
  /** Defaults to the two states that need a decision. */
  statuses?: readonly DraftStatus[];
  limit?: number;
  /** `sortAt` of the last row of the previous page. */
  before?: Date;
  /** Only this priority; both when absent. */
  priority?: 'normal' | 'low';
  /** Only drafts citing a law on the firm's watch list. */
  watchedOnly?: boolean;
}

export interface DraftPage {
  drafts: DraftSummaryRow[];
  /** Pass as `before` to get the next page; null when this is the last. */
  nextCursor: Date | null;
  /**
   * Waiting on a decision, regardless of the filter - the number that matters.
   * Normal priority only: what the firm's own rules demoted does not make the
   * morning look busier than it is.
   */
  pendingTotal: number;
  /** Waiting, but demoted by one of the firm's relevance rules. */
  lowPriorityPending: number;
}

const DEFAULT_STATUSES: readonly DraftStatus[] = ['pending_review', 'edited'];
const MAX_PAGE = 100;

/**
 * The inbox.
 *
 * Ordered newest first and paged by timestamp rather than offset: a lawyer
 * reading page two while the crawler inserts page one would otherwise see the
 * same draft twice and miss another entirely.
 *
 * `urgency` comes back with each row because the ordering a lawyer actually
 * wants on a heavy Gazette day is "what will hurt if I miss it", and that is a
 * property of the document rather than of when we happened to fetch it.
 */
export async function listDrafts(
  db: Database,
  orgId: string,
  options: ListDraftsOptions = {},
): Promise<DraftPage> {
  const statuses = options.statuses?.length ? options.statuses : DEFAULT_STATUSES;
  const limit = Math.min(Math.max(options.limit ?? 25, 1), MAX_PAGE);

  return withTenant(db, orgId, async (tx) => {
    const rows = await tx.execute<Record<string, unknown>>(sql`
      select
        d.id,
        d.status::text as status,
        coalesce(d.subject_tr, s.subject_tr, doc.title) as subject_tr,
        (d.body_tr is not null) as is_edited,
        d.origin,
        d.priority,
        coalesce((
          select array_agg(lr.law_number order by lr.law_number)
            from document_law_refs lr
            join watched_laws w on w.law_number = lr.law_number and w.org_id = d.org_id
           where lr.document_id = d.document_id
        ), '{}') as watched_laws,
        d.created_at,
        d.approved_at,
        doc.title as document_title,
        doc.official_ref,
        doc.published_at,
        -- What the page is ordered and paged by: the publication, with the day
        -- we first saw it as the fallback for a source that prints no date.
        coalesce(doc.published_at, doc.observed_at) as sort_at,
        src.name_tr as source_name_tr,
        t.audience,
        t.urgency::text as urgency,
        coalesce(t.topics, '{}') as topics,
        (
          select count(*)::int from draft_recipients dr
          where dr.draft_id = d.id and dr.selection <> 'removed_by_lawyer'
        ) as recipient_count
      from drafts d
      join summaries s   on s.id = d.summary_id
      join documents doc on doc.id = d.document_id
      join sources src   on src.id = doc.source_id
      left join document_tags t on t.document_id = doc.id
      where d.org_id = ${orgId}::uuid
        and d.status::text = any(${sql.param(statuses as string[])}::text[])
        and (${options.before?.toISOString() ?? null}::timestamptz is null
             or coalesce(doc.published_at, doc.observed_at)
                < ${options.before?.toISOString() ?? null}::timestamptz)
        and (${options.priority ?? null}::text is null or d.priority = ${options.priority ?? null}::text)
        and (not ${options.watchedOnly === true} or exists (
              select 1 from document_law_refs lr
                join watched_laws w on w.law_number = lr.law_number and w.org_id = d.org_id
               where lr.document_id = d.document_id))
      -- Newest publication first, not newest row. They are the same thing for
      -- a draft the pipeline wrote as it arrived, and quite different for the
      -- handful a firm is given on its first morning: those are all created in
      -- the same instant, so ordering by the row would scramble the week into
      -- whatever order the query happened to return.
      order by coalesce(doc.published_at, doc.observed_at) desc, d.created_at desc
      -- One more than asked for, so "is there another page" is a fact rather
      -- than a guess that shows an empty page at the end.
      limit ${limit + 1}
    `);

    const all = [...rows];
    const page = all.slice(0, limit);
    const hasMore = all.length > limit;

    const pending = await tx.execute<{ n: number; low: number }>(sql`
      select count(*) filter (where priority = 'normal')::int as n,
             count(*) filter (where priority = 'low')::int as low
        from drafts
       where org_id = ${orgId}::uuid and status in ('pending_review', 'edited')
    `);

    const drafts = page.map((r): DraftSummaryRow => ({
      id: String(r.id),
      status: String(r.status) as DraftStatus,
      subjectTr: String(r.subject_tr),
      documentTitle: String(r.document_title),
      sourceNameTr: String(r.source_name_tr),
      officialRef: (r.official_ref as string | null) ?? null,
      publishedAt: r.published_at ? new Date(String(r.published_at)) : null,
      audience: (r.audience as string | null) ?? null,
      urgency: (r.urgency as string | null) ?? null,
      topics: (r.topics as string[]) ?? [],
      recipientCount: Number(r.recipient_count ?? 0),
      isEdited: r.is_edited === true,
      origin: r.origin === 'backfill' ? 'backfill' : 'live',
      priority: r.priority === 'low' ? 'low' : 'normal',
      watchedLaws: ((r.watched_laws as number[] | null) ?? []).map(Number),
      createdAt: new Date(String(r.created_at)),
      sortAt: new Date(String(r.sort_at ?? r.created_at)),
      approvedAt: r.approved_at ? new Date(String(r.approved_at)) : null,
    }));

    return {
      drafts,
      nextCursor: hasMore ? (drafts[drafts.length - 1]?.sortAt ?? null) : null,
      pendingTotal: Number(pending[0]?.n ?? 0),
      lowPriorityPending: Number(pending[0]?.low ?? 0),
    };
  });
}

export interface DraftRecipient {
  recipientId: string;
  email: string;
  segments: string[];
  /** The client's profile, so the screen can show it beside the match reason. */
  sectors: string[];
  licenses: string[];
  language: string;
  selection: 'suggested' | 'added_by_lawyer' | 'removed_by_lawyer';
  /** Why the engine proposed them - what the screen shows next to each name. */
  matchReason: Record<string, unknown>;
  decidedAt: Date | null;
}

/**
 * Who this draft is currently addressed to, and who was proposed and dropped.
 *
 * Removed people are returned rather than hidden: a lawyer reviewing a list
 * needs to see that somebody was considered and taken off, or they will wonder
 * why a client they expected is missing and add them back by hand.
 */
export async function draftRecipients(
  db: Database,
  orgId: string,
  draftId: string,
): Promise<DraftRecipient[]> {
  return withTenant(db, orgId, async (tx) => {
    const rows = await tx.execute<Record<string, unknown>>(sql`
      select dr.recipient_id, r.email, r.segments, r.sectors, r.licenses, r.language,
             dr.selection::text as selection, dr.match_reason, dr.decided_at
      from draft_recipients dr
      join recipients r on r.id = dr.recipient_id
      where dr.draft_id = ${draftId}::uuid and dr.org_id = ${orgId}::uuid
      order by dr.selection, r.email
    `);

    return [...rows].map((r) => ({
      recipientId: String(r.recipient_id),
      email: String(r.email),
      segments: (r.segments as string[]) ?? [],
      sectors: (r.sectors as string[]) ?? [],
      licenses: (r.licenses as string[]) ?? [],
      language: String(r.language ?? 'tr'),
      selection: String(r.selection) as DraftRecipient['selection'],
      matchReason: (r.match_reason ?? {}) as Record<string, unknown>,
      decidedAt: r.decided_at ? new Date(String(r.decided_at)) : null,
    }));
  });
}

export type RecipientChange = 'add' | 'remove';

/**
 * The lawyer overruling the targeting engine.
 *
 * Neither direction deletes a row. `removed_by_lawyer` is kept because it is the
 * calibration signal - the engine proposed somebody and a human disagreed - and
 * because fan-out re-runs while a draft is open and would otherwise propose them
 * again on the next pass, silently undoing the decision.
 *
 * Refused once a draft is approved: the list is pinned at that moment (red line
 * #2), and changing it afterwards would mean the lawyer's name is on an approval
 * of a list that no longer exists.
 */
export async function changeDraftRecipient(
  db: Database,
  orgId: string,
  input: { draftId: string; recipientId: string; change: RecipientChange; userId: string },
): Promise<{ changed: boolean }> {
  return withTenant(db, orgId, async (tx) => {
    const draftRows = await tx.execute<{ status: string; lens: string; summary_id: string }>(sql`
      select d.status::text as status, s.audience as lens, d.summary_id
        from drafts d join summaries s on s.id = d.summary_id
       where d.id = ${input.draftId}::uuid and d.org_id = ${orgId}::uuid
    `);
    const status = draftRows[0]?.status;
    if (!status) throw new ApprovalRefusedError('Taslak bulunamadı.');
    if (status !== 'pending_review' && status !== 'edited') {
      throw new ApprovalRefusedError(
        `"${status}" durumundaki bir taslağın alıcı listesi değiştirilemez.`,
      );
    }
    // The practice lens is written for the lawyer - pending files, filing
    // deadlines, fees - and says so in its own words. It is not a segment, and a
    // client added to it would receive a note addressed to their own lawyer.
    if (input.change === 'add' && draftRows[0]?.lens === 'practice') {
      throw new ApprovalRefusedError(
        'Bu özet avukatın kendi takibi için yazıldı; müvekkile gönderilmez.',
      );
    }

    // The recipient has to be this firm's, and still active. Without this check a
    // lawyer could name any uuid and attach a stranger to their own draft.
    const owned = await tx.execute<{ opted_out: boolean; suppressed: boolean; language: string }>(sql`
      select (r.opted_out_at is not null) as opted_out, r.language,
             exists (
               select 1 from suppression_list s
                where s.org_id = r.org_id and s.email_hash = app.suppression_hash(r.email)
             ) as suppressed
        from recipients r
       where r.id = ${input.recipientId}::uuid and r.org_id = ${orgId}::uuid and r.deleted_at is null
    `);
    const client = owned[0];
    if (!client) throw new ApprovalRefusedError('Müvekkil bulunamadı.');
    // A lawyer may overrule the engine's judgement of relevance, never a person's
    // own "stop". Adding them would put an address on an approved list that the
    // send-time gate then silently drops - the lawyer's name on an email that
    // never leaves, to somebody who asked not to get it.
    if (input.change === 'add' && (client.opted_out || client.suppressed)) {
      throw new ApprovalRefusedError(
        'Bu müvekkil abonelikten ayrılmış ya da adresi gönderim dışı; listeye eklenemez.',
      );
    }

    const selection = input.change === 'add' ? 'added_by_lawyer' : 'removed_by_lawyer';

    const summaryId = draftRows[0]?.summary_id;
    if (input.change === 'add' && (client.language === 'en' || client.language === 'de') && summaryId) {
      await requestTranslation(tx, summaryId, { language: client.language });
    }

    await tx.execute(sql`
      insert into draft_recipients
        (org_id, draft_id, recipient_id, selection, match_reason, decided_by_user_id, decided_at)
      values (
        ${orgId}::uuid, ${input.draftId}::uuid, ${input.recipientId}::uuid,
        ${selection}::recipient_selection,
        ${JSON.stringify({ by: 'lawyer' })}::jsonb, ${input.userId}::uuid, now()
      )
      on conflict (draft_id, recipient_id) do update
        set selection = excluded.selection,
            decided_by_user_id = excluded.decided_by_user_id,
            decided_at = now()
    `);

    await tx.execute(sql`
      insert into audit_log (org_id, actor_user_id, action, subject_type, subject_id, metadata)
      values (
        ${orgId}::uuid, ${input.userId}::uuid, 'draft.recipients_changed', 'drafts',
        ${input.draftId}::uuid,
        -- The recipient id, never the address: the audit log answers "who was
        -- added" without becoming a second copy of the client list.
        ${JSON.stringify({ change: input.change, recipientId: input.recipientId })}::jsonb
      )
    `);

    return { changed: true };
  });
}

/**
 * The lawyer saying no.
 *
 * The reason is required, and not for tidiness: `discard_reason` is the only
 * signal that separates "the summary was wrong" from "this source is noise", and
 * the two call for completely different fixes. Discarded drafts are deleted
 * after thirty days by the retention sweep; the decision is what survives.
 */
export async function discardDraft(
  db: Database,
  orgId: string,
  input: { draftId: string; userId: string; reason: string; category?: DiscardCategory | undefined },
): Promise<{ discarded: boolean }> {
  return withTenant(db, orgId, async (tx) => {
    const rows = await tx.execute<{ id: string }>(sql`
      update drafts
         set status = 'discarded', discarded_at = now(), discard_reason = ${input.reason.slice(0, 500)},
             discard_category = ${input.category ?? 'other'}
       where id = ${input.draftId}::uuid
         and org_id = ${orgId}::uuid
         -- An approved draft may already have deliveries queued against it.
         -- Withdrawing that is a different operation with different consequences,
         -- not a discard.
         and status in ('pending_review', 'edited')
      returning id
    `);

    if (rows.length === 0) return { discarded: false };

    await tx.execute(sql`
      insert into audit_log (org_id, actor_user_id, action, subject_type, subject_id, metadata)
      values (
        ${orgId}::uuid, ${input.userId}::uuid, 'draft.discarded', 'drafts',
        ${input.draftId}::uuid, ${JSON.stringify({ reason: input.reason.slice(0, 200), category: input.category ?? 'other' })}::jsonb
      )
    `);

    return { discarded: true };
  });
}
