import { sql } from 'drizzle-orm';
import {
  ApprovalRefusedError,
  RecipientListChangedError,
  TRANSLATION_LANGUAGES,
  recipientListDigest,
  type TranslationLanguage,
} from '@mr/core';
import type { Database } from './client.js';
import { withTenant } from './client.js';
import { TRANSLATION_COLUMNS, translationIsStale } from './drafts.js';

/** How the refusals name each language. */
const LANGUAGE_TR: Record<TranslationLanguage, { readers: string; text: string; textAcc: string }> = {
  en: { readers: 'İngilizce okuyan', text: 'İngilizce metin', textAcc: 'İngilizce metni' },
  de: { readers: 'Almanca okuyan', text: 'Almanca metin', textAcc: 'Almanca metni' },
};

/**
 * Approving a draft.
 *
 * This is the moment the product stops being an assistant and starts acting on a
 * lawyer's behalf, so it is the one place where nothing may be inferred. Two
 * things are true here that are not true anywhere else in the system:
 *
 *   - approval covers the recipient list as much as the text (red line #2), so
 *     the list is compared against what the lawyer actually saw and then pinned;
 *   - everything commits together. Marking a draft approved and queueing its
 *     deliveries are one transaction, so a crash between them cannot send
 *     something nobody approved, nor silently drop something they did.
 *
 * The database enforces the same rules independently - a trigger on
 * `delivery_items` refuses any row whose draft is not approved. This function is
 * how it is meant to happen; the trigger is what happens when a future code path
 * forgets.
 */

export interface ApproveDraftInput {
  draftId: string;
  /** The lawyer pressing approve. Must be `owner` or `lawyer`, never `assistant`. */
  userId: string;
  /**
   * Exactly the recipients shown on the screen being approved.
   *
   * The caller passes what the lawyer saw, not what it thinks the answer is: if
   * the two have diverged the approval is refused rather than reconciled. A
   * lawyer adding someone by hand writes that row first and then approves.
   */
  expectedRecipientIds: readonly string[];
}

export interface ApprovalResult {
  draftId: string;
  approvedRecipientCount: number;
  /** Rows written to `delivery_items`. Zero without client delivery, which is not a failure. */
  queuedItems: number;
  clientDeliveryEnabled: boolean;
  /** A critical document skips the digest and goes out immediately. */
  isCritical: boolean;
}

const APPROVABLE_STATUSES = ['pending_review', 'edited'];

