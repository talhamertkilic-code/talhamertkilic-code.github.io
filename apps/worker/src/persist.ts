import { sql } from 'drizzle-orm';
import { storeLawRefs, type Database } from '@mr/db';
import { LAW_REF_EXTRACTOR_VERSION, contentHash, extractLawReferences } from '@mr/core';

/**
 * Writing a processed document to the database.
 *
 * Everything a lawyer needs in order to trust a summary is stored alongside it:
 * the source text it was made from, the citable URL, the official issue number,
 * the publication date, and the quotes that were verified against the text. A
 * summary without that is an assertion; with it, the lawyer can check the claim
 * in seconds before putting their name to it.
 */

/**
 * Dates cross into raw SQL as ISO strings with an explicit ::timestamptz cast.
 * postgres.js does not serialise a Date passed through drizzle's `sql` template
 * and fails at bind time with a type error that names Buffer rather than the
 * column, which is a slow thing to diagnose from the message alone.
 */
export interface PersistDocumentInput {
  sourceId: string;
  sourceUrl: string;
  fetchedFromUrl: string;
  title: string;
  officialRef: string | null;
  publishedAt: Date | null;
  retrievedVia: string;
  bodyText: string;
  /**
   * Where the text came from.
   *
   * `ocr` means the body is our machine reading of a scanned page, so every
   * quote drawn from it is our transcription rather than the institution's
   * sentence. Defaulted rather than required because almost every document is
   * published text, and a required argument on the common case is a required
   * argument that gets passed wrong.
   */
  bodySource?: 'published' | 'ocr';
}

/**
 * Insert a document, or return the existing one.
 *
 * The content hash is the identity: the same instrument reached by a different
 * URL is the same document, and re-running a day must not create duplicates or
 * pay to summarise it twice.
 */
export async function upsertDocument(
  db: Database,
  input: PersistDocumentInput,
): Promise<{ id: string; alreadyKnown: boolean }> {
  const hash = contentHash(input.bodyText);

  const existing = await db.execute<{ id: string }>(
    sql`select id from documents where content_hash = ${hash}`,
  );
  if (existing[0]) return { id: existing[0].id, alreadyKnown: true };

  const inserted = await db.execute<{ id: string }>(sql`
    insert into documents
      (source_id, source_url, fetched_from_url, title, official_ref,
       published_at, observed_at, retrieved_via, body_text, content_hash,
       body_source)
    values (
      ${input.sourceId}::uuid, ${input.sourceUrl}, ${input.fetchedFromUrl},
      ${input.title}, ${input.officialRef},
      ${input.publishedAt?.toISOString() ?? null}::timestamptz, now(),
      ${input.retrievedVia}, ${input.bodyText}, ${hash},
      ${input.bodySource ?? 'published'}::document_body_source
    )
    returning id
  `);

  const id = inserted[0]?.id;
  if (!id) throw new Error('document insert returned no id');
  // Read before any draft is made from it: a firm following a law this
  // document cites must not have it born in the low-priority tab. The hourly
  // job covers every other way a document arrives.
  await storeLawRefs(db, id, LAW_REF_EXTRACTOR_VERSION, extractLawReferences(input.bodyText));
  return { id, alreadyKnown: false };
}

export interface PersistTagsInput {
  documentId: string;
  audience: string;
  topics: string[];
  /** The sectors and licences the instrument is addressed to; empty when general. */
  sectors: string[];
  licenses: string[];
  /** Matters to a practising lawyer whoever the clients are. See `classificationSchema`. */
  practiceRelevant: boolean;
  urgency: string;
  effectiveFrom: Date | null;
  confidence: number;
  classifierVersion: string;
}

export async function upsertTags(db: Database, input: PersistTagsInput): Promise<void> {
  await db.execute(sql`
    insert into document_tags
      (document_id, audience, topics, sectors, licenses, practice_relevant,
       urgency, effective_from, confidence, classifier_version)
    values (
      -- sql.param keeps the array as ONE bind parameter. Interpolating it
      -- directly makes drizzle spread the elements into ($3, $4), which Postgres
      -- reads as a record and refuses to cast to text[].
      ${input.documentId}::uuid, ${input.audience}, ${sql.param(input.topics)}::text[],
      ${sql.param(input.sectors)}::text[], ${sql.param(input.licenses)}::text[],
      ${input.practiceRelevant},
      ${input.urgency}, ${input.effectiveFrom?.toISOString() ?? null}::timestamptz,
      ${input.confidence}, ${input.classifierVersion}
    )
    on conflict (document_id) do update set
      audience = excluded.audience,
      topics = excluded.topics,
      sectors = excluded.sectors,
      licenses = excluded.licenses,
      practice_relevant = excluded.practice_relevant,
      urgency = excluded.urgency,
      effective_from = excluded.effective_from,
      confidence = excluded.confidence,
      classifier_version = excluded.classifier_version
  `);
}

export interface PersistSummaryInput {
  documentId: string;
  style: string;
  audience: string;
  subjectTr: string;
  bodyTr: string;
  promptVersion: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  /** Verified quotes, with the offsets that let the UI highlight them. */
  citations: { quote: string; startOffset: number | null; endOffset: number | null }[];
}

/**
 * Store a summary and its citations together, in one transaction.
 *
 * A summary that lands without its citations would look verified while carrying
 * no evidence, which is the exact state the verification step exists to prevent.
 */
