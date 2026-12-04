import nodemailer, { type Transporter } from 'nodemailer';
import { buildMimeMessage, type OutboundEmail } from './message.js';
import { EmailSendError, type EmailSender, type SendResult } from './sender.js';

/**
 * Our own outbound mail, over SMTP.
 *
 * Distinct from the Gmail sender in what it is for. That one sends *client*
 * email from the firm's own mailbox, because a regulatory alert from
 * `avukat@buro.av.tr` is advice from their lawyer. This one sends *our* mail to
 * the firm - "three drafts are waiting" - and must come from us.
 *
 * SMTP rather than a provider's HTTP API, and the reason is KVKK rather than
 * taste: personal data has to be able to move to Turkey (CLAUDE.md,
 * portability), and SMTP is the one interface every provider speaks, including
 * a Turkish one. Changing provider becomes a connection string rather than a
 * rewrite, and the sub-processor inventory the compliance programme requires
 * (§3.6) has one entry to update instead of a dependency to replace.
 */

export interface SmtpOptions {
  /** `smtps://user:pass@host:465`. Held in the environment, never in the database. */
  url: string;
  /** The address the firm sees. Must be on a domain we control and have SPF/DKIM for. */
  from: { address: string; name: string };
  /** Injected in tests so nothing here opens a socket. */
  transport?: Pick<Transporter, 'sendMail'>;
  now?: () => Date;
}

export function createSmtpSender(options: SmtpOptions): EmailSender {
  const transport = options.transport ?? nodemailer.createTransport(transportOptions(options.url));

  const now = options.now ?? (() => new Date());

  return {
    provider: 'gmail', // The transport, not the mailbox. See EmailProvider.
    async send(email: OutboundEmail): Promise<SendResult> {
      // The same MIME builder the client digest uses, so the header encoding
      // that keeps Turkish subject lines readable - and the injection guard that
      // keeps a newline from becoming a Bcc - apply here too.
      const raw = buildMimeMessage({ ...email, from: options.from }, { now: now() });

      try {
        const result = await transport.sendMail({
          envelope: { from: options.from.address, to: [email.to.address] },
          raw,
        });

        const id = (result as { messageId?: string }).messageId;
        if (!id) {
          // Accepted but unidentifiable. Not retried: a retry would deliver a
          // second copy, and a duplicate is what the recipient notices.
          throw new EmailSendError('SMTP accepted the message but returned no id.', false);
        }
        return { providerMessageId: id };
      } catch (error) {
        if (error instanceof EmailSendError) throw error;
        throw new EmailSendError(
          `SMTP send failed: ${error instanceof Error ? error.message : String(error)}`,
          isRetryable(error),
          undefined,
          isAuthFailure(error),
        );
      }
    },
  };
}

/**
 * The connection string, spelled out.
 *
 * `createTransport(url, options)` reads its second argument as message defaults
 * rather than transport settings, so the timeouts below have to be set in the
 * object form - and a transport with no timeouts is one a hung SMTP conversation
 * holds for as long as the operating system allows.
 *
 * Exported so a deployment can be checked without opening a socket: a wrong
 * port or a missing `smtps:` is the sort of thing that only shows up as mail
 * silently not arriving.
 */
export function transportOptions(url: string): {
  host: string;
  port: number;
  secure: boolean;
  auth?: { user: string; pass: string };
  connectionTimeout: number;
  greetingTimeout: number;
  socketTimeout: number;
  pool: boolean;
  maxConnections: number;
} {
  const parsed = new URL(url);
  const secure = parsed.protocol === 'smtps:';

  return {
    host: parsed.hostname,
    // 465 is implicit TLS, 587 is STARTTLS. Guessing wrong means either a
    // handshake that never completes or credentials sent in the clear.
    port: Number(parsed.port) || (secure ? 465 : 587),
    secure,
    ...(parsed.username
      ? {
          auth: {
            user: decodeURIComponent(parsed.username),
            pass: decodeURIComponent(parsed.password),
          },
        }
      : {}),
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
    // One connection reused across a batch: opening a session per message is
    // what makes a provider start treating a sender as suspicious.
    pool: true,
    maxConnections: 2,
  };
}

/**
 * A 4xx SMTP reply is the server saying "not now"; a 5xx is "not ever".
 *
 * Retrying a permanent rejection is how a sender's reputation degrades: the
 * provider sees the same refused message arriving again and again and starts
 * treating everything from that domain the same way.
 */
function isRetryable(error: unknown): boolean {
  const code = (error as { responseCode?: number })?.responseCode;
  if (typeof code === 'number') return code >= 400 && code < 500;

  // No reply at all: a timeout or a dropped connection, which is transient.
  const name = (error as { code?: string })?.code ?? '';
  return ['ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'ESOCKET', 'EDNS'].includes(name);
}

/** Bad credentials need a person, not another attempt. */
function isAuthFailure(error: unknown): boolean {
  const code = (error as { responseCode?: number })?.responseCode;
  return code === 535 || code === 530 || (error as { code?: string })?.code === 'EAUTH';
}
