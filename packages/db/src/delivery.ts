import { sql } from 'drizzle-orm';
import type { Database } from './client.js';
import { withTenant } from './client.js';

/**
 * Reads and writes for the sending path.
 *
 * Composing them - loading the items, rendering the digest, calling the
 * provider - happens in the worker, which is the only layer allowed to know
 * about both the database and the mail package. This file does no rendering and
 * no sending; it answers questions and records outcomes.
 */

export interface PendingItem extends Record<string, unknown> {
  item_id: string;
  draft_id: string;
  recipient_id: string;
  is_critical: boolean;

  recipient_email: string;
  unsubscribe_token: string;

  title: string;
  body_tr: string;
  /** `en` or `de` when the client reads English or German. */
  recipient_language: string;
  /**
   * The approved text in the client's language, for a reader of a draft approved
   * with it; null otherwise - including for a reader of a draft approved before
   * they read that language, who receives the Turkish that was approved.
   */
  subject_translated: string | null;
  body_translated: string | null;
  source_name_tr: string;
  source_url: string;
  official_ref: string | null;
  published_at: string | null;
}

/**
 * Everything waiting to go out for one firm, with the text already resolved.
 *
 * `coalesce(d.body_tr, s.body_tr)` is the copy-on-write rule made concrete: the
 * firm's edit if they made one, the shared summary otherwise. Sending the
 * machine's wording after a lawyer rewrote it would be the single most damaging
 * bug in the product.
 *
 * Recipients who have left are excluded here rather than filtered later. This is
 * the second gate: hours can pass between approval and the digest, and an
 * opt-out that arrived in between must win.
 */
export async function loadPendingItems(
  db: Database,
  orgId: string,
  options: { immediateOnly: boolean },
): Promise<PendingItem[]> {
  return withTenant(db, orgId, async (tx) => {
    const rows = await tx.execute<PendingItem>(sql`
      select
        di.id            as item_id,
        di.draft_id,
        di.recipient_id,
        di.is_critical,
        r.email          as recipient_email,
        r.unsubscribe_token,
        doc.title,
        coalesce(d.body_tr, s.body_tr) as body_tr,
        r.language       as recipient_language,
        case when r.language = 'en' and d.approved_en then d.subject_en
             when r.language = 'de' and d.approved_de then d.subject_de end as subject_translated,
        case when r.language = 'en' and d.approved_en then d.body_en
             when r.language = 'de' and d.approved_de then d.body_de end as body_translated,
        src.name_tr      as source_name_tr,
        doc.source_url,
        doc.official_ref,
        doc.published_at
      from delivery_items di
      join drafts d      on d.id = di.draft_id
      join summaries s   on s.id = d.summary_id
      join documents doc on doc.id = d.document_id
      join sources src   on src.id = doc.source_id
      join recipients r  on r.id = di.recipient_id
      where di.status = 'pending'
        and (${options.immediateOnly} = false or di.is_critical = true)
        -- The second gate. An opt-out or a bounce that arrived after approval
        -- outranks the approval: consent is current, not historical.
        and r.opted_out_at is null
        and r.deleted_at is null
        and not exists (
          select 1 from suppression_list sl
          where sl.org_id = r.org_id and sl.email_hash = app.suppression_hash(r.email)
        )
        and coalesce(d.body_tr, s.body_tr) is not null
      order by di.recipient_id, di.is_critical desc, di.created_at
    `);
    return [...rows];
  });
}

/** Items whose recipient has left since approval. Cancelled, never sent. */
export async function cancelItemsForDepartedRecipients(
  db: Database,
  orgId: string,
): Promise<number> {
  return withTenant(db, orgId, async (tx) => {
    const rows = await tx.execute<{ id: string }>(sql`
      update delivery_items di
         set status = 'cancelled',
             cancelled_reason = 'Alıcı abonelikten çıktı veya bastırma listesinde.'
        from recipients r
       where r.id = di.recipient_id
         and di.org_id = ${orgId}::uuid
         and di.status = 'pending'
         and (
           r.opted_out_at is not null
           or r.deleted_at is not null
           or exists (
             select 1 from suppression_list sl
             where sl.org_id = r.org_id and sl.email_hash = app.suppression_hash(r.email)
           )
         )
      returning di.id
    `);
    return rows.length;
  });
}

