import { sql } from 'drizzle-orm';
import { ApprovalRefusedError, type TranslationLanguage } from '@mr/core';
import { latestTranslation } from './translations.js';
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
    /** Who the instrument is addressed to, when it names them. Empty when general. */
    sectors: string[];
    licenses: string[];
    /** Kept for the lawyer's own practice rather than for a client. */
    practiceRelevant: boolean;
    urgency: string;
    effectiveFrom: Date | null;
    confidence: number;
  } | null;

  /** Verified quotes, with offsets so the UI can highlight them in sourceText. */
  citations: { quote: string; startOffset: number | null; endOffset: number | null }[];

  /** True once the firm has changed the text. */
  isEdited: boolean;

  /**
   * The English and the German text: to read in, and for clients who read them.
   *
   * `machine` is the shared translation of the machine's Turkish summary;
   * `edited` is the firm's own text in that language. `stale` is true when the
   * Turkish was edited after that language was last saved - it then says
   * something the approved Turkish no longer does, and approval for its readers
   * waits for the lawyer to review it.
   */
  translations: Record<TranslationLanguage, TranslatedText>;
  /** What actually goes out: the edit if there is one, otherwise the original. */
  effectiveBodyTr: string;
  effectiveSubjectTr: string;
}

export interface TranslatedText {
  machine: { subject: string; body: string } | null;
  /** A translation was attempted and refused: a date or a number did not carry over. */
  machineFailed: boolean;
  edited: { subject: string | null; body: string; editedAt: Date | null } | null;
  stale: boolean;
  /** What a reader of this language would receive if approved now; null when there is nothing to send. */
  effective: { subject: string; body: string } | null;
  /** Approved with this language's text pinned on the draft. */
  approved: boolean;
}

/**
 * Where each language's text lives on a draft. A closed map rather than column
 * names built from input: `sql.raw` is only ever handed one of these strings.
 */
export const TRANSLATION_COLUMNS = {
  en: { body: 'body_en', subject: 'subject_en', editedAt: 'body_en_edited_at', approved: 'approved_en' },
  de: { body: 'body_de', subject: 'subject_de', editedAt: 'body_de_edited_at', approved: 'approved_de' },
} as const satisfies Record<TranslationLanguage, { body: string; subject: string; editedAt: string; approved: string }>;

/**
 * Raw query results, as postgres.js actually returns them.
 *
 * A `timestamptz` arrives as a string here, not a Date - drizzle's `execute`
 * does no column mapping. Declaring these as Date compiled cleanly and then
 * failed at runtime inside Intl, which is the worst combination: the type said
 * one thing and the driver did another.
 */
interface DraftRow extends Record<string, unknown> {
  draft_id: string;
  status: string;
  edited_body: string | null;
  edited_subject: string | null;
  edited_body_en: string | null;
  edited_subject_en: string | null;
  edited_body_de: string | null;
  edited_subject_de: string | null;
  body_tr_edited_at: string | null;
  body_en_edited_at: string | null;
  body_de_edited_at: string | null;
  approved_en: boolean;
  approved_de: boolean;
  approved_by: string | null;
  approved_at: string | null;
  draft_created_at: string;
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
  published_at: string | null;
  observed_at: string;
  retrieved_via: string;
  document_title: string;
  body_text: string | null;
  tag_audience: string | null;
  topics: string[] | null;
  tag_sectors: string[] | null;
  tag_licenses: string[] | null;
  practice_relevant: boolean | null;
  urgency: string | null;
  effective_from: string | null;
  confidence: number | null;
}

/**
 * Read one draft, tenant-scoped.
 *
 * Goes through `withTenant`, so row-level security decides what is visible
 * rather than the query trusting the caller's `orgId`. A bug in the caller
 * cannot turn into one firm reading another's drafts.
 */
