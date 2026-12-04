import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import {
  LANGUAGES,
  LICENSES,
  SECTORS,
  ValidationError,
  parseProfileValues,
  pseudonymiseEmail,
  topicSchema,
  type Language,
  type License,
  type Sector,
} from '@mr/core';
import type { Database } from './client.js';
import { withTenant } from './client.js';

/**
 * A law firm's client list.
 *
 * The address, the segments, and a profile made of closed lists - topics,
 * sectors, licences, a language (CLAUDE.md red line #6). No name. The schema has
 * no column for a name, a phone number or an identity number precisely so that
 * nobody can fill one in later - what cannot be stored cannot leak, cannot be
 * subpoenaed, and cannot appear in an access request.
 *
 * Every write is gated twice over: the restrictive policy on `recipients`
 * requires client delivery (every package has it, a lapsed firm does not), and
 * the queries below name the org explicitly. A firm without it gets nothing,
 * which is the ordinary path rather than an error.
 */

export type Segment = 'entrepreneur' | 'investor';
export type ConsentSource = 'existing_client' | 'written' | 'iys' | 'web_form';

const SEGMENTS: readonly Segment[] = ['entrepreneur', 'investor'];
const CONSENT_SOURCES: readonly ConsentSource[] = ['existing_client', 'written', 'iys', 'web_form'];

export interface ClientRow {
  id: string;
  email: string;
  segments: Segment[];
  topicInterests: string[];
  sectors: Sector[];
  licenses: License[];
  language: Language;
  consentSource: ConsentSource;
  consentAt: Date;
  optedOutAt: Date | null;
  suppressed: boolean;
  createdAt: Date;
}

export interface AddClientInput {
  email: string;
  segments: readonly Segment[];
  topicInterests?: readonly string[] | undefined;
  sectors?: readonly string[] | undefined;
  licenses?: readonly string[] | undefined;
  language?: string | undefined;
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
  validateProfile(input);
}

/**
 * The profile, checked against the closed lists.
 *
 * Every unknown value is named in the message, so a firm importing a spreadsheet
 * learns which cell to fix rather than that "something" was wrong.
 */
export function validateProfile(input: {
  topicInterests?: readonly string[] | undefined;
  sectors?: readonly string[] | undefined;
  licenses?: readonly string[] | undefined;
  language?: string | undefined;
}): void {
  const problems: string[] = [];
  const topics = parseProfileValues(input.topicInterests ?? [], topicSchema.options);
  if (topics.invalid.length > 0) problems.push(`tanınmayan konu: ${topics.invalid.join(', ')}`);
  const sectors = parseProfileValues(input.sectors ?? [], SECTORS);
  if (sectors.invalid.length > 0) problems.push(`tanınmayan sektör: ${sectors.invalid.join(', ')}`);
  const licenses = parseProfileValues(input.licenses ?? [], LICENSES);
  if (licenses.invalid.length > 0) problems.push(`tanınmayan lisans: ${licenses.invalid.join(', ')}`);
  if (input.language !== undefined && !(LANGUAGES as readonly string[]).includes(input.language)) {
    problems.push(`dil ${LANGUAGES.join(' veya ')} olmalı`);
  }
  if (problems.length > 0) throw new ValidationError(`Müvekkil profili geçersiz: ${problems.join('; ')}.`);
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
      where org_id = ${orgId}::uuid and email_hash = app.suppression_hash(${email})
    `);
    if ((suppressed[0]?.n ?? 0) > 0) {
      throw new ValidationError(
        'Bu adres bastırma listesinde: daha önce abonelikten çıkmış, şikayet etmiş ' +
          'veya e-posta sert şekilde geri dönmüş. Yeniden eklenemez.',
      );
    }

    const rows = await tx.execute<Record<string, unknown>>(sql`
      insert into recipients
        (org_id, email, segments, topic_interests, sectors, licenses, language,
         consent_source, consent_evidence, unsubscribe_token)
      values (
        ${orgId}::uuid, ${email},
        ${sql.param([...input.segments])}::text[],
        ${sql.param(unique(input.topicInterests))}::text[],
        ${sql.param(unique(input.sectors))}::text[],
        ${sql.param(unique(input.licenses))}::text[],
        ${input.language ?? 'tr'},
        ${input.consentSource}::consent_source,
        ${input.consentEvidence?.slice(0, 500) ?? null},
        ${randomUUID()}
      )
      -- Re-adding an existing client updates them rather than failing, except for
      -- an opt-out, which the WHERE below refuses to overwrite.
      on conflict (org_id, email) do update
        set segments = excluded.segments,
            topic_interests = excluded.topic_interests,
            sectors = excluded.sectors,
            licenses = excluded.licenses,
            language = excluded.language,
            deleted_at = null
        where recipients.opted_out_at is null
      returning id, email, segments, topic_interests, sectors, licenses, language,
                consent_source::text as consent_source, consent_at, opted_out_at, created_at
    `);

    const row = rows[0];
    if (!row) {
      // The promise on the site is absolute - "çıkana bir daha yazılmaz" - so
      // this says what is true rather than pointing at a door that is not
      // there: nothing in the product re-opens an opt-out, by design.
      throw new ValidationError(
        'Bu müvekkil abonelikten çıkmış. Çıkan bir adres listeye geri eklenemez.',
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
          // The profile's shape, not its values: which lists were filled in.
          profile: {
            sectors: (input.sectors ?? []).length,
            licenses: (input.licenses ?? []).length,
            language: input.language ?? 'tr',
          },
        })}::jsonb
      )
    `);

    // Open drafts are re-targeted for the new list: a client added today is
    // suggested for what is already waiting, and one removed is withdrawn from
    // it. Queued, once per burst; approved drafts keep their pinned list.
    await tx.execute(sql`
      select app.enqueue_from_app('fanout', jsonb_build_object('retargetOrgId', ${orgId}::text))
    `);

    return toClientRow(row, false);
  }, input.userId);
}