export interface CreateDeliveryInput {
  recipientId: string;
  emailAccountId: string;
  subjectTr: string;
  /** Istanbul local date, `YYYY-MM-DD`. */
  digestDate: string;
  isImmediate: boolean;
  itemIds: readonly string[];
}

export type CreateDeliveryResult =
  | { created: true; deliveryId: string }
  /** Today's digest already exists for this client; the bundler ran twice. */
  | { created: false; reason: 'already_bundled' };

/**
 * Open one email and attach the items it contains.
 *
 * The unique index on (recipient_id, digest_date) is doing real work: a bundler
 * that runs twice - a retry, a second worker, a cron overlap - must not send a
 * client the same digest again, and a duplicate is the mistake a client notices
 * immediately. The conflict is treated as "already handled", not as an error.
 */
export async function createDelivery(
  db: Database,
  orgId: string,
  input: CreateDeliveryInput,
): Promise<CreateDeliveryResult> {
  return withTenant(db, orgId, async (tx) => {
    const inserted = await tx.execute<{ id: string }>(sql`
      insert into deliveries
        (org_id, recipient_id, email_account_id, subject_tr, digest_date, is_immediate)
      values (
        ${orgId}::uuid, ${input.recipientId}::uuid, ${input.emailAccountId}::uuid,
        ${input.subjectTr}, ${input.digestDate}::date, ${input.isImmediate}
      )
      on conflict do nothing
      returning id
    `);

    const deliveryId = inserted[0]?.id;
    if (!deliveryId) return { created: false, reason: 'already_bundled' };

    await tx.execute(sql`
      update delivery_items
         set delivery_id = ${deliveryId}::uuid, status = 'bundled'
       where id = any(${sql.param(input.itemIds as string[])}::uuid[])
         and status = 'pending'
    `);

    return { created: true, deliveryId };
  });
}

export interface SendableDelivery extends Record<string, unknown> {
  delivery_id: string;
  subject_tr: string;
  recipient_email: string;
  unsubscribe_token: string;
  attempt_count: number;
  sender_address: string;
  /** The firm's SMTP connection. The password is sealed; only the worker opens it. */
  smtp_host: string;
  smtp_port: number;
  smtp_security: 'tls' | 'starttls';
  smtp_username: string;
  smtp_password_ciphertext: string;
  smtp_allow_invalid_cert: boolean;
  token_key_version: number;
  daily_send_limit: number;
  email_account_id: string;
  sent_today: number;
  reply_to_address: string | null;
  /** `#rrggbb`, or null for none. */
  brand_color: string | null;
  /** How the delivery is worded: a weekly compilation or an evening digest. */
  digest_cadence: 'daily' | 'weekly';
  /** Sent on approval rather than with the digest. */
  is_immediate: boolean;
  privacy_notice_url: string | null;
  /** The firm's own domain when verified, otherwise ours. */
  unsubscribe_base: string;
}

/**
 * Load a delivery for sending, with every gate re-checked.
 *
 * Not one of these checks is redundant with the bundler. Hours can pass between
 * bundling and sending, and in that time a client can opt out, a firm's
 * subscription can lapse, and an account can reach its daily ceiling. Consent is a current
 * fact; treating it as something established earlier is how a system sends mail
 * to somebody who has already asked it to stop.
 */