export async function approveDraft(
  db: Database,
  orgId: string,
  input: ApproveDraftInput,
): Promise<ApprovalResult> {
  return withTenant(db, orgId, async (tx) => {
    // FOR UPDATE: two people pressing approve on the same draft must not both
    // succeed and queue the deliveries twice.
    // The draft id comes from a request; the org id comes from a verified token.
    // Pairing them explicitly means approval cannot cross a tenant even on the
    // owner connection, where row-level security is bypassed by design - and the
    // worker uses exactly that connection.
    const draftRows = await tx.execute<{ status: string; document_id: string }>(sql`
      select status::text as status, document_id
      from drafts
      where id = ${input.draftId}::uuid and org_id = ${orgId}::uuid
      for update
    `);
    const draft = draftRows[0];
    if (!draft) throw new ApprovalRefusedError('Draft not found in this firm.');

    if (!APPROVABLE_STATUSES.includes(draft.status)) {
      throw new ApprovalRefusedError(
        `A draft in state "${draft.status}" cannot be approved.`,
      );
    }

    // An assistant may prepare a draft and may not put a lawyer's name to it.
    const roleRows = await tx.execute<{ role: string }>(sql`
      select role::text as role from memberships
      where org_id = ${orgId}::uuid and user_id = ${input.userId}::uuid
    `);
    const role = roleRows[0]?.role;
    if (role !== 'owner' && role !== 'lawyer') {
      throw new ApprovalRefusedError(
        role
          ? `The "${role}" role may prepare a draft but not approve it.`
          : 'This user is not a member of the firm.',
      );
    }

    // The list as it stands now. `removed_by_lawyer` rows are history, not
    // recipients, so they are excluded from both sides of the comparison.
    const currentRows = await tx.execute<{ recipient_id: string }>(sql`
      select recipient_id from draft_recipients
      where draft_id = ${input.draftId}::uuid
        and org_id = ${orgId}::uuid
        and selection <> 'removed_by_lawyer'
    `);
    const current = [...currentRows].map((r) => r.recipient_id);

    const expectedDigest = recipientListDigest(input.expectedRecipientIds);
    const currentDigest = recipientListDigest(current);
    if (expectedDigest !== currentDigest) {
      // Fan-out may have run in between - a client added that morning, an
      // opt-out arriving. Reconciling silently would put the lawyer's name on an
      // email to somebody they never saw.
      throw new RecipientListChangedError(
        'The recipient list changed since it was shown. Review it again before approving.',
        [...input.expectedRecipientIds],
        current,
      );
    }

    // Readers of English or German on the list: the approval has to cover a text
    // in their language, and that text is copied onto the draft now, so nothing
    // produced later - a new translation, a better prompt - can change what they
    // receive. Each language is checked the same way, and either one refuses.
    const readersOf: Record<TranslationLanguage, number> = { en: 0, de: 0 };
    const pinned: Partial<Record<TranslationLanguage, { subject: string; body: string }>> = {};

    for (const language of TRANSLATION_LANGUAGES) {
      const column = TRANSLATION_COLUMNS[language];
      const rows = await tx.execute<{
        readers: number;
        body_tr: string | null;
        body_tr_edited_at: string | null;
        own_body: string | null;
        own_subject: string | null;
        own_edited_at: string | null;
        machine_subject: string | null;
        machine_body: string | null;
      }>(sql`
        select
          (select count(*)::int from recipients r
            where r.org_id = ${orgId}::uuid and r.language = ${language}
              and r.id = any(${sql.param(current)}::uuid[])) as readers,
          d.body_tr, d.body_tr_edited_at,
          d.${sql.raw(column.body)} as own_body,
          d.${sql.raw(column.subject)} as own_subject,
          d.${sql.raw(column.editedAt)} as own_edited_at,
          t.subject as machine_subject, t.body as machine_body
        from drafts d
        left join lateral (
          select subject, body from summary_translations
           where summary_id = d.summary_id and language = ${language} and status = 'ready'
           order by created_at desc limit 1
        ) t on true
        where d.id = ${input.draftId}::uuid and d.org_id = ${orgId}::uuid
      `);
      const row = rows[0];
      const readers = Number(row?.readers ?? 0);
      readersOf[language] = readers;
      if (!row || readers === 0) continue;

      const words = LANGUAGE_TR[language];
      const stale = translationIsStale({
        trEdited: row.body_tr !== null,
        trEditedAt: row.body_tr_edited_at ? new Date(row.body_tr_edited_at) : null,
        translationEdited: row.own_body !== null,
        translationEditedAt: row.own_edited_at ? new Date(row.own_edited_at) : null,
      });
      if (stale) {
        throw new ApprovalRefusedError(
          `Türkçe metni düzenlediniz; listede ${words.readers} ${readers} müvekkil var. ` +
            `${words.textAcc} de gözden geçirip kaydedin, sonra onaylayın.`,
        );
      }
      const body = row.own_body ?? row.machine_body;
      const subject = row.own_subject ?? row.machine_subject;
      if (!body || !subject) {
        throw new ApprovalRefusedError(
          `Listede ${words.readers} ${readers} müvekkil var ve ${words.text} henüz hazır değil. ` +
            `Çeviri tamamlanınca ya da ${words.textAcc} kendiniz yazınca onaylayabilirsiniz.`,
        );
      }
      pinned[language] = { subject, body };
    }

    await tx.execute(sql`
      update drafts set
        status = 'approved',
        approved_by_user_id = ${input.userId}::uuid,
        approved_at = now(),
        approved_recipient_digest = ${currentDigest},
        approved_recipient_count = ${current.length},
        approved_en = ${pinned.en !== undefined},
        body_en = coalesce(${pinned.en?.body ?? null}, body_en),
        subject_en = coalesce(${pinned.en?.subject ?? null}, subject_en),
        approved_de = ${pinned.de !== undefined},
        body_de = coalesce(${pinned.de?.body ?? null}, body_de),
        subject_de = coalesce(${pinned.de?.subject ?? null}, subject_de)
      where id = ${input.draftId}::uuid and org_id = ${orgId}::uuid
    `);

    const entitled = await tx.execute<{ allowed: boolean }>(sql`
      select app.org_has_entitlement(${orgId}::uuid, 'client_delivery.enabled') as allowed
    `);
    const clientDeliveryEnabled = entitled[0]?.allowed === true;

    const urgencyRows = await tx.execute<{ urgency: string | null }>(sql`
      select t.urgency from document_tags t where t.document_id = ${draft.document_id}::uuid
    `);
    const isCritical = urgencyRows[0]?.urgency === 'critical';

    let queuedItems = 0;

    if (clientDeliveryEnabled && current.length > 0) {
      // One statement rather than a loop: the whole list lands or none of it
      // does, which is the same guarantee the approval itself makes.
      const inserted = await tx.execute<{ id: string }>(sql`
        insert into delivery_items (org_id, draft_id, recipient_id, is_critical)
        select ${orgId}::uuid, ${input.draftId}::uuid, r, ${isCritical}
        from unnest(${sql.param(current)}::uuid[]) as r
        on conflict (draft_id, recipient_id) do nothing
        returning id
      `);
      queuedItems = inserted.length;

      if (isCritical && queuedItems > 0) {
        // Critical items do not wait for the evening digest. Ids only - pgmq
        // archives rather than deletes, so an address written here would outlive
        // the recipient row it belongs to (red line #9).
        //
        // Through app.enqueue_from_app, which the API's role may call: app.enqueue
        // is the worker's, and calling it from the API failed the whole approval
        // (20260914111000).
        await tx.execute(sql`
          select app.enqueue_from_app(
            'deliver',
            jsonb_build_object('bundleForOrgId', ${orgId}::text, 'immediate', true)
          )
        `);
      }
    }

    await tx.execute(sql`
      insert into audit_log (org_id, actor_user_id, action, subject_type, subject_id, metadata)
      values (
        ${orgId}::uuid, ${input.userId}::uuid, 'draft.approved', 'drafts',
        ${input.draftId}::uuid,
        ${JSON.stringify({
          recipientCount: current.length,
          recipientDigest: currentDigest,
          englishReaders: readersOf.en,
          germanReaders: readersOf.de,
          queuedItems,
          clientDeliveryEnabled,
          isCritical,
        })}::jsonb
      )
    `);

    return {
      draftId: input.draftId,
      approvedRecipientCount: current.length,
      queuedItems,
      clientDeliveryEnabled,
      isCritical,
    };
  });
}
