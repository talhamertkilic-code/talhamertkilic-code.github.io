import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { ValidationError, pseudonymiseEmail } from '@mr/core';
import type { Database } from './client.js';
import { withTenant } from './client.js';

/**
 * A law firm's client list.
 *
 * Three fields and no more: address, name, segment (CLAUDE.md red line #6). The
 * schema has no column for a phone number or an identity number precisely so
 * that nobody can fill one in later - what cannot be stored cannot leak, cannot
 * be subpoenaed, and cannot appear in an access request.
 *
 * Every write is gated twice over: the restrictive policy on `recipients`
 * requires the Büro package, and the queries below name the org explicitly. A
 * Solo firm reaching this code gets nothing, which is the ordinary path rather
 * than an error.
 */

export type Segment = 'entrepreneur' | 'investor';
export type ConsentSource = 'existing_client' | 'written' | 'iys' | 'web_form';

const SEGMENTS: readonly Segment[] = ['entrepreneur', 'investor'];
const CONSENT_SOURCES: readonly ConsentSource[] = ['existing_client', 'written', 'iys', 'web_form'];

export interface ClientRow {
  id: string;
  email: string;
  fullName: string | null;
  segments: Segment[];
  topicInterests: string[];
  consentSource: ConsentSource;
  consentAt: Date;
  optedOutAt: Date | null;
  suppressed: boolean;
  createdAt: Date;
}

export interface AddClientInput {
  email: string;
  fullName?: string | undefined;
  segments: readonly Segment[];
  topicInterests?: readonly string[] | undefined;
  /** ETK puts the burden of proving consent on the firm; this is that record. */
  consentSource: ConsentSource;
  /** A short note - "2024 vekaletnamesi", "web formu 12.03" - never a document. */
  consentEvidence?: string | undefined;
  userId: string;
}

/**
 * Validation, before anything reaches the database.
 *
 * The database has CHECK constraints for all of this and they are the real
 * control. These exist so a firm typing an address wrong gets a sentence they
 * can act on rather than a constraint name.
 */
function validate(input: AddClientInput): void {
  const email = input.email.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    throw new ValidationError('Geçerli bir e-posta adresi girin.');
  }
  if (input.segments.length === 0) {
    throw new ValidationError(
      'En az bir segment seçin. Segment, müvekkile hangi mevzuatın gideceğini belirler; ' +
        'boş bırakılırsa hiçbir şey gönderilmez.',
    );
  }
  if (input.segments.some((s) => !SEGMENTS.includes(s))) {
    throw new ValidationError(`Segment yalnızca ${SEGMENTS.join(' veya ')} olabilir.`);
  }
  if (!CONSENT_SOURCES.includes(input.consentSource)) {
    throw new ValidationError(`Onay kaynağı ${CONSENT_SOURCES.join(' | ')} değerlerinden biri olmalı.`);
  }
  if (input.fullName && input.fullName.length > 200) {
    throw new ValidationError('Ad soyad 200 karakteri aşamaz.');
  }
}

/**
 * Add a client.
 *
 * The unsubscribe token is a uuid rather than anything derived from the address:
 * it is printed in every email and appears in browser history and mail-provider
 * logs, so it must reveal nothing about who it belongs to and must survive the
 * address being erased.
 *
 * Re-adding somebody who previously opted out is refused rather than silently
 * reviving them. Their choice outranks a firm's list import, and a system that
 * quietly reverses it will send mail to somebody who already said stop.
 */
