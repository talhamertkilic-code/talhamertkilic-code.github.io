/**
 * What to do with a queue message after a handler has run.
 *
 * The decision that matters here is the poison message: one that fails every
 * time it is read. pgmq makes a failed message visible again after its
 * visibility timeout, so without a stop condition a single bad document would be
 * retried forever - burning model credit, filling the alert channel, and hiding
 * the healthy backlog behind it.
 *
 * pgmq's `read_ct` counts how many times a message has been delivered, which is
 * exactly the signal needed, and it costs nothing to read.
 */

export type MessageOutcome =
  /** Handled. Archive it: pgmq keeps archived rows, and retention expires them. */
  | { action: 'archive' }
  /** Transient failure. Leave it; the visibility timeout makes it readable again. */
  | { action: 'retry'; afterMs: number }
  /** Failed too many times, or failed in a way retrying cannot fix. */
  | { action: 'dead_letter'; reason: string }
  /** Handled, but keep it visible for a while - the work is not finished yet. */
  | { action: 'defer'; afterMs: number };

export interface HandlerResult {
  ok: boolean;
  /** True when the failure is one that retrying cannot possibly fix. */
  permanent?: boolean;
  error?: string;
}

export const MAX_DELIVERIES = 5;

/**
 * Backoff between redeliveries, in milliseconds.
 *
 * Slower than a typical job queue on purpose. Most failures here are a
 * government site being unavailable or slow, and hammering it on a tight retry
 * loop is precisely the behaviour the politeness contract exists to prevent -
 * the queue must not become a way around it.
 */
export function retryDelayMs(deliveryCount: number): number {
  const table = [30_000, 120_000, 600_000, 1_800_000]; // 30s, 2m, 10m, 30m
  return table[Math.min(deliveryCount - 1, table.length - 1)] ?? 1_800_000;
}

export function decideOutcome(result: HandlerResult, deliveryCount: number): MessageOutcome {
  if (result.ok) return { action: 'archive' };

  // A permanently broken message must not consume the retry budget: a document
  // that cannot be parsed will not parse better in ten minutes, and the attempt
  // costs a request to an institution that already gave us what it had.
  if (result.permanent) {
    return { action: 'dead_letter', reason: result.error ?? 'permanent failure' };
  }

  if (deliveryCount >= MAX_DELIVERIES) {
    return {
      action: 'dead_letter',
      reason: `${deliveryCount} deliveries, last error: ${result.error ?? 'unknown'}`,
    };
  }

  return { action: 'retry', afterMs: retryDelayMs(deliveryCount) };
}

/**
 * Is a dead-lettered message worth waking someone for?
 *
 * Dead-lettering is the end of the automatic road, so by definition a person has
 * to look. What varies is how fast: the crawl and delivery queues carry work a
 * law firm is waiting on, while a failed classification only delays one document
 * that the next pass will pick up anyway.
 */
export function deadLetterSeverity(queue: string): 'p1' | 'p2' | 'p3' {
  switch (queue) {
    case 'deliver':
      // A client email that will now never be sent, after a lawyer approved it.
      return 'p1';
    case 'crawl':
    case 'notify':
      return 'p2';
    default:
      return 'p3';
  }
}
