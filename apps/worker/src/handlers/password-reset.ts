import { z } from 'zod';
import { generateResetCode, hashPassword, loggableError, pseudonymiseEmail, type Config } from '@mr/core';
import { issuePasswordResetCode, raiseAlert, type Database } from '@mr/db';
import { EmailSendError, renderPasswordResetCode, type EmailSender } from '@mr/delivery';
import type { Handler } from '../consumer.js';

/**
 * Mailing a password reset code (`20261005100000`).
 *
 * The API only recorded that somebody asked and enqueued the member's id. The
 * code is made here, so the plain digits exist in exactly two places: this
 * function's memory and the member's mailbox. The database gets the scrypt hash,
 * the queue never sees either.
 *
 * Sent from our own SMTP_URL - never from the firm's mailbox, which is for the
 * firm's clients and which a member who forgot their password cannot have
 * vouched for. The address is read at send time from the member's own
 * notification preference; it is not in the payload (red line #9).
 */

/** Must match the interval in app.issue_password_reset_code. */
export const RESET_CODE_VALID_MINUTES = 15;

const payloadSchema = z.object({
  job: z.literal('password-reset-code'),
  user_id: z.uuid(),
});

export interface PasswordResetDeps {
  db: Database;
  config: Config;
  log: (event: Record<string, unknown>) => void;
  /** Our own outbound mail; null when SMTP_URL is not configured. */
  sender: EmailSender | null;
  from: { address: string; name: string };
}

export function createPasswordResetHandler(deps: PasswordResetDeps, fallback: Handler): Handler {
  return async (message) => {
    const parsed = payloadSchema.safeParse(message.payload);
    // The notify queue carries several jobs; anything else belongs to a sibling.
    if (!parsed.success) return fallback(message);

    const userId = parsed.data.user_id;

    if (!deps.sender) {
      // Somebody is waiting at a form for a code that cannot leave. Loud, once:
      // the dedupe key keeps a run of requests from becoming a run of alerts.
      await raiseAlert(deps.db, {
        dedupeKey: 'password-reset:not-configured',
        severity: 'p2',
        messageTr:
          'Şifre sıfırlama kodları gönderilemiyor: SMTP yapılandırılmamış. ' +
          'SMTP_URL ve NOTIFY_FROM_ADDRESS ayarlanana kadar kod isteyen üyeler kod alamaz; ' +
          'kurtarma kodu yolu çalışmaya devam eder.',
      });
      deps.log({ event: 'password_reset_skipped', reason: 'smtp_not_configured', userId });
      return { ok: true };
    }

    const code = generateResetCode();
    const address = await issuePasswordResetCode(deps.db, {
      userId,
      codeHash: await hashPassword(code),
    });

    if (!address) {
      // The request is older than a code's lifetime, or the member removed
      // their address. Mailing a code nobody is waiting for helps nobody.
      deps.log({ event: 'password_reset_stale', userId });
      return { ok: true };
    }

    const base = deps.config.PUBLIC_BASE_URL.replace(/\/+$/, '');
    const rendered = renderPasswordResetCode({
      code,
      validMinutes: RESET_CODE_VALID_MINUTES,
      resetUrl: `${base}/sifre-kurtarma`,
    });

    try {
      await deps.sender.send({
        from: deps.from,
        to: { address },
        subject: rendered.subjectTr,
        textBody: rendered.textBody,
        htmlBody: rendered.htmlBody,
        // Where the address that receives these is managed. Not one-click: it is
        // a settings page behind sign-in, and a POST to it changes nothing.
        unsubscribeUrl: `${base}/ayarlar/bildirimler`,
        oneClickUnsubscribe: false,
      });
    } catch (error) {
      const permanent = error instanceof EmailSendError ? !error.retryable : false;
      deps.log({
        event: 'password_reset_send_failed',
        userId,
        recipient: pseudonymiseEmail(address),
        permanent,
        error: loggableError(error),
      });
      // A retry makes a fresh code and replaces this one's hash, so a code that
      // never left is never the one that works.
      return permanent
        ? { ok: false, permanent: true, error: 'password reset mail refused' }
        : { ok: false, error: 'password reset mail failed' };
    }

    deps.log({ event: 'password_reset_sent', userId, recipient: pseudonymiseEmail(address) });
    return { ok: true };
  };
}
