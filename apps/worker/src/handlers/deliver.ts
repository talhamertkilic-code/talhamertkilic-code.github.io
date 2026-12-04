import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { decodeEncryptionKey, openToken, type Config } from '@mr/core';
import {
  activeEmailAccountId,
  cancelDelivery,
  cancelItemsForDepartedRecipients,
  claimDeliveryForSending,
  createDelivery,
  loadDeliveryEntries,
  loadPendingItems,
  loadSendableDelivery,
  markDeliveryFailed,
  markDeliverySent,
  type Database,
  type PendingItem,
} from '@mr/db';
import {
  EmailSendError,
  GMAIL_SEND_SCOPE,
  createGmailSender,
  digestSubject,
  refreshAccessToken,
  renderDigest,
  type DigestEntry,
  type EmailSender,
} from '@mr/delivery';
import type { Handler } from '../consumer.js';

/**
 * The deliver queue does two jobs, and they are two jobs on purpose.
 *
 * `bundleForOrgId` groups a firm's approved items into one email per client.
 * `deliveryId` sends one of those emails. Splitting them means a provider
 * failure retries a single message rather than re-running the grouping, and the
 * unique index on (recipient, digest date) means a retry of the grouping cannot
 * produce a second copy either way.
 */

const payloadSchema = z.union([
  z.object({ bundleForOrgId: z.uuid(), immediate: z.boolean().optional() }),
  z.object({ orgId: z.uuid(), deliveryId: z.uuid() }),
]);

export interface DeliverDeps {
  db: Database;
  config: Config;
  log: (event: Record<string, unknown>) => void;
  /** Injected in tests so nothing here ever reaches Gmail. */
  senderFor?: (accessToken: string) => EmailSender;
}

export function createDeliverHandler(deps: DeliverDeps): Handler {
  return async (message) => {
    const parsed = payloadSchema.safeParse(message.payload);
    if (!parsed.success) {
      return { ok: false, permanent: true, error: `deliver payload not understood: ${parsed.error.message}` };
    }

    if ('bundleForOrgId' in parsed.data) {
      return bundle(deps, parsed.data.bundleForOrgId, parsed.data.immediate ?? false);
    }
    return send(deps, parsed.data.orgId, parsed.data.deliveryId);
  };
}

