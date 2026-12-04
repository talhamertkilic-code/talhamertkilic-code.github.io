import { sql } from 'drizzle-orm';
import { withTenant, type Database } from './client.js';

/**
 * Partner: the tier priced by conversation.
 *
 * `plans.pricing_mode = 'contact'` has said so since the plans were defined and
 * `users.max` is NULL for Partner because the seat count is negotiated like
 * everything else. What was missing was somewhere for a firm to press.
 *
 * Stored rather than mailed. Our own outbound mail is deliberately off, so a
 * `mailto:` would be the only alternative - and it loses the firm's identity,
 * records nothing, and leaves an unanswered request invisible. A row plus the
 * operator alert channel we already watch is the only version of this that
 * cannot quietly fail.
 */

/**
 * What a firm tells us when it asks. No phone number (2026-09-13): the request
 * comes from a signed-in member, and we answer at the address we already hold.
 */
export interface PartnerInquiryInput {
  messageTr: string | null;
  expectedSeats: number | null;
}

export interface PartnerInquiry {
  id: string;
  status: 'open' | 'contacted' | 'closed';
  messageTr: string | null;
  expectedSeats: number | null;
  createdAt: Date;
  respondedAt: Date | null;
}

/**
 * Ask to talk.
 *
 * Idempotent per firm while a request is open: pressing the button twice is
 * impatience, not a second requirement, and two open rows means one goes
 * unanswered while somebody believes it was handled. A second press updates what
 * they told us.
 *
 * On the request connection with the firm and the actor set. Until 2026-10-06
 * this ran on the API's owner connection, where `app.raise_partner_inquiry`
 * cannot tell a request from the worker and so had nothing to compare the ids
 * against (20261006100000).
 */
export async function requestPartnerConversation(
  db: Database,
  orgId: string,
  userId: string,
  input: PartnerInquiryInput,
): Promise<string> {
  return withTenant(db, orgId, async (tx) => {
    const rows = await tx.execute<{ id: string }>(sql`
      select app.raise_partner_inquiry(
        ${orgId}::uuid, ${userId}::uuid, ${input.messageTr}, ${input.expectedSeats}
      ) as id
    `);

    const id = rows[0]?.id;
    if (!id) throw new Error('partner inquiry was not recorded');
    return id;
  }, userId);
}

/**
 * What this firm has already asked.
 *
 * `internal_note` is deliberately not selected. The row belongs to the firm and
 * the note does not: it is what we wrote to each other about the conversation.
 */
export async function partnerInquiries(
  db: Database,
  orgId: string,
): Promise<PartnerInquiry[]> {
  return withTenant(db, orgId, async (tx) => {
    const rows = await tx.execute<{
      id: string;
      status: 'open' | 'contacted' | 'closed';
      message_tr: string | null;
      expected_seats: number | null;
      created_at: Date;
      responded_at: Date | null;
    }>(sql`
      select id, status::text as status, message_tr, expected_seats, created_at, responded_at
      from partner_inquiries
      where org_id = ${orgId}::uuid
      order by created_at desc
      limit 10
    `);

    return rows.map((r) => ({
      id: r.id,
      status: r.status,
      messageTr: r.message_tr,
      expectedSeats: r.expected_seats,
      createdAt: r.created_at,
      respondedAt: r.responded_at,
    }));
  });
}
