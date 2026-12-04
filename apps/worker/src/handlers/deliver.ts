import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { decodeEncryptionKey, loggableError, openToken, sealToken, type Config } from '@mr/core';
import {
  activeEmailAccountId,
  digestCadenceOf,
  cancelDelivery,
  cancelItemsForDepartedRecipients,
  claimDeliveryForSending,
  createDelivery,
  loadDeliveryEntries,
  loadPendingItems,
  loadSendableDelivery,
  markDeliveryFailed,
  markDeliverySent,
  storeRotatedRefreshToken,
  type Database,
  type PendingItem,
  type SendableDelivery,
} from '@mr/db';
import {
  EmailSendError,
  GMAIL_SEND_SCOPE,
  MICROSOFT_SEND_SCOPE,
  createGmailSender,
  createMicrosoftSender,
  digestSubject,
  refreshAccessToken,
  refreshMicrosoftToken,
  renderDigest,
  type DigestEntry,
  type DigestLanguage,
  type EmailProvider,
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
  /** Injected in tests so nothing here ever reaches Gmail or Microsoft. */
  senderFor?: (accessToken: string, provider: EmailProvider) => EmailSender;
  /** Injected in tests for the same reason: the token endpoint is a provider too. */
  accessTokenFor?: (provider: EmailProvider, refreshToken: string) => Promise<{ accessToken: string; rotatedRefreshToken?: string | undefined }>;
}

/** The OAuth client for a provider, or null when the deployment has not been given one. */
function clientFor(config: Config, provider: EmailProvider): { clientId: string; clientSecret: string } | null {
  if (provider === 'microsoft') {
    return config.MICROSOFT_OAUTH_CLIENT_ID && config.MICROSOFT_OAUTH_CLIENT_SECRET
      ? { clientId: config.MICROSOFT_OAUTH_CLIENT_ID, clientSecret: config.MICROSOFT_OAUTH_CLIENT_SECRET }
      : null;
  }
  return config.GOOGLE_OAUTH_CLIENT_ID && config.GOOGLE_OAUTH_CLIENT_SECRET
    ? { clientId: config.GOOGLE_OAUTH_CLIENT_ID, clientSecret: config.GOOGLE_OAUTH_CLIENT_SECRET }
    : null;
}

const SEND_SCOPE: Record<EmailProvider, string> = {
  gmail: GMAIL_SEND_SCOPE,
  microsoft: MICROSOFT_SEND_SCOPE,
};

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

/** The language a client's letter is written in: Turkish unless they read English or German. */
function letterLanguage(language: string | undefined): DigestLanguage {
  return language === 'en' || language === 'de' ? language : 'tr';
}

function toEntry(item: PendingItem): DigestEntry {
  return {
    title: item.title,
    bodyTr: item.body_tr,
    // Present only for a reader of a draft approved with their language; the
    // query decides, so an unapproved translation cannot reach a client here.
    translatedSubject: item.subject_translated,
    translatedBody: item.body_translated,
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
  // A firm on a weekly rhythm gets its compilation worded as one; a critical
  // item sent on approval is a single urgent letter whatever the rhythm.
  const cadence = immediateOnly ? 'daily' : await digestCadenceOf(deps.db, orgId);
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
      subjectTr: digestSubject(group.map(toEntry), new Date(), letterLanguage(first.recipient_language), cadence),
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

  if (!delivery.scopes_granted.includes(SEND_SCOPE[delivery.provider])) {
    await markDeliveryFailed(
      deps.db,
      orgId,
      deliveryId,
      'Bağlı hesabın gönderim izni yok; yeniden bağlanması gerekiyor.',
      { permanent: true },
    );
    return { ok: false, permanent: true, error: `connected account lacks the ${delivery.provider} send scope` };
  }

  // Our ceiling sits below the provider's. Gmail locks an account for 24 hours
  // when its own limit is hit, so stopping first turns a day-long outage into a
  // few hours' delay.
  if (delivery.sent_today >= delivery.daily_send_limit) {
    deps.log({ event: 'daily_limit_reached', orgId, accountId: delivery.email_account_id });
    return { ok: false, error: 'daily send limit reached; deferring' };
  }

  const keyBase64 = deps.config.TOKEN_ENCRYPTION_KEY;
  const client = clientFor(deps.config, delivery.provider);
  if (!keyBase64 || !client) {
    return {
      ok: false,
      permanent: true,
      error: `sending is not configured: TOKEN_ENCRYPTION_KEY and the ${delivery.provider} OAuth client are required`,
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
    entries: entries.map(toEntry),
    language: letterLanguage(entries[0]?.recipient_language),
    unsubscribeUrl: unsubscribeUrl(delivery.unsubscribe_base, delivery.unsubscribe_token),
    privacyNoticeUrl: delivery.privacy_notice_url,
    brandColor: delivery.brand_color,
    cadence: delivery.is_immediate ? 'daily' : delivery.digest_cadence,
  });

  try {
    // The refresh token is sealed against this firm's id, so a ciphertext moved
    // to another firm's row fails to open rather than letting them send as this one.
    const key = decodeEncryptionKey(keyBase64);
    const refreshToken = openToken(delivery.refresh_token_ciphertext, key, { aad: orgId });

    const token: { accessToken: string; rotatedRefreshToken?: string | undefined } = deps.accessTokenFor
      ? await deps.accessTokenFor(delivery.provider, refreshToken)
      : delivery.provider === 'microsoft'
        ? await refreshMicrosoftToken({ ...client, tenant: deps.config.MICROSOFT_OAUTH_TENANT_ID, refreshToken })
        : await refreshAccessToken({ ...client, refreshToken });

    if (token.rotatedRefreshToken) {
      await keepRotatedToken(deps, orgId, delivery, key, token.rotatedRefreshToken);
    }

    const sender = deps.senderFor
      ? deps.senderFor(token.accessToken, delivery.provider)
      : delivery.provider === 'microsoft'
        ? createMicrosoftSender({ accessToken: token.accessToken })
        : createGmailSender({ accessToken: token.accessToken });

    const result = await sender.send({
      // No display name: none is stored, and the address is the firm's own.
      from: { address: delivery.sender_address },
      to: { address: delivery.recipient_email },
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
    // The row keeps the provider's sentence - it is the firm's record of its own
    // client. What leaves this function does not: a queue result becomes a
    // dead-letter alert, and providers name the address they refused.
    return { ok: false, permanent, error: loggableError(error) };
  }
}

/**
 * Seal and store the refresh token a provider rotated to, before the send.
 *
 * Before, because the old token may already be spent: a crash between the
 * refresh and the store would leave the account holding a token Microsoft no
 * longer honours, and the firm would find out from a client who heard nothing.
 */
async function keepRotatedToken(
  deps: DeliverDeps,
  orgId: string,
  delivery: SendableDelivery,
  key: Buffer,
  rotated: string,
): Promise<void> {
  const stored = await storeRotatedRefreshToken(deps.db, orgId, {
    emailAccountId: delivery.email_account_id,
    refreshTokenCiphertext: sealToken(rotated, key, { aad: orgId, keyVersion: delivery.token_key_version }),
    tokenKeyVersion: delivery.token_key_version,
  });
  deps.log({ event: 'refresh_token_rotated', orgId, emailAccountId: delivery.email_account_id, stored });
}
