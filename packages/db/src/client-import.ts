import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { ValidationError, pseudonymiseEmail } from '@mr/core';
import type { Database } from './client.js';
import { withTenant } from './client.js';
import { validateProfile, type ConsentSource } from './clients.js';

/**
 * A firm's client list, arriving as a spreadsheet.
 *
 * A firm with forty clients will not type forty addresses, and a product that
 * makes them is a product they try once. So the list can arrive in one go - but
 * the rules for one client hold for each of the forty:
 *
 * - every row is validated on its own, and a bad row is reported by number, not
 *   by failing the file;
 * - consent is recorded for every row, from one declaration covering the batch
 *   (ETK puts the burden of proof on the firm): each client's row carries the
 *   consent source, and each gets its own audit line naming the declaration and
 *   the batch it came in with;
 * - an address that opted out or is suppressed is never revived by an import -
 *   a person's "stop" outranks a firm's spreadsheet;
 * - the package's client ceiling holds, and holds for the whole file: an import
 *   either fits or is refused before anything is written, because a list that is
 *   half imported is a list nobody can reason about.
 *
 * The spreadsheet itself never reaches us. The panel reads it in the browser and
 * sends only the address and the labels for each row - a column of names or
 * phone numbers in the firm's file stays on the firm's computer.
 */

export interface ImportRow {
  email: string;
  segments: readonly string[];
  topicInterests?: readonly string[] | undefined;
  sectors?: readonly string[] | undefined;
  licenses?: readonly string[] | undefined;
  language?: string | undefined;
}

export interface ImportClientsInput {
  rows: readonly ImportRow[];
  consentSource: ConsentSource;
  /** One note for the batch: where the consents are kept. Never a document. */
  consentEvidence?: string | undefined;
  /** Rows for clients already on the list: update their segments and profile, or leave them. */
  updateExisting: boolean;
  /** Validate and count, write nothing. */
  dryRun: boolean;
  userId: string;
}

export type ImportOutcome = 'add' | 'update' | 'skip';

export interface ImportRowResult {
  /** 1-based, as the firm's spreadsheet numbers its data rows. */
  row: number;
  email: string;
  outcome: ImportOutcome;
  /** Why a row is skipped, in a sentence the firm can act on. */
  reasonTr?: string;
}

export interface ImportResult {
  dryRun: boolean;
  rows: ImportRowResult[];
  added: number;
  updated: number;
  skipped: number;
  /** The package's ceiling and how many places are taken, before this import. */
  limit: number | null;
  inUse: number;
  /** How many new clients would not fit. Zero when the import fits. */
  overLimitBy: number;
}

export const MAX_IMPORT_ROWS = 2_000;

const SEGMENTS: readonly string[] = ['entrepreneur', 'investor'];
const CONSENT_SOURCES: readonly ConsentSource[] = ['existing_client', 'written', 'iys', 'web_form'];
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** Why a row cannot be imported, or null when it can. Pure, so the rules are testable without a database. */
export function rowProblem(row: ImportRow): string | null {
  const email = row.email.trim().toLowerCase();
  if (!EMAIL.test(email) || email.length > 320) return 'Geçerli bir e-posta adresi değil.';
  if (row.segments.length === 0) return 'Segment yok: yatırımcı, girişimci ya da ikisi.';
  const badSegment = row.segments.find((s) => !SEGMENTS.includes(s));
  if (badSegment !== undefined) return `Tanınmayan segment: ${badSegment}.`;
  try {
    validateProfile(row);
  } catch (error) {
    if (error instanceof ValidationError) return error.message;
    throw error;
  }
  return null;
}

