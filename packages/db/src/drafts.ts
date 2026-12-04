import { sql } from 'drizzle-orm';
import type { Database } from './client.js';
import { withTenant } from './client.js';

/**
 * The draft as a lawyer sees it.
 *
 * A summary on its own is an assertion. What makes it something a lawyer can put
 * their name to in the time they actually have is everything around it: which
 * institution published it, on what date, under which official number, at what
 * URL, and which sentences of the source each claim rests on. So the view
 * assembles all of that in one read - not because it is tidy, but because a
 * lawyer who has to go and find the source will simply stop using the product.
 */

export interface DraftView {
  draft: {
    id: string;
    status: string;
    /** Null while untouched, meaning "identical to the machine's version". */
    editedBodyTr: string | null;
    editedSubjectTr: string | null;
    approvedByUserId: string | null;
    approvedAt: Date | null;
    createdAt: Date;
  };

  /** The untouched machine output. Never overwritten, however often the text is edited. */
  original: {
    summaryId: string;
    subjectTr: string;
    bodyTr: string;
    style: string;
    audience: string;
    model: string;
    promptVersion: string;
  };

  /** Where it came from, in the form a lawyer would cite it. */
  provenance: {
    sourceNameTr: string;
    sourceDomain: string;
    /** Citable URL at the institution. */
    sourceUrl: string;
    /** Gazette issue number, circular number, decision number. */
    officialRef: string | null;
    /** Publication date as stated by the institution. */
    publishedAt: Date | null;
    /** When we first saw it - the answer to "why am I only hearing this now?". */
    observedAt: Date;
    /** Which channel and which fallback plan produced it. */
    retrievedVia: string;
    documentTitle: string;
  };

  /** The exact text that was summarised, shown beside the summary. */
  sourceText: string | null;

  classification: {
    audience: string;
    topics: string[];
    urgency: string;
    effectiveFrom: Date | null;
    confidence: number;
  } | null;

  /** Verified quotes, with offsets so the UI can highlight them in sourceText. */
  citations: { quote: string; startOffset: number | null; endOffset: number | null }[];

  /** True once the firm has changed the text. */
  isEdited: boolean;
  /** What actually goes out: the edit if there is one, otherwise the original. */
  effectiveBodyTr: string;
  effectiveSubjectTr: string;
}

interface DraftRow extends Record<string, unknown> {
  draft_id: string;
  status: string;
  edited_body: string | null;
  edited_subject: string | null;
  approved_by: string | null;
  approved_at: Date | null;
  draft_created_at: Date;
  summary_id: string;
  summary_subject: string | null;
  summary_body: string | null;
  style: string;
  summary_audience: string;
  model: string;
  prompt_version: string;
  source_name: string;
  source_domain: string;
  source_url: string;
  official_ref: string | null;
  published_at: Date | null;
  observed_at: Date;
  retrieved_via: string;
  document_title: string;
  body_text: string | null;
  tag_audience: string | null;
  topics: string[] | null;
  urgency: string | null;
  effective_from: Date | null;
  confidence: number | null;
}

/**
 * Read one draft, tenant-scoped.
 *
 * Goes through `withTenant`, so row-level security decides what is visible
 * rather than the query trusting the caller's `orgId`. A bug in the caller
 * cannot turn into one firm reading another's drafts.
 */
