import type { OutboundEmail } from './message.js';

/**
 * The narrow seam every mail transport sits behind.
 *
 * Deliberately ignorant of tenants, drafts and packages, in the same way
 * `packages/fetcher` knows nothing about sources: it is handed a finished
 * message and a connection, and its only job is to put the message on the wire.
 *
 * There is one implementation and there used to be three. Gmail's HTTP API and
 * Microsoft Graph were removed on 2026-09-25 in favour of SMTP, which every
 * provider speaks - including the firm hosting its own mail and the Turkish
 * provider we may have to move to. The seam stays because the seam was never
 * about having several: it is what keeps the transport from learning what a
 * draft is.
 */

export interface SendResult {
  /** The Message-ID, kept as the ETK evidence that the message went out. */
  providerMessageId: string;
}

export interface EmailSender {
  send(email: OutboundEmail): Promise<SendResult>;
}

/**
 * A failed send, with the one distinction the caller acts on.
 *
 * `retryable` separates "the server is busy" from "these credentials are dead".
 * The second must not be retried: repeatedly presenting a rejected password to a
 * provider is how a sending IP gets blocked, and the fix is a person retyping
 * the password in the panel, not a longer backoff.
 */
export class EmailSendError extends Error {
  override readonly name = 'EmailSendError';
  constructor(
    message: string,
    readonly retryable: boolean,
    readonly status?: number | undefined,
    /** True when the mailbox must be reconnected before anything else will work. */
    readonly needsReconnect: boolean = false,
  ) {
    super(message);
  }
}

/**
 * A sender that records instead of sending.
 *
 * Lives in the package for the reason `startSmtpSink` does: every test that
 * touches delivery needs it, and the alternative - a test that reaches a real
 * mailbox - is the one thing the test rules forbid outright.
 */
export function createRecordingSender(): EmailSender & {
  readonly sent: OutboundEmail[];
  failNext: (error: EmailSendError) => void;
} {
  const sent: OutboundEmail[] = [];
  let pendingFailure: EmailSendError | null = null;

  return {
    sent,
    failNext(error: EmailSendError) {
      pendingFailure = error;
    },
    async send(email: OutboundEmail): Promise<SendResult> {
      if (pendingFailure) {
        const error = pendingFailure;
        pendingFailure = null;
        throw error;
      }
      sent.push(email);
      return { providerMessageId: `recorded-${sent.length}` };
    },
  };
}