export async function addClient(
  db: Database,
  orgId: string,
  input: AddClientInput,
): Promise<ClientRow> {
  validate(input);
  const email = input.email.trim().toLowerCase();

  return withTenant(db, orgId, async (tx) => {
    const suppressed = await tx.execute<{ n: number }>(sql`
      select count(*)::int as n from suppression_list
      where org_id = ${orgId}::uuid and email = ${email}
    `);
    if ((suppressed[0]?.n ?? 0) > 0) {
      throw new ValidationError(
        'Bu adres bastırma listesinde: daha önce abonelikten çıkmış, şikayet etmiş ' +
          'veya e-posta sert şekilde geri dönmüş. Yeniden eklenemez.',
      );
    }

    const rows = await tx.execute<Record<string, unknown>>(sql`
      insert into recipients
        (org_id, email, full_name, segments, topic_interests,
         consent_source, consent_evidence, unsubscribe_token)
      values (
        ${orgId}::uuid, ${email}, ${input.fullName?.trim() || null},
        ${sql.param([...input.segments])}::text[],
        ${sql.param([...(input.topicInterests ?? [])])}::text[],
        ${input.consentSource}::consent_source,
        ${input.consentEvidence?.slice(0, 500) ?? null},
        ${randomUUID()}
      )
      -- Re-adding an existing client updates them rather than failing, except for
      -- an opt-out, which the WHERE below refuses to overwrite.
      on conflict (org_id, email) do update
        set full_name = excluded.full_name,
            segments = excluded.segments,
            topic_interests = excluded.topic_interests,
            deleted_at = null
        where recipients.opted_out_at is null
      returning id, email, full_name, segments, topic_interests,
                consent_source::text as consent_source, consent_at, opted_out_at, created_at
    `);

    const row = rows[0];
    if (!row) {
      throw new ValidationError(
        'Bu müvekkil daha önce abonelikten çıkmış. Kaydı yeniden açmak için ' +
          'kendisinden yeni bir onay alınması gerekir.',
      );
    }

    await tx.execute(sql`
      insert into audit_log (org_id, actor_user_id, action, subject_type, subject_id, metadata)
      values (
        ${orgId}::uuid, ${input.userId}::uuid, 'recipient.created', 'recipients',
        ${String(row.id)}::uuid,
        -- A pseudonym, never the address. The audit log correlates actions; it is
        -- not a second copy of the client list, and it outlives the client row.
        ${JSON.stringify({
          subject: pseudonymiseEmail(email),
          consentSource: input.consentSource,
          segments: input.segments,
        })}::jsonb
      )
    `);

    return toClientRow(row, false);
  });
}

export interface ListClientsOptions {
  /** Substring of address or name. */
  search?: string | undefined;
  segment?: Segment | undefined;
  /** Include people who have opted out. Off by default: they are history. */
  includeOptedOut?: boolean | undefined;
  limit?: number;
  offset?: number;
}

export async function listClients(
  db: Database,
  orgId: string,
  options: ListClientsOptions = {},
): Promise<{ clients: ClientRow[]; total: number }> {
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
  const offset = Math.max(options.offset ?? 0, 0);
  // Escaped, so a client searching for "%" does not match their whole list.
  const search = options.search?.trim()
    ? `%${options.search.trim().replace(/[%_\\]/g, (c) => `\\${c}`)}%`
    : null;

  return withTenant(db, orgId, async (tx) => {
    const where = sql`
      r.org_id = ${orgId}::uuid
      and r.deleted_at is null
      and r.email not like '%@erased.invalid'
      and (${options.includeOptedOut === true} or r.opted_out_at is null)
      and (${search}::text is null or r.email ilike ${search} or r.full_name ilike ${search})
      and (${options.segment ?? null}::text is null
           or ${options.segment ?? null}::text = any(r.segments))
    `;

    const rows = await tx.execute<Record<string, unknown>>(sql`
      select r.id, r.email, r.full_name, r.segments, r.topic_interests,
             r.consent_source::text as consent_source, r.consent_at, r.opted_out_at, r.created_at,
             exists (
               select 1 from suppression_list s
               where s.org_id = r.org_id and s.email = r.email
             ) as suppressed
      from recipients r
      where ${where}
      order by r.email
      limit ${limit} offset ${offset}
    `);

    const counted = await tx.execute<{ n: number }>(sql`
      select count(*)::int as n from recipients r where ${where}
    `);

    return {
      clients: [...rows].map((r) => toClientRow(r, r.suppressed === true)),
      total: Number(counted[0]?.n ?? 0),
    };
  });
}

export interface UpdateClientInput {
  clientId: string;
  fullName?: string | null | undefined;
  segments?: readonly Segment[] | undefined;
  topicInterests?: readonly string[] | undefined;
  userId: string;
}

/**
 * Change what a client is interested in.
 *
 * The address is deliberately not editable. Changing it would move the consent
 * record, the suppression check and the delivery history onto a different person
 * while keeping the same row - so a new address is a new client, with its own
 * consent.
 */