export async function getDraftView(
  db: Database,
  orgId: string,
  draftId: string,
): Promise<DraftView | null> {
  return withTenant(db, orgId, async (tx) => {
    const rows = await tx.execute<DraftRow>(sql`
      select
        d.id as draft_id, d.status::text as status,
        d.body_tr as edited_body, d.subject_tr as edited_subject,
        d.approved_by_user_id as approved_by, d.approved_at, d.created_at as draft_created_at,
        s.id as summary_id, s.subject_tr as summary_subject, s.body_tr as summary_body,
        s.style, s.audience as summary_audience, s.model, s.prompt_version,
        src.name_tr as source_name, src.domain as source_domain,
        doc.source_url, doc.official_ref, doc.published_at, doc.observed_at,
        doc.retrieved_via, doc.title as document_title, doc.body_text,
        t.audience as tag_audience, t.topics, t.urgency::text as urgency,
        t.effective_from, t.confidence
      from drafts d
      join summaries s   on s.id = d.summary_id
      join documents doc on doc.id = d.document_id
      join sources src   on src.id = doc.source_id
      left join document_tags t on t.document_id = doc.id
      where d.id = ${draftId}::uuid
    `);

    const r = rows[0];
    if (!r) return null;

    const citations = await tx.execute<{
      quote: string;
      start_offset: number | null;
      end_offset: number | null;
    }>(sql`
      select quote, start_offset, end_offset
      from summary_citations
      where summary_id = ${r.summary_id}::uuid and verified = 'verified'
      order by start_offset nulls last
    `);

    const originalBody = r.summary_body ?? '';
    const originalSubject = r.summary_subject ?? '';

    return {
      draft: {
        id: r.draft_id,
        status: r.status,
        editedBodyTr: r.edited_body,
        editedSubjectTr: r.edited_subject,
        approvedByUserId: r.approved_by,
        approvedAt: r.approved_at,
        createdAt: r.draft_created_at,
      },
      original: {
        summaryId: r.summary_id,
        subjectTr: originalSubject,
        bodyTr: originalBody,
        style: r.style,
        audience: r.summary_audience,
        model: r.model,
        promptVersion: r.prompt_version,
      },
      provenance: {
        sourceNameTr: r.source_name,
        sourceDomain: r.source_domain,
        sourceUrl: r.source_url,
        officialRef: r.official_ref,
        publishedAt: r.published_at,
        observedAt: r.observed_at,
        retrievedVia: r.retrieved_via,
        documentTitle: r.document_title,
      },
      sourceText: r.body_text,
      classification: r.tag_audience
        ? {
            audience: r.tag_audience,
            topics: r.topics ?? [],
            urgency: r.urgency ?? 'normal',
            effectiveFrom: r.effective_from,
            confidence: r.confidence ?? 0,
          }
        : null,
      citations: [...citations].map((c) => ({
        quote: c.quote,
        startOffset: c.start_offset,
        endOffset: c.end_offset,
      })),
      isEdited: r.edited_body !== null,
      effectiveBodyTr: r.edited_body ?? originalBody,
      effectiveSubjectTr: r.edited_subject ?? originalSubject,
    };
  });
}

/**
 * Record a lawyer's edit.
 *
 * Copy-on-write: the shared summary is never touched, so one firm's rewrite
 * cannot alter what another firm sees of the same regulation. The (before,
 * after) pair is kept as a revision, which is both the audit trail and the
 * material that teaches later summaries this firm's voice.
 */
export async function editDraft(
  db: Database,
  orgId: string,
  input: { draftId: string; userId: string; bodyTr: string; subjectTr?: string | undefined },
): Promise<{ revisionNo: number }> {
  return withTenant(db, orgId, async (tx) => {
    const current = await tx.execute<{ body_before: string | null; next_no: number }>(sql`
      select
        coalesce(d.body_tr, s.body_tr) as body_before,
        coalesce((select max(revision_no) from draft_revisions where draft_id = d.id), 0) + 1 as next_no
      from drafts d join summaries s on s.id = d.summary_id
      where d.id = ${input.draftId}::uuid
    `);

    const row = current[0];
    if (!row) throw new Error('draft not found');

    await tx.execute(sql`
      update drafts
        set body_tr = ${input.bodyTr},
            subject_tr = coalesce(${input.subjectTr ?? null}, subject_tr),
            status = case when status = 'pending_review' then 'edited'::draft_status else status end
      where id = ${input.draftId}::uuid
    `);

    await tx.execute(sql`
      insert into draft_revisions (org_id, draft_id, edited_by_user_id, body_before, body_after, revision_no)
      values (
        ${orgId}::uuid, ${input.draftId}::uuid, ${input.userId}::uuid,
        ${row.body_before}, ${input.bodyTr}, ${row.next_no}
      )
    `);

    await tx.execute(sql`
      insert into audit_log (org_id, actor_user_id, action, subject_type, subject_id, metadata)
      values (
        ${orgId}::uuid, ${input.userId}::uuid, 'draft.edited', 'drafts',
        ${input.draftId}::uuid, ${JSON.stringify({ revisionNo: row.next_no })}::jsonb
      )
    `);

    return { revisionNo: row.next_no };
  });
}
