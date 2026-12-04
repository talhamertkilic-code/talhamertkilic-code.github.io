import type { OutboundEmail } from './message.js';

/**
 * The narrow seam every mail provider sits behind.
 *
 * Deliberately ignorant of tenants, drafts and packages, in the same way
 * `packages/fetcher` knows nothing about sources: it is handed a finished
 * message and a credential, and its only job is to put the message on the wire.
 * Adding Microsoft Graph should be a new file here and no change anywhere else.
 */

export type EmailProvider = 'gmail' | 'microsoft';

export interface SendResult {
  /** The provider's own id, kept as the ETK evidence that the message went out. */
  providerMessageId: string;
}

export interface EmailSender {
  readonly provider: EmailProvider;
  send(email: OutboundEmail): Promise<SendResult>;
}

/**
 * A failed send, with the one distinction the caller acts on.
 *
 * `retryable` separates "the provider is busy" from "this grant is dead". The
 * second must not be retried: repeatedly presenting a revoked token to Google
 * is how an OAuth client gets flagged, and the fix is a person reconnecting the
 * mailbox, not a longer backoff.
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
 * Lives in the package rather than in a test file because every test that
 * touches delivery needs it, and because the alternative - a test that reaches a
 * real mailbox - is the one thing the test rules forbid outright.
 */
export function createRecordingSender(
  provider: EmailProvider = 'gmail',
): EmailSender & { readonly sent: OutboundEmail[]; failNext: (error: EmailSendError) => void } {
  const sent: OutboundEmail[] = [];
  let pendingFailure: EmailSendError | null = null;

  return {
    provider,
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