export async function loadSendableDelivery(
  db: Database,
  orgId: string,
  deliveryId: string,
  /** Our own base URL, used when the firm has not verified a domain of its own. */
  defaultBase: string,
): Promise<SendableDelivery | null> {
  return withTenant(db, orgId, async (tx) => {
    const rows = await tx.execute<SendableDelivery>(sql`
      select
        del.id             as delivery_id,
        del.subject_tr,
        del.attempt_count,
        r.email            as recipient_email,
        r.unsubscribe_token,
        ea.id              as email_account_id,
        ea.email_address   as sender_address,
        ea.smtp_host,
        ea.smtp_port,
        ea.smtp_security::text as smtp_security,
        ea.smtp_username,
        ea.smtp_password_ciphertext,
        ea.smtp_allow_invalid_cert,
        ea.token_key_version,
        ea.daily_send_limit,
        ods.reply_to_address,
        ods.brand_color,
        coalesce(ods.digest_cadence, 'daily') as digest_cadence,
        del.is_immediate,
        ods.privacy_notice_url,
        -- Resolved in SQL so the fallback cannot be forgotten at a call site: a
        -- firm mid-setup would otherwise get a link to a domain that does not
        -- answer yet, and an opt-out that 404s is worse than one carrying our name.
        app.unsubscribe_base(del.org_id, ${defaultBase}) as unsubscribe_base,
        (
          select count(*) from deliveries d2
          where d2.email_account_id = ea.id
            and d2.status = 'sent'
            and d2.sent_at >= date_trunc('day', now() at time zone 'Europe/Istanbul')
                              at time zone 'Europe/Istanbul'
        )::int as sent_today
      from deliveries del
      join recipients r      on r.id = del.recipient_id
      join organizations o   on o.id = del.org_id
      join email_accounts ea on ea.id = del.email_account_id and ea.revoked_at is null
      left join org_delivery_settings ods on ods.org_id = del.org_id
      where del.id = ${deliveryId}::uuid
        -- The worker's connection ignores row-level security; the pair on the
        -- queue has to agree with the row, not just with itself.
        and del.org_id = ${orgId}::uuid
        and del.status in ('pending', 'sending')
        -- Re-checked, not inherited from the bundler.
        and r.opted_out_at is null
        and r.deleted_at is null
        and not exists (
          select 1 from suppression_list sl
          where sl.org_id = r.org_id and sl.email_hash = app.suppression_hash(r.email)
        )
        and app.org_has_entitlement(${orgId}::uuid, 'client_delivery.enabled')
    `);
    return rows[0] ?? null;
  });
}

/** The drafts inside one bundled delivery, in the order they were approved. */
export async function loadDeliveryEntries(
  db: Database,
  orgId: string,
  deliveryId: string,
): Promise<PendingItem[]> {
  return withTenant(db, orgId, async (tx) => {
    const rows = await tx.execute<PendingItem>(sql`
      select
        di.id as item_id, di.draft_id, di.recipient_id, di.is_critical,
        r.email as recipient_email, r.unsubscribe_token,
        doc.title, coalesce(d.body_tr, s.body_tr) as body_tr,
        r.language as recipient_language,
        case when r.language = 'en' and d.approved_en then d.subject_en
             when r.language = 'de' and d.approved_de then d.subject_de end as subject_translated,
        case when r.language = 'en' and d.approved_en then d.body_en
             when r.language = 'de' and d.approved_de then d.body_de end as body_translated,
        src.name_tr as source_name_tr, doc.source_url, doc.official_ref, doc.published_at
      from delivery_items di
      join drafts d      on d.id = di.draft_id
      join summaries s   on s.id = d.summary_id
      join documents doc on doc.id = d.document_id
      join sources src   on src.id = doc.source_id
      join recipients r  on r.id = di.recipient_id
      where di.delivery_id = ${deliveryId}::uuid
        and di.org_id = ${orgId}::uuid
      order by di.is_critical desc, di.created_at
    `);
    return [...rows];
  });
}

/**
 * Take the delivery, immediately before handing it to the provider.
 *
 * The step that was missing. A delivery went pending -> (provider call) -> sent
 * with nothing recorded in between, so a worker dying after Gmail accepted the
 * message and before the row was updated left it `pending` for the next worker
 * to send again - a duplicate on every crash, not a rare race.
 *
 * It is also where consent is enforced now. `loadSendableDelivery` re-checks the
 * gates and is right to, but a check that lives in one query is one a second
 * code path forgets; the trigger on this transition refuses an opted-out,
 * deleted or suppressed recipient whatever the caller believed.
 *
 * False means somebody else holds it, or the gates closed. Both are ordinary and
 * neither is worth an alert: the next pass re-reads the gates and cancels the
 * delivery if they are still shut.
 */
export async function claimDeliveryForSending(
  db: Database,
  orgId: string,
  deliveryId: string,
): Promise<boolean> {
  return withTenant(db, orgId, async (tx) => {
    const rows = await tx.execute<{ claimed: boolean }>(sql`
      select app.claim_delivery_for_sending(${deliveryId}::uuid) as claimed
    `);
    return rows[0]?.claimed === true;
  });
}