export async function persistSummary(db: Database, input: PersistSummaryInput): Promise<string> {
  return db.transaction(async (tx) => {
    const rows = await tx.execute<{ id: string }>(sql`
      insert into summaries
        (document_id, style, audience, body_tr, subject_tr, prompt_version, model,
         input_tokens, output_tokens)
      values (
        ${input.documentId}::uuid, ${input.style}, ${input.audience}, ${input.bodyTr},
        ${input.subjectTr}, ${input.promptVersion}, ${input.model},
        ${input.inputTokens}, ${input.outputTokens}
      )
      on conflict (document_id, style, audience, prompt_version) do update
        set body_tr = excluded.body_tr, subject_tr = excluded.subject_tr
      returning id
    `);

    const summaryId = rows[0]?.id;
    if (!summaryId) throw new Error('summary insert returned no id');

    await tx.execute(sql`delete from summary_citations where summary_id = ${summaryId}::uuid`);

    for (const c of input.citations) {
      await tx.execute(sql`
        insert into summary_citations (summary_id, quote, start_offset, end_offset, verified)
        values (${summaryId}::uuid, ${c.quote}, ${c.startOffset}, ${c.endOffset}, 'verified')
      `);
    }

    return summaryId;
  });
}

export interface CachedSummary {
  id: string;
  style: string;
  audience: string;
  subjectTr: string;
  bodyTr: string;
}

/**
 * Summaries already produced for a document, at the current prompt version.
 *
 * This is what makes the cost model work. Summaries are global rather than
 * per tenant, so the hundredth firm to follow a regulation pays nothing for it:
 * the model is called once per document, not once per document per firm. Without
 * this lookup the pipeline would re-summarise on every run and the whole
 * O(documents) rather than O(documents x tenants) design would be decorative.
 *
 * Keyed on prompt version too, so changing the prompt produces fresh summaries
 * instead of silently mixing two generations of wording in one inbox.
 */
export async function findCachedSummaries(
  db: Database,
  documentId: string,
  promptVersion: string,
  styles: readonly string[],
  audiences: readonly string[],
): Promise<CachedSummary[]> {
  const rows = await db.execute<{
    id: string;
    style: string;
    audience: string;
    subject_tr: string | null;
    body_tr: string | null;
  }>(sql`
    select id, style, audience, subject_tr, body_tr
    from summaries
    where document_id = ${documentId}::uuid
      and prompt_version = ${promptVersion}
      and style = any(${sql.param(styles as string[])}::text[])
      and audience = any(${sql.param(audiences as string[])}::text[])
      and lifecycle = 'active'
      and body_tr is not null
  `);

  return [...rows].map((r) => ({
    id: r.id,
    style: r.style,
    audience: r.audience,
    subjectTr: r.subject_tr ?? '',
    bodyTr: r.body_tr ?? '',
  }));
}

/** Records that a firm read a summary, so unused variants can be purged first. */
export async function bumpUseCount(db: Database, summaryId: string): Promise<void> {
  await db.execute(sql`
    update summaries set use_count = use_count + 1 where id = ${summaryId}::uuid
  `);
}

/**
 * Find an existing document by the text we just extracted.
 *
 * Called before the classifier, so a document already processed on an earlier
 * run costs neither a classification nor a summarisation the second time.
 */
export async function findDocumentByText(
  db: Database,
  bodyText: string,
): Promise<{ id: string } | null> {
  const rows = await db.execute<{ id: string }>(
    sql`select id from documents where content_hash = ${contentHash(bodyText)}`,
  );
  return rows[0] ? { id: rows[0].id } : null;
}

/**
 * Has this exact URL already been stored?
 *
 * The Gazette pass recognises a repeat by hashing the body, which means it has
 * to download the document first. That is right for a gazette: one issue is read
 * once, and the hash also catches the same instrument republished at a different
 * address.
 *
 * An announcement list is the opposite case. The same ten items sit on it for a
 * week, so hashing-after-fetching would re-download all ten every hour - forty
 * unnecessary requests a day per source, against institutions we have promised
 * to be light on. Asking the database first costs nothing and makes a repeat
 * poll of an unchanged list produce no outbound requests at all.
 */
export async function findDocumentByUrl(
  db: Database,
  sourceUrl: string,
): Promise<{ id: string } | null> {
  const rows = await db.execute<{ id: string }>(
    sql`select id from documents where source_url = ${sourceUrl} limit 1`,
  );
  return rows[0] ? { id: rows[0].id } : null;
}

/**
 * Has this collection already been read - is any of its parts stored?
 *
 * A split bulletin is stored as its parts (`…/bulten.pdf#karar-1`), never under
 * its own URL, so an exact lookup never finds it and the bulletin was fetched
 * again on every full read of its list. Its parts are processed together, in
 * one pass, so one stored part means the bulletin was read.
 */
export async function findCollectionByUrl(
  db: Database,
  collectionUrl: string,
): Promise<{ id: string } | null> {
  // Wildcards in a URL are literal here: an underscore in a path must not match
  // any character. `!` is the escape character, so it is escaped too.
  const prefix = `${collectionUrl.replace(/[!%_]/g, (c) => `!${c}`)}#%`;
  const rows = await db.execute<{ id: string }>(sql`
    select id from documents
     where source_url = ${collectionUrl} or source_url like ${prefix} escape '!'
     limit 1
  `);
  return rows[0] ? { id: rows[0].id } : null;
}
