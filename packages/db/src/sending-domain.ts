import { sql } from 'drizzle-orm';
import { ValidationError } from '@mr/core';
import type { Database } from './client.js';
import { withTenant } from './client.js';

/**
 * The firm's own domain for the opt-out link.
 *
 * A client email is from their lawyer, and everything in it should read that
 * way. Our domain in the footer announces a third party the client never
 * engaged - and for a law firm, the thing they are paying for is precisely that
 * the alert comes from them.
 *
 * The link cannot just be dropped: ETK requires a working opt-out in every
 * commercial electronic message, and Gmail and Yahoo require one-click for bulk
 * senders. So it moves to a host the firm owns, pointed at us by CNAME.
 *
 * Verification is the half that matters. A firm that types a domain it has not
 * actually pointed here would produce an opt-out link that 404s - and a
 * commercial message whose unsubscribe does not work is worse than one carrying
 * our name, because that is the violation the link exists to prevent.
 */

export interface SendingDomain {
  host: string | null;
  verifiedAt: Date | null;
  /** What the firm's DNS has to say for verification to pass. */
  expectedCname: string;
}

/**
 * Hosts a firm may not claim.
 *
 * Ours, because a firm pointing its opt-out at our domain would look verified
 * while proving nothing; and the obvious impersonation targets, because an
 * unsubscribe link reading `gov.tr` in an email about legislation is exactly
 * the shape of a convincing phish.
 */
const FORBIDDEN = [/(^|\.)gov\.tr$/i, /(^|\.)resmigazete\.gov\.tr$/i, /(^|\.)tccb\.gov\.tr$/i];

export function normaliseHost(input: string): string {
  const trimmed = input.trim().toLowerCase();
  // Accept a pasted URL as well as a bare host: somebody setting this up has
  // just come from a DNS panel and will paste whichever they have.
  let host: string;
  try {
    host = trimmed.startsWith('http') ? new URL(trimmed).hostname : trimmed.replace(/\/+$/, '');
  } catch {
    // "http://" and other broken pastes: the caller's mistake, not a 500.
    throw new ValidationError('Geçerli bir alan adı girin, örneğin: bildirim.buronuz.av.tr');
  }
  if (host.length > 253) {
    throw new ValidationError('Alan adı en fazla 253 karakter olabilir.');
  }

  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(host)) {
    throw new ValidationError('Geçerli bir alan adı girin, örneğin: bildirim.buronuz.av.tr');
  }
  return host;
}

export function assertClaimable(host: string, ourHost: string): void {
  if (host === ourHost || host.endsWith(`.${ourHost}`)) {
    throw new ValidationError(
      'Kendi alan adımız kullanılamaz. Bu ayarın amacı, müvekkilinize giden ' +
        'e-postada bizim adımızın görünmemesidir.',
    );
  }
  if (FORBIDDEN.some((pattern) => pattern.test(host))) {
    throw new ValidationError(
      'Bu alan adı kullanılamaz. Mevzuat bilgilendirmesinde resmî bir kuruma ait ' +
        'görünen bir bağlantı, kimlik avı için birebir kullanılabilecek bir şekildir.',
    );
  }
}

export async function getSendingDomain(
  db: Database,
  orgId: string,
  expectedCname: string,
): Promise<SendingDomain> {
  return withTenant(db, orgId, async (tx) => {
    const rows = await tx.execute<{
      unsubscribe_base_url: string | null;
      unsubscribe_verified_at: string | null;
    }>(sql`
      select unsubscribe_base_url, unsubscribe_verified_at
      from org_delivery_settings where org_id = ${orgId}::uuid
    `);

    const row = rows[0];
    return {
      host: row?.unsubscribe_base_url ? new URL(row.unsubscribe_base_url).hostname : null,
      verifiedAt: row?.unsubscribe_verified_at ? new Date(row.unsubscribe_verified_at) : null,
      expectedCname,
    };
  });
}

/**
 * Record the domain a firm wants to use.
 *
 * Stored unverified. Nothing uses it until a CNAME lookup confirms it reaches
 * us, so a firm that saves the field and forgets the DNS keeps sending working
 * links under our domain rather than broken ones under theirs.
 */
export async function setSendingDomain(
  db: Database,
  orgId: string,
  host: string | null,
): Promise<void> {
  await withTenant(db, orgId, async (tx) => {
    await tx.execute(sql`
      insert into org_delivery_settings (org_id) values (${orgId}::uuid)
      on conflict (org_id) do nothing
    `);

    await tx.execute(sql`
      update org_delivery_settings
         set unsubscribe_base_url = ${host ? `https://${host}` : null},
             -- Any change drops the verification. A domain that has been
             -- repointed is a different domain, whatever it is called.
             unsubscribe_verified_at = null
       where org_id = ${orgId}::uuid
    `);
  });
}

/** Mark a domain proven, after DNS has actually been checked. */
export async function markSendingDomainVerified(
  db: Database,
  orgId: string,
  host: string,
): Promise<boolean> {
  return withTenant(db, orgId, async (tx) => {
    const rows = await tx.execute<{ org_id: string }>(sql`
      update org_delivery_settings
         set unsubscribe_verified_at = now()
       where org_id = ${orgId}::uuid
         -- Only the host that was actually checked. Without this, a verification
         -- for one domain could land on whatever the row holds now.
         and unsubscribe_base_url = ${`https://${host}`}
      returning org_id
    `);
    return rows.length > 0;
  });
}