export async function markDeliverySent(
  db: Database,
  orgId: string,
  deliveryId: string,
  providerMessageId: string,
): Promise<void> {
  await withTenant(db, orgId, async (tx) => {
    await tx.execute(sql`
      update deliveries
         set status = 'sent', sent_at = now(), provider_message_id = ${providerMessageId},
             attempt_count = attempt_count + 1
       where id = ${deliveryId}::uuid
    `);
    await tx.execute(sql`
      update delivery_items set status = 'sent' where delivery_id = ${deliveryId}::uuid
    `);
    // The evidence row, in the log that the application cannot rewrite. Never the
    // address: a pseudonym is enough to answer "did you tell my client?".
    await tx.execute(sql`
      insert into audit_log (org_id, actor_user_id, action, subject_type, subject_id, metadata)
      values (
        ${orgId}::uuid, NULL, 'delivery.sent', 'deliveries', ${deliveryId}::uuid,
        ${JSON.stringify({ providerMessageId })}::jsonb
      )
    `);
  });
}

export async function markDeliveryFailed(
  db: Database,
  orgId: string,
  deliveryId: string,
  reason: string,
  options: { permanent: boolean },
): Promise<void> {
  await withTenant(db, orgId, async (tx) => {
    await tx.execute(sql`
      update deliveries
         set status = ${options.permanent ? 'failed' : 'pending'}::delivery_status,
             failure_reason = ${reason.slice(0, 500)},
             attempt_count = attempt_count + 1
       where id = ${deliveryId}::uuid
    `);
    await tx.execute(sql`
      insert into audit_log (org_id, actor_user_id, action, subject_type, subject_id, metadata)
      values (
        ${orgId}::uuid, NULL, 'delivery.failed', 'deliveries', ${deliveryId}::uuid,
        ${JSON.stringify({ permanent: options.permanent, reason: reason.slice(0, 200) })}::jsonb
      )
    `);
  });
}

/**
 * A gate closed between bundling and sending. Not an error: an opt-out arriving
 * in that window is the system working, and alerting on it would train an
 * operator to ignore the channel.
 */
export async function cancelDelivery(
  db: Database,
  orgId: string,
  deliveryId: string,
  reason: string,
): Promise<void> {
  await withTenant(db, orgId, async (tx) => {
    await tx.execute(sql`
      update deliveries
         set status = 'cancelled', failure_reason = ${reason.slice(0, 500)}
       where id = ${deliveryId}::uuid
    `);
    await tx.execute(sql`
      update delivery_items
         set status = 'cancelled', cancelled_reason = ${reason.slice(0, 500)}
       where delivery_id = ${deliveryId}::uuid and status <> 'sent'
    `);
  });
}

/** The firm's live sending account, or null when nobody has connected one. */
export async function activeEmailAccountId(
  db: Database,
  orgId: string,
): Promise<string | null> {
  return withTenant(db, orgId, async (tx) => {
    const rows = await tx.execute<{ id: string }>(sql`
      select id from email_accounts
      where revoked_at is null and org_id = ${orgId}::uuid
      limit 1
    `);
    return rows[0]?.id ?? null;
  });
}

/**
 * Honour an unsubscribe: stop the mail, block the address, erase the person.
 *
 * All of it happens inside `app.honour_unsubscribe`, in one transaction, and
 * that is deliberate rather than tidy. The four writes used to be issued from
 * here one after another, and the failure mode of getting half-way through is
 * specific: the opt-out is recorded, a queued email is left in place, and the
 * next worker pass sends one more message to somebody who has just said stop.
 *
 * Since 2026-09-25 it also erases the client, because that is what the link in
 * the email now promises. The block survives them - `suppression_list` holds a
 * salted hash, so re-importing a spreadsheet next month still cannot reach
 * somebody who left - and the `deliveries` rows survive too, because ETK puts
 * the burden of proving consent on the firm for three years. What does not
 * survive is the address, the profile and the consent note.
 *
 * On the owner connection. This is called from the one unauthenticated endpoint
 * in the product: there is no session, no tenant context and no user, and the
 * token in the URL is the entire credential.
 *
 * Idempotent. A second click, a prefetching mail client and a retry all reach
 * the same state; the second call finds no such token, because the erasure
 * rewrote it, and "not found" is exactly what a stranger's guess also gets.
 */
export async function honourUnsubscribe(
  db: Database,
  token: string,
): Promise<{ found: boolean; erased: boolean }> {
  const rows = await db.execute<{ found: boolean; erased: boolean }>(sql`
    select * from app.honour_unsubscribe(${token})
  `);
  const row = rows[0];
  return { found: row?.found === true, erased: row?.erased === true };
}