export async function updateClient(
  db: Database,
  orgId: string,
  input: UpdateClientInput,
): Promise<ClientRow | null> {
  if (input.segments && (input.segments.length === 0 || input.segments.some((s) => !SEGMENTS.includes(s)))) {
    throw new ValidationError(`Segment yalnızca ${SEGMENTS.join(' veya ')} olabilir ve boş bırakılamaz.`);
  }

  return withTenant(db, orgId, async (tx) => {
    const rows = await tx.execute<Record<string, unknown>>(sql`
      update recipients set
        full_name = coalesce(${input.fullName === undefined ? null : input.fullName}, full_name),
        segments = coalesce(${input.segments ? sql.param([...input.segments]) : null}::text[], segments),
        topic_interests = coalesce(
          ${input.topicInterests ? sql.param([...input.topicInterests]) : null}::text[],
          topic_interests
        )
      where id = ${input.clientId}::uuid and org_id = ${orgId}::uuid and deleted_at is null
      returning id, email, full_name, segments, topic_interests,
                consent_source::text as consent_source, consent_at, opted_out_at, created_at
    `);

    const row = rows[0];
    if (!row) return null;

    await tx.execute(sql`
      insert into audit_log (org_id, actor_user_id, action, subject_type, subject_id, metadata)
      values (
        ${orgId}::uuid, ${input.userId}::uuid, 'recipient.updated', 'recipients',
        ${input.clientId}::uuid,
        ${JSON.stringify({
          fields: [
            input.fullName !== undefined ? 'fullName' : null,
            input.segments ? 'segments' : null,
            input.topicInterests ? 'topicInterests' : null,
          ].filter(Boolean),
        })}::jsonb
      )
    `);

    return toClientRow(row, false);
  });
}

/**
 * Remove a client from the list.
 *
 * Soft, and that is not a shortcut. `deliveries` references this row with
 * ON DELETE RESTRICT because those rows are the firm's ETK proof for three
 * years, so a hard delete is impossible while any exists. The row stops being
 * used immediately; the retention sweep erases the person in place once the
 * period elapses, and a client asking to be erased now goes through the KVKK
 * endpoint instead of this one.
 */
export async function removeClient(
  db: Database,
  orgId: string,
  input: { clientId: string; userId: string },
): Promise<{ removed: boolean }> {
  return withTenant(db, orgId, async (tx) => {
    const rows = await tx.execute<{ id: string }>(sql`
      update recipients set deleted_at = now()
      where id = ${input.clientId}::uuid and org_id = ${orgId}::uuid and deleted_at is null
      returning id
    `);
    if (rows.length === 0) return { removed: false };

    // Anything already queued for them stops here. Removing a client and then
    // sending them the evening digest is the kind of thing a firm hears about
    // from the client rather than from us.
    await tx.execute(sql`
      update delivery_items
         set status = 'cancelled', cancelled_reason = 'Müvekkil listeden çıkarıldı.'
       where recipient_id = ${input.clientId}::uuid
         and org_id = ${orgId}::uuid
         and status in ('pending', 'bundled')
    `);

    await tx.execute(sql`
      insert into audit_log (org_id, actor_user_id, action, subject_type, subject_id, metadata)
      values (
        ${orgId}::uuid, ${input.userId}::uuid, 'recipient.deleted', 'recipients',
        ${input.clientId}::uuid, '{"soft":true}'::jsonb
      )
    `);

    return { removed: true };
  });
}

function toClientRow(row: Record<string, unknown>, suppressed: boolean): ClientRow {
  return {
    id: String(row.id),
    email: String(row.email),
    fullName: (row.full_name as string | null) ?? null,
    segments: ((row.segments as string[]) ?? []) as Segment[],
    topicInterests: (row.topic_interests as string[]) ?? [],
    consentSource: String(row.consent_source) as ConsentSource,
    consentAt: new Date(String(row.consent_at)),
    optedOutAt: row.opted_out_at ? new Date(String(row.opted_out_at)) : null,
    suppressed,
    createdAt: new Date(String(row.created_at)),
  };
}