export async function importClients(
  db: Database,
  orgId: string,
  input: ImportClientsInput,
): Promise<ImportResult> {
  if (input.rows.length === 0) throw new ValidationError('Dosyada müvekkil satırı yok.');
  if (input.rows.length > MAX_IMPORT_ROWS) {
    throw new ValidationError(`Bir seferde en fazla ${MAX_IMPORT_ROWS} satır yüklenebilir.`);
  }
  if (!CONSENT_SOURCES.includes(input.consentSource)) {
    throw new ValidationError(`Onay kaynağı ${CONSENT_SOURCES.join(' | ')} değerlerinden biri olmalı.`);
  }

  return withTenant(db, orgId, async (tx) => {
    // Refused up front, with the reason, rather than by the first insert: the
    // policy and the agreement trigger would say no in a sentence a firm cannot
    // act on, and a preview would not reach them at all.
    const state = await tx.execute<{ entitled: boolean; dpa: boolean; lim: number | null; used: number }>(sql`
      select app.org_has_entitlement(${orgId}::uuid, 'client_delivery.enabled') as entitled,
             (select dpa_accepted_at is not null from organizations where id = ${orgId}::uuid) as dpa,
             app.org_entitlement_limit(${orgId}::uuid, 'recipients.max') as lim,
             app.recipients_in_use(${orgId}::uuid) as used
    `);
    const firm = state[0];
    if (firm?.entitled !== true) {
      throw new ValidationError(
        'Müvekkile gönderim şu an açık değil: aboneliğiniz ya da deneme süreniz sona ermiş olabilir.',
      );
    }
    if (firm.dpa !== true) {
      throw new ValidationError('Önce Veri İşleyen Sözleşmesi onaylanmalı; onaylanana kadar müvekkil eklenemez.');
    }
    const limit = firm.lim === null ? null : Number(firm.lim);
    const inUse = Number(firm.used ?? 0);

    const emails = input.rows.map((r) => r.email.trim().toLowerCase());
    const existing = await tx.execute<{ email: string; opted_out: boolean; deleted: boolean }>(sql`
      select email, (opted_out_at is not null) as opted_out, (deleted_at is not null) as deleted
        from recipients
       where org_id = ${orgId}::uuid and email = any(${sql.param(emails)}::text[])
    `);
    const known = new Map([...existing].map((r) => [r.email, r]));
    // The list holds fingerprints rather than addresses since 2026-09-25, so the
    // question is asked the only way it still can be: hash each address in the
    // file and see which hashes are on the list. `unnest` keeps it to one round
    // trip rather than one per row.
    const suppressedRows = await tx.execute<{ email: string }>(sql`
      select e.email
        from unnest(${sql.param(emails)}::text[]) as e(email)
        join suppression_list sl
          on sl.org_id = ${orgId}::uuid and sl.email_hash = app.suppression_hash(e.email)
    `);
    const suppressed = new Set([...suppressedRows].map((r) => r.email));

    const seen = new Set<string>();
    const results: ImportRowResult[] = input.rows.map((row, i) => {
      const email = emails[i] ?? '';
      const at = { row: i + 1, email };
      const problem = rowProblem(row);
      if (problem) return { ...at, outcome: 'skip', reasonTr: problem };
      if (seen.has(email)) return { ...at, outcome: 'skip', reasonTr: 'Dosyada daha önce geçiyor.' };
      seen.add(email);
      if (suppressed.has(email)) {
        return { ...at, outcome: 'skip', reasonTr: 'Gönderim dışı: abonelikten çıkmış ya da adresi geri dönmüş.' };
      }
      const current = known.get(email);
      if (current?.opted_out) {
        return { ...at, outcome: 'skip', reasonTr: 'Abonelikten çıkmış; yeniden eklemek için yeni onay gerekir.' };
      }
      // A removed client comes back as a new place on the list, with this batch's consent.
      if (current && !current.deleted) {
        return input.updateExisting
          ? { ...at, outcome: 'update' }
          : { ...at, outcome: 'skip', reasonTr: 'Zaten listede.' };
      }
      return { ...at, outcome: 'add' };
    });

    const added = results.filter((r) => r.outcome === 'add').length;
    const updated = results.filter((r) => r.outcome === 'update').length;
    const overLimitBy = limit === null ? 0 : Math.max(0, inUse + added - limit);
    const result: ImportResult = {
      dryRun: input.dryRun,
      rows: results,
      added,
      updated,
      skipped: results.length - added - updated,
      limit,
      inUse,
      overLimitBy,
    };

    if (input.dryRun) return result;
    if (overLimitBy > 0) {
      throw new ValidationError(
        `Bu dosya paketinizin müvekkil sınırını ${overLimitBy} kişi aşıyor (sınır ${limit}, ` +
          `kullanılan ${inUse}). Hiçbir satır eklenmedi; dosyayı bölün ya da paketi yükseltin.`,
      );
    }

    // Ties the rows of one import together in the audit log, so "which clients
    // came in with that declaration" has an answer.
    const batch = randomUUID();

    for (const [i, outcome] of results.entries()) {
      if (outcome.outcome === 'skip') continue;
      const row = input.rows[i];
      if (!row) continue;
      const topics = unique(row.topicInterests);
      const sectors = unique(row.sectors);
      const licenses = unique(row.licenses);
      const language = row.language ?? 'tr';

      if (outcome.outcome === 'update') {
        const touched = await tx.execute<{ id: string }>(sql`
          update recipients set
            segments = ${sql.param(unique(row.segments))}::text[],
            topic_interests = ${sql.param(topics)}::text[],
            sectors = ${sql.param(sectors)}::text[],
            licenses = ${sql.param(licenses)}::text[],
            language = ${language}
          where org_id = ${orgId}::uuid and email = ${outcome.email}
            and deleted_at is null and opted_out_at is null
          returning id
        `);
        await audit(tx, orgId, input.userId, 'recipient.updated', touched[0]?.id, {
          via: 'import',
          batch,
          fields: ['segments', 'topicInterests', 'sectors', 'licenses', 'language'],
        });
        continue;
      }

      // The limit trigger still counts every row: the check above is for the
      // sentence, the trigger is the rule.
      const inserted = await tx.execute<{ id: string }>(sql`
        insert into recipients
          (org_id, email, segments, topic_interests, sectors, licenses, language,
           consent_source, consent_evidence, unsubscribe_token)
        values (
          ${orgId}::uuid, ${outcome.email}, ${sql.param(unique(row.segments))}::text[],
          ${sql.param(topics)}::text[], ${sql.param(sectors)}::text[], ${sql.param(licenses)}::text[],
          ${language}, ${input.consentSource}::consent_source,
          ${input.consentEvidence?.slice(0, 500) ?? null}, ${randomUUID()}
        )
        on conflict (org_id, email) do update
          set segments = excluded.segments,
              topic_interests = excluded.topic_interests,
              sectors = excluded.sectors,
              licenses = excluded.licenses,
              language = excluded.language,
              consent_source = excluded.consent_source,
              consent_evidence = excluded.consent_evidence,
              consent_at = now(),
              deleted_at = null
          where recipients.opted_out_at is null
        returning id
      `);
      // Each client gets its own creation record, as a client added by hand
      // does: consent is evidenced per person, and "this person came in with
      // batch X under that declaration" is the sentence a firm may need.
      await audit(tx, orgId, input.userId, 'recipient.created', inserted[0]?.id, {
        subject: pseudonymiseEmail(outcome.email),
        consentSource: input.consentSource,
        attested: true,
        via: 'import',
        batch,
        segments: unique(row.segments),
        profile: { sectors: sectors.length, licenses: licenses.length, language },
      });
    }

    // Open drafts are re-targeted for the new list: a client added today is
    // suggested for what is already waiting, and one removed is withdrawn from
    // it. Queued, once per burst; approved drafts keep their pinned list.
    await tx.execute(sql`
      select app.enqueue_from_app('fanout', jsonb_build_object('retargetOrgId', ${orgId}::text))
    `);

    return result;
  }, input.userId);
}

/** One audit line. Metadata never carries an address - a pseudonym at most. */
async function audit(
  tx: Database,
  orgId: string,
  userId: string,
  action: 'recipient.created' | 'recipient.updated',
  recipientId: string | undefined,
  metadata: Record<string, unknown>,
): Promise<void> {
  if (!recipientId) return;
  await tx.execute(sql`
    insert into audit_log (org_id, actor_user_id, action, subject_type, subject_id, metadata)
    values (
      ${orgId}::uuid, ${userId}::uuid, ${action}::audit_action, 'recipients', ${recipientId}::uuid,
      ${JSON.stringify(metadata)}::jsonb
    )
  `);
}

function unique(values: readonly string[] | undefined): string[] {
  return [...new Set((values ?? []).map((v) => v.trim()).filter((v) => v.length > 0))];
}