export interface ListClientsOptions {
  /** Substring of the address. */
  search?: string | undefined;
  segment?: Segment | undefined;
  sector?: Sector | undefined;
  license?: License | undefined;
  language?: Language | undefined;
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
      and (${search}::text is null or r.email ilike ${search})
      and (${options.segment ?? null}::text is null
           or ${options.segment ?? null}::text = any(r.segments))
      and (${options.sector ?? null}::text is null
           or ${options.sector ?? null}::text = any(r.sectors))
      and (${options.license ?? null}::text is null
           or ${options.license ?? null}::text = any(r.licenses))
      and (${options.language ?? null}::text is null or r.language = ${options.language ?? null}::text)
    `;

    const rows = await tx.execute<Record<string, unknown>>(sql`
      select r.id, r.email, r.segments, r.topic_interests, r.sectors, r.licenses, r.language,
             r.consent_source::text as consent_source, r.consent_at, r.opted_out_at, r.created_at,
             exists (
               select 1 from suppression_list s
               where s.org_id = r.org_id and s.email_hash = app.suppression_hash(r.email)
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
  segments?: readonly Segment[] | undefined;
  topicInterests?: readonly string[] | undefined;
  sectors?: readonly string[] | undefined;
  licenses?: readonly string[] | undefined;
  language?: string | undefined;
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
  validateProfile(input);

  return withTenant(db, orgId, async (tx) => {
    const rows = await tx.execute<Record<string, unknown>>(sql`
      update recipients set
        segments = coalesce(${input.segments ? sql.param([...input.segments]) : null}::text[], segments),
        topic_interests = coalesce(
          ${input.topicInterests ? sql.param(unique(input.topicInterests)) : null}::text[],
          topic_interests
        ),
        sectors = coalesce(${input.sectors ? sql.param(unique(input.sectors)) : null}::text[], sectors),
        licenses = coalesce(${input.licenses ? sql.param(unique(input.licenses)) : null}::text[], licenses),
        language = coalesce(${input.language ?? null}::text, language)
      where id = ${input.clientId}::uuid and org_id = ${orgId}::uuid and deleted_at is null
      returning id, email, segments, topic_interests, sectors, licenses, language,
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
            input.segments ? 'segments' : null,
            input.topicInterests ? 'topicInterests' : null,
            input.sectors ? 'sectors' : null,
            input.licenses ? 'licenses' : null,
            input.language ? 'language' : null,
          ].filter(Boolean),
        })}::jsonb
      )
    `);

    // Open drafts are re-targeted for the new list: a client added today is
    // suggested for what is already waiting, and one removed is withdrawn from
    // it. Queued, once per burst; approved drafts keep their pinned list.
    await tx.execute(sql`
      select app.enqueue_from_app('fanout', jsonb_build_object('retargetOrgId', ${orgId}::text))
    `);

    return toClientRow(row, false);
  }, input.userId);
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

    // Open drafts are re-targeted for the new list: a client added today is
    // suggested for what is already waiting, and one removed is withdrawn from
    // it. Queued, once per burst; approved drafts keep their pinned list.
    await tx.execute(sql`
      select app.enqueue_from_app('fanout', jsonb_build_object('retargetOrgId', ${orgId}::text))
    `);

    return { removed: true };
  }, input.userId);
}

/** Trimmed and de-duplicated, so `['bank', 'bank ']` is stored as one value. */
function unique(values: readonly string[] | undefined): string[] {
  return [...new Set((values ?? []).map((v) => v.trim()).filter((v) => v.length > 0))];
}

function toClientRow(row: Record<string, unknown>, suppressed: boolean): ClientRow {
  return {
    id: String(row.id),
    email: String(row.email),
    segments: ((row.segments as string[]) ?? []) as Segment[],
    topicInterests: (row.topic_interests as string[]) ?? [],
    sectors: ((row.sectors as string[]) ?? []) as Sector[],
    licenses: ((row.licenses as string[]) ?? []) as License[],
    language: (row.language === 'en' ? 'en' : 'tr') as Language,
    consentSource: String(row.consent_source) as ConsentSource,
    consentAt: new Date(String(row.consent_at)),
    optedOutAt: row.opted_out_at ? new Date(String(row.opted_out_at)) : null,
    suppressed,
    createdAt: new Date(String(row.created_at)),
  };
}
