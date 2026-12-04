import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { LegalDocument } from '@mr/core';
import { withTenant, type Database } from './client.js';

/**
 * The register of what a person and a firm agreed to.
 *
 * Three obligations meet here: the KVKK notice has to be given and the giving
 * has to be provable (articles 10 and 12), the terms have to be accepted, and
 * the DPA has to be signed before the firm holds anybody else's personal data
 * (article 12/2). Until 2026-09-25 the first two were a link in a footer and the
 * third was a bare timestamp that could not say which text it referred to.
 *
 * Everything is written by `app.accept_legal_document`. mr_app may read this
 * table and not write it - evidence a route can insert is evidence a route can
 * be talked into inserting.
 */

export interface LegalAcceptance {
  document: LegalDocument;
  version: string;
  documentUrl: string;
  documentSha256: string;
  acceptedAt: Date;
  /** Who accepted. For the DPA this is always the owner; the database insists. */
  userId: string;
  username: string;
}

/**
 * The fingerprint of the text that was shown.
 *
 * Computed here rather than trusted from the browser: a hash the client sends is
 * a hash the client chooses, and the whole value of this column is that it was
 * taken from the text the server served. The API reads the document from its own
 * copy and hashes that.
 */
export function legalDocumentHash(text: string): string {
  // Line endings normalised for the reason the migration runner normalises
  // them: the same document checked out on Windows and on Linux is the same
  // document, and a fingerprint that disagrees would refuse an honest accept.
  return createHash('sha256').update(text.replace(/\r\n/g, '\n'), 'utf8').digest('hex');
}

/** The version currently on offer, which is the only one that may be accepted. */
export async function currentLegalVersion(
  db: Database,
  document: LegalDocument,
): Promise<string | null> {
  const rows = await db.execute<{ version: string | null }>(sql`
    select app.legal_version(${document}::legal_document) as version
  `);
  return rows[0]?.version ?? null;
}

/**
 * Record an acceptance.
 *
 * The acting user and the firm both come from the session that `withTenant`
 * sets, never from the request body: a parameter naming somebody else is how an
 * assistant accepted the DPA on the owner's behalf on 2026-09-19.
 */
export async function acceptLegalDocument(
  db: Database,
  orgId: string,
  input: {
    userId: string;
    document: LegalDocument;
    version: string;
    documentUrl: string;
    documentSha256: string;
  },
): Promise<Date> {
  return withTenant(
    db,
    orgId,
    async (tx) => {
      const rows = await tx.execute<{ accepted_at: string }>(sql`
        select app.accept_legal_document(
          ${input.document}::legal_document, ${input.version},
          ${input.documentUrl}, ${input.documentSha256}
        ) as accepted_at
      `);
      const at = rows[0]?.accepted_at;
      if (!at) throw new Error('accept_legal_document returned nothing');
      return new Date(at);
    },
    input.userId,
  );
}

/**
 * Everything this firm has ever accepted, newest first.
 *
 * The screen behind "Sözleşmeler" in the panel, and the answer to the question
 * that arrives by letter two years from now. It lists every member's
 * acknowledgements, not only the reader's, because the firm is the party that
 * has to be able to show them.
 */
export async function listLegalAcceptances(
  db: Database,
  orgId: string,
): Promise<LegalAcceptance[]> {
  return withTenant(db, orgId, async (tx) => {
    const rows = await tx.execute<{
      document: LegalDocument;
      version: string;
      document_url: string;
      document_sha256: string;
      accepted_at: string;
      user_id: string;
      username: string;
    }>(sql`
      select a.document::text as document, a.version, a.document_url, a.document_sha256,
             a.accepted_at, a.user_id, u.username
        from legal_acceptances a
        join users u on u.id = a.user_id
       where a.org_id = ${orgId}::uuid
       order by a.accepted_at desc
    `);

    return [...rows].map((row) => ({
      document: row.document,
      version: row.version,
      documentUrl: row.document_url,
      documentSha256: row.document_sha256,
      acceptedAt: new Date(row.accepted_at),
      userId: row.user_id,
      username: row.username,
    }));
  });
}