/** Parse a driver-returned timestamp, tolerating null and an unparseable value. */
function toDate(value: string | null): Date | null {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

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
        d.body_en as edited_body_en, d.subject_en as edited_subject_en,
        d.body_de as edited_body_de, d.subject_de as edited_subject_de,
        d.body_tr_edited_at, d.body_en_edited_at, d.body_de_edited_at, d.approved_en, d.approved_de,
        d.approved_by_user_id as approved_by, d.approved_at, d.created_at as draft_created_at,
        s.id as summary_id, s.subject_tr as summary_subject, s.body_tr as summary_body,
        s.style, s.audience as summary_audience, s.model, s.prompt_version,
        src.name_tr as source_name, src.domain as source_domain,
        doc.source_url, doc.official_ref, doc.published_at, doc.observed_at,
        doc.retrieved_via, doc.title as document_title, doc.body_text,
        t.audience as tag_audience, t.topics, t.urgency::text as urgency,
        t.sectors as tag_sectors, t.licenses as tag_licenses, t.practice_relevant,
        t.effective_from, t.confidence
      from drafts d
      join summaries s   on s.id = d.summary_id
      join documents doc on doc.id = d.document_id
      join sources src   on src.id = doc.source_id
      left join document_tags t on t.document_id = doc.id
      -- The draft id is user input. Naming the org too means one firm cannot read
      -- another's draft even on a connection where RLS does not apply.
      where d.id = ${draftId}::uuid and d.org_id = ${orgId}::uuid
    `);

    const r = rows[0];
    if (!r) return null;

    const citations = await tx.execute<{
      quote: string;
      start_offset: number | null;
      end_offset: number | null;
    }>(sql`
      -- distinct: the same passage is often cited by more than one style, and a
      -- reviewer reading the same quote three times learns nothing the second time.
      select distinct on (quote) quote, start_offset, end_offset
      from summary_citations
      where summary_id = ${r.summary_id}::uuid and verified = 'verified'
      order by quote, start_offset nulls last
    `);

    const originalBody = r.summary_body ?? '';
    const originalSubject = r.summary_subject ?? '';

    // One language at a time, the same rule for each.
    const translated = async (
      language: TranslationLanguage,
      own: { body: string | null; subject: string | null; editedAt: string | null; approved: boolean },
    ): Promise<TranslatedText> => {
      const translation = await latestTranslation(tx, r.summary_id, language);
      const machine =
        translation?.status === 'ready' && translation.subject && translation.body
          ? { subject: translation.subject, body: translation.body }
          : null;
      const edited = own.body ? { subject: own.subject, body: own.body, editedAt: toDate(own.editedAt) } : null;
      return {
        machine,
        machineFailed: translation?.status === 'failed',
        edited,
        stale: translationIsStale({
          trEdited: r.edited_body !== null,
          trEditedAt: toDate(r.body_tr_edited_at),
          translationEdited: own.body !== null,
          translationEditedAt: toDate(own.editedAt),
        }),
        effective: edited
          ? { subject: edited.subject ?? machine?.subject ?? originalSubject, body: edited.body }
          : machine,
        approved: own.approved,
      };
    };
    const translations: Record<TranslationLanguage, TranslatedText> = {
      en: await translated('en', {
        body: r.edited_body_en, subject: r.edited_subject_en, editedAt: r.body_en_edited_at, approved: r.approved_en === true,
      }),
      de: await translated('de', {
        body: r.edited_body_de, subject: r.edited_subject_de, editedAt: r.body_de_edited_at, approved: r.approved_de === true,
      }),
    };

    return {
      draft: {
        id: r.draft_id,
        status: r.status,
        editedBodyTr: r.edited_body,
        editedSubjectTr: r.edited_subject,
        approvedByUserId: r.approved_by,
        approvedAt: toDate(r.approved_at),
        createdAt: toDate(r.draft_created_at) ?? new Date(0),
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
        publishedAt: toDate(r.published_at),
        observedAt: toDate(r.observed_at) ?? new Date(0),
        retrievedVia: r.retrieved_via,
        documentTitle: r.document_title,
      },
      sourceText: r.body_text,
      classification: r.tag_audience
        ? {
            audience: r.tag_audience,
            topics: r.topics ?? [],
            sectors: r.tag_sectors ?? [],
            licenses: r.tag_licenses ?? [],
            practiceRelevant: r.practice_relevant === true,
            urgency: r.urgency ?? 'normal',
            effectiveFrom: toDate(r.effective_from),
            confidence: r.confidence ?? 0,
          }
        : null,
      citations: [...citations]
        .map((c) => ({
          quote: c.quote,
          startOffset: c.start_offset,
          endOffset: c.end_offset,
        }))
        // Document order, so the list reads alongside the source text rather
        // than in whatever order the model happened to produce them.
        .sort((a, b) => (a.startOffset ?? 1e9) - (b.startOffset ?? 1e9)),
      isEdited: r.edited_body !== null,
      effectiveBodyTr: r.edited_body ?? originalBody,
      effectiveSubjectTr: r.edited_subject ?? originalSubject,
      translations,
    };
  });
}

/**
 * Create the firm's draft for a summary, and queue its targeting.
 *
 * Two things happen here that used to be missing, both for the same reason -
 * doing them separately leaves a window in which the database is wrong.
 *
 * First, the write goes through `withTenant`. The pipeline runs on the owner
 * connection and `drafts` is under FORCE row-level security, so an insert with
 * no tenant context is decided by whether the deployment's owner role happens to
 * carry BYPASSRLS. On Supabase it does, which is why this worked; on a plain
 * Postgres - the portability the project is built for - it would not. Setting
 * the context makes the tenant an explicit fact of the transaction, which is
 * what CLAUDE.md asks of any service-role write.
 *
 * Second, fan-out is enqueued in the same transaction as the insert, and only
 * for a draft that was genuinely new. Enqueuing afterwards would let a crash in
 * between produce a draft nobody is ever targeted for; enqueuing for an existing
 * draft would recompute its recipient list on every crawl and overwrite the
 * additions a lawyer made by hand.
 */
export async function createDraftAndQueueTargeting(
  db: Database,
  input: { orgId: string; documentId: string; summaryId: string },
): Promise<{ id: string; created: boolean }> {
  return withTenant(db, input.orgId, async (tx) => {
    // One instrument, one draft. A document summarised in several styles used to
    // produce a draft per style, which showed a lawyer the same regulation three
    // times in one morning, each with its own approve button. The style is which
    // shared summary the review started from; changing it edits the draft rather
    // than creating another.
    //
    // Doing nothing on conflict also means a discarded draft is not resurrected
    // when the document is seen again. The lawyer said no, and a pipeline that
    // re-asks is one that wears them down until they stop reading.
    //
    // The comment sits here rather than inside the template, because a backtick
    // in a SQL comment ends the template literal and the error surfaces as a
    // parse failure ten lines further down.
    const rows = await tx.execute<{ id: string }>(sql`
      insert into drafts (org_id, document_id, summary_id)
      values (${input.orgId}::uuid, ${input.documentId}::uuid, ${input.summaryId}::uuid)
      on conflict (org_id, document_id) do nothing
      returning id
    `);

    const created = rows[0];
    if (created) {
      // Ids only - never an address. pgmq archives rather than deletes, so a
      // personal detail written here would outlive the row it belongs to and
      // defeat both retention and any erasure request (red line #9).
      //
      // The org id travels alongside the draft id so the fan-out worker can set
      // its tenant context straight away. Looking it up first would mean one
      // cross-tenant read against a table under FORCE row-level security -
      // exactly the read the isolation model exists to prevent.
      await tx.execute(sql`
        select app.enqueue('fanout', jsonb_build_object(
          'orgId', ${input.orgId}::text,
          'draftId', ${created.id}::text
        ))
      `);
      return { id: created.id, created: true };
    }

    const existing = await tx.execute<{ id: string }>(sql`
      select id from drafts
      where org_id = ${input.orgId}::uuid and document_id = ${input.documentId}::uuid
    `);
    const id = existing[0]?.id;
    if (!id) throw new Error('draft neither created nor found');
    return { id, created: false };
  });
}

/**
 * Whether a translation says something the Turkish no longer does.
 *
 * The machine's English and German translate the machine's Turkish. Once the
 * firm edits the Turkish, each is out of date until the firm saves a text of
 * its own in that language after the edit. Exported so approval and the screen
 * answer the question the same way.
 */
export function translationIsStale(input: {
  trEdited: boolean;
  trEditedAt: Date | null;
  translationEdited: boolean;
  translationEditedAt: Date | null;
}): boolean {
  if (!input.trEdited) return false;
  if (!input.translationEdited) return true;
  if (!input.trEditedAt || !input.translationEditedAt) return !input.translationEditedAt;
  return input.translationEditedAt.getTime() < input.trEditedAt.getTime();
}

const EDITABLE_STATUSES = ['pending_review', 'edited'];

/** Refuse an edit to a draft whose text an approval already covers. */
async function assertEditable(tx: Database, orgId: string, draftId: string): Promise<void> {
  const rows = await tx.execute<{ status: string }>(sql`
    select status::text as status from drafts where id = ${draftId}::uuid and org_id = ${orgId}::uuid for update
  `);
  const status = rows[0]?.status;
  if (!status) throw new Error('draft not found');
  if (!EDITABLE_STATUSES.includes(status)) {
    throw new ApprovalRefusedError(
      `"${status}" durumundaki bir taslağın metni değiştirilemez: onay bu metni kapsadı.`,
    );
  }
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
    // An approved draft's text is what the approval covered. Refused here with a
    // sentence, and by a trigger on `drafts` for any path that forgets.
    await assertEditable(tx, orgId, input.draftId);

    const current = await tx.execute<{ body_before: string | null; next_no: number }>(sql`
      select
        coalesce(d.body_tr, s.body_tr) as body_before,
        coalesce((select max(revision_no) from draft_revisions where draft_id = d.id), 0) + 1 as next_no
      from drafts d join summaries s on s.id = d.summary_id
      where d.id = ${input.draftId}::uuid and d.org_id = ${orgId}::uuid
    `);

    const row = current[0];
    if (!row) throw new Error('draft not found');

    await tx.execute(sql`
      update drafts
        set body_tr = ${input.bodyTr},
            subject_tr = coalesce(${input.subjectTr ?? null}, subject_tr),
            body_tr_edited_at = clock_timestamp(),
            status = case when status = 'pending_review' then 'edited'::draft_status else status end
      where id = ${input.draftId}::uuid and org_id = ${orgId}::uuid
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

/**
 * Record the firm's own English or German text.
 *
 * The firm's own words, like a Turkish edit: kept on the draft, never sent to a
 * model, and saved as a revision. Saving a language after editing the Turkish
 * is what clears its `stale`.
 */
export async function editDraftTranslation(
  db: Database,
  orgId: string,
  input: {
    draftId: string;
    userId: string;
    language: TranslationLanguage;
    body: string;
    subject?: string | undefined;
  },
): Promise<{ revisionNo: number }> {
  const column = TRANSLATION_COLUMNS[input.language];
  return withTenant(db, orgId, async (tx) => {
    await assertEditable(tx, orgId, input.draftId);

    const current = await tx.execute<{ body_before: string | null; next_no: number; summary_id: string }>(sql`
      select d.${sql.raw(column.body)} as body_before, d.summary_id,
             coalesce((select max(revision_no) from draft_revisions where draft_id = d.id), 0) + 1 as next_no
        from drafts d
       where d.id = ${input.draftId}::uuid and d.org_id = ${orgId}::uuid
    `);
    const row = current[0];
    if (!row) throw new Error('draft not found');

    await tx.execute(sql`
      update drafts
         set ${sql.raw(column.body)} = ${input.body},
             ${sql.raw(column.subject)} = coalesce(${input.subject ?? null}, ${sql.raw(column.subject)}),
             ${sql.raw(column.editedAt)} = clock_timestamp(),
             status = case when status = 'pending_review' then 'edited'::draft_status else status end
       where id = ${input.draftId}::uuid and org_id = ${orgId}::uuid
    `);

    await tx.execute(sql`
      insert into draft_revisions (org_id, draft_id, edited_by_user_id, body_before, body_after, revision_no, language)
      values (
        ${orgId}::uuid, ${input.draftId}::uuid, ${input.userId}::uuid,
        ${row.body_before}, ${input.body}, ${row.next_no}, ${input.language}
      )
    `);

    await tx.execute(sql`
      insert into audit_log (org_id, actor_user_id, action, subject_type, subject_id, metadata)
      values (
        ${orgId}::uuid, ${input.userId}::uuid, 'draft.edited', 'drafts',
        ${input.draftId}::uuid, ${JSON.stringify({ revisionNo: row.next_no, language: input.language })}::jsonb
      )
    `);

    return { revisionNo: row.next_no };
  });
}