/** Istanbul local date, which is what a digest day means to everyone involved. */
function istanbulDate(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

function toEntry(item: PendingItem): DigestEntry {
  return {
    title: item.title,
    bodyTr: item.body_tr,
    sourceNameTr: item.source_name_tr,
    sourceUrl: item.source_url,
    officialRef: item.official_ref,
    publishedAt: item.published_at ? new Date(item.published_at) : null,
    isCritical: item.is_critical,
  };
}

async function bundle(
  deps: DeliverDeps,
  orgId: string,
  immediateOnly: boolean,
): ReturnType<Handler> {
  // Items whose recipient left after approval are closed out first, so they
  // cannot be picked up by the grouping that follows.
  const cancelled = await cancelItemsForDepartedRecipients(deps.db, orgId);

  const accountId = await activeEmailAccountId(deps.db, orgId);
  if (!accountId) {
    // Nothing to alert on: a firm may approve drafts for weeks before connecting
    // a mailbox. The items stay pending and go out when one is connected.
    deps.log({ event: 'bundle_skipped', orgId, reason: 'no_email_account', cancelled });
    return { ok: true };
  }

  const items = await loadPendingItems(deps.db, orgId, { immediateOnly });
  const byRecipient = new Map<string, PendingItem[]>();
  for (const item of items) {
    const group = byRecipient.get(item.recipient_id) ?? [];
    group.push(item);
    byRecipient.set(item.recipient_id, group);
  }

  const digestDate = istanbulDate(new Date());
  let created = 0;

  for (const [recipientId, group] of byRecipient) {
    const first = group[0];
    if (!first) continue;

    // Only the subject is needed here. The body is rendered again at send time,
    // from whatever the delivery actually ended up containing after the gates
    // there have had their say.
    const result = await createDelivery(deps.db, orgId, {
      recipientId,
      emailAccountId: accountId,
      subjectTr: digestSubject(group.map(toEntry)),
      digestDate,
      isImmediate: immediateOnly,
      itemIds: group.map((i) => i.item_id),
    });

    if (!result.created) {
      deps.log({ event: 'bundle_duplicate', orgId, recipientId, digestDate });
      continue;
    }

    created += 1;
    await enqueueSend(deps, orgId, result.deliveryId);
  }

  deps.log({ event: 'bundled', orgId, recipients: byRecipient.size, created, cancelled });
  return { ok: true };
}

async function enqueueSend(deps: DeliverDeps, orgId: string, deliveryId: string): Promise<void> {
  await deps.db.execute(sql`
    select app.enqueue('deliver', jsonb_build_object(
      'orgId', ${orgId}::text, 'deliveryId', ${deliveryId}::text
    ))
  `);
}

/** Our own base. Used for the digest subject pass and as the fallback. */
function ourBase(config: Config): string {
  return config.PUBLIC_BASE_URL.replace(/\/+$/, '');
}

/**
 * The opt-out link a client sees.
 *
 * Built under the firm's own verified domain where there is one, because the
 * email is from the client's lawyer and everything in it should read that way.
 * Our domain appearing in the footer announces a third party the client never
 * engaged, and for a law firm the value they are paying for is precisely that
 * the alert comes from them.
 */
function unsubscribeUrl(base: string, token: string): string {
  return `${base.replace(/\/+$/, '')}/abonelik/${token}`;
}

async function send(deps: DeliverDeps, orgId: string, deliveryId: string): ReturnType<Handler> {
  const delivery = await loadSendableDelivery(deps.db, orgId, deliveryId, ourBase(deps.config));

  if (!delivery) {
    // A gate closed between bundling and sending: the client opted out, the firm
    // dropped to Solo, or the mailbox was disconnected. All ordinary outcomes,
    // none of them worth an alert - an operator trained to ignore this channel
    // is worse than no channel.
    await cancelDelivery(
      deps.db,
      orgId,
      deliveryId,
      'Gönderim anındaki kontrolden geçemedi: alıcı çıkmış, paket düşmüş veya hesap bağlı değil.',
    );
    deps.log({ event: 'delivery_cancelled', orgId, deliveryId });
    return { ok: true };
  }

  if (!delivery.scopes_granted.includes(GMAIL_SEND_SCOPE)) {
    await markDeliveryFailed(
      deps.db,
      orgId,
      deliveryId,
      'Bağlı hesabın gönderim izni yok; yeniden bağlanması gerekiyor.',
      { permanent: true },
    );
    return { ok: false, permanent: true, error: 'connected account lacks gmail.send' };
  }

  // Our ceiling sits below the provider's. Gmail locks an account for 24 hours
  // when its own limit is hit, so stopping first turns a day-long outage into a
  // few hours' delay.
  if (delivery.sent_today >= delivery.daily_send_limit) {
    deps.log({ event: 'daily_limit_reached', orgId, accountId: delivery.email_account_id });
    return { ok: false, error: 'daily send limit reached; deferring' };
  }

  const keyBase64 = deps.config.TOKEN_ENCRYPTION_KEY;
  const clientId = deps.config.GOOGLE_OAUTH_CLIENT_ID;
  const clientSecret = deps.config.GOOGLE_OAUTH_CLIENT_SECRET;
  if (!keyBase64 || !clientId || !clientSecret) {
    return {
      ok: false,
      permanent: true,
      error: 'sending is not configured: TOKEN_ENCRYPTION_KEY and the Google OAuth client are required',
    };
  }

  const entries = await loadDeliveryEntries(deps.db, orgId, deliveryId);
  if (entries.length === 0) {
    await cancelDelivery(deps.db, orgId, deliveryId, 'Gönderilecek içerik kalmadı.');
    return { ok: true };
  }

  // Taken immediately before the provider call, and not a moment earlier: the
  // claim is what stops a crash between Gmail accepting the message and this row
  // being updated from sending the client a second copy, and the trigger on the
  // transition is where consent stops being a WHERE clause in one query.
  if (!(await claimDeliveryForSending(deps.db, orgId, deliveryId))) {
    deps.log({ event: 'delivery_not_claimed', orgId, deliveryId });
    return { ok: false, error: 'delivery is held by another worker or no longer sendable' };
  }

  const rendered = renderDigest({
    recipientName: delivery.recipient_name,
    firmName: delivery.firm_name,
    entries: entries.map(toEntry),
    unsubscribeUrl: unsubscribeUrl(delivery.unsubscribe_base, delivery.unsubscribe_token),
    signatureTr: delivery.signature_tr,
    privacyNoticeUrl: delivery.privacy_notice_url,
  });

  try {
    // The refresh token is sealed against this firm's id, so a ciphertext moved
    // to another firm's row fails to open rather than letting them send as this one.
    const refreshToken = openToken(
      delivery.refresh_token_ciphertext,
      decodeEncryptionKey(keyBase64),
      { aad: orgId },
    );

    const token = await refreshAccessToken({ clientId, clientSecret, refreshToken });
    const sender = deps.senderFor
      ? deps.senderFor(token.accessToken)
      : createGmailSender({ accessToken: token.accessToken });

    const result = await sender.send({
      from: { address: delivery.sender_address, name: delivery.firm_name },
      to: { address: delivery.recipient_email, name: delivery.recipient_name ?? undefined },
      replyTo: delivery.reply_to_address ? { address: delivery.reply_to_address } : undefined,
      subject: rendered.subjectTr,
      textBody: rendered.textBody,
      htmlBody: rendered.htmlBody,
      unsubscribeUrl: unsubscribeUrl(delivery.unsubscribe_base, delivery.unsubscribe_token),
    });

    await markDeliverySent(deps.db, orgId, deliveryId, result.providerMessageId);
    // The provider's id, never the address: the log answers "did you tell my
    // client?" without becoming a second copy of the client list.
    deps.log({ event: 'delivered', orgId, deliveryId, providerMessageId: result.providerMessageId });
    return { ok: true };
  } catch (error) {
    const sendError = error instanceof EmailSendError ? error : null;
    const permanent = sendError ? !sendError.retryable : false;
    const reason = error instanceof Error ? error.message : String(error);

    await markDeliveryFailed(deps.db, orgId, deliveryId, reason, { permanent });
    return { ok: false, permanent, error: reason };
  }
}
