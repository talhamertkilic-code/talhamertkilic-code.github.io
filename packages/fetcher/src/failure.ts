/**
 * How to react when a fetch goes wrong.
 *
 * The distinction that matters most is between "this host is asking us to slow
 * down" and "this route is broken". Answering a 429 by switching to a different
 * URL on the same domain is exactly the behaviour that gets a crawler banned: it
 * looks like evasion. So a rate limit backs off on the same plan, while a 403 or
 * a 404 moves down the fallback chain.
 */

export type FailureKind =
  | 'timeout'
  | 'connection'
  | 'rate_limited'
  | 'forbidden'
  | 'not_found'
  | 'server_error'
  | 'empty_parse'
  | 'robots_excluded'
  /** The URL points somewhere we never send a request: see address-guard.ts. */
  | 'blocked_address'
  /** The answer was larger than we will hold in memory. */
  | 'too_large';

export type Reaction =
  /** Same plan, same URL, after a delay. The host asked us to wait. */
  | { action: 'retry_same'; delayMs: number }
  /** This route is broken or closed to us; move to the next plan in the chain. */
  | { action: 'next_plan'; alert: boolean }
  /** Stop touching this domain entirely for a while. */
  | { action: 'open_circuit'; alert: true }
  /** Nothing more to try automatically; hand it to a person. */
  | { action: 'escalate'; alert: true };

export interface FailureContext {
  kind: FailureKind;
  /** Consecutive failures already recorded for this domain, before this one. */
  consecutiveFailures: number;
  /** Parsed from the Retry-After header, when the server sent one. */
  retryAfterMs?: number | undefined;
  /** Attempts already made on the current plan. */
  attemptOnPlan: number;
}

export const MAX_ATTEMPTS_PER_PLAN = 3;
export const CIRCUIT_FAILURE_LIMIT = 5;

/**
 * Turn a failure into the single next action.
 *
 * Deliberately total and pure: every branch is enumerated and nothing here does
 * I/O, so the policy can be read in one sitting and tested exhaustively.
 */
export function decideReaction(
  ctx: FailureContext,
  backoff: (attempt: number) => number,
): Reaction {
  // Repeated failure against one host outranks everything else. Continuing to
  // probe a host that keeps rejecting us is how goodwill is lost.
  if (ctx.consecutiveFailures + 1 >= CIRCUIT_FAILURE_LIMIT) {
    return { action: 'open_circuit', alert: true };
  }

  switch (ctx.kind) {
    // The host told us to slow down. Obey it, on the same route.
    case 'rate_limited':
      return {
        action: 'retry_same',
        delayMs: ctx.retryAfterMs ?? backoff(ctx.attemptOnPlan),
      };

    // Possibly transient. Retry a bounded number of times, then move on.
    case 'timeout':
    case 'connection':
    case 'server_error':
      return ctx.attemptOnPlan < MAX_ATTEMPTS_PER_PLAN
        ? { action: 'retry_same', delayMs: backoff(ctx.attemptOnPlan) }
        : { action: 'next_plan', alert: false };

    // We are being refused. Retrying the same URL is pointless and looks like
    // probing, so switch route and tell a human: the WAF's behaviour may have
    // changed, which is exactly what happened to us on resmigazete.gov.tr.
    case 'forbidden':
      return { action: 'next_plan', alert: true };

    // The page moved or the structure changed. Fall through the chain and raise
    // a parser-review task.
    case 'not_found':
      return { action: 'next_plan', alert: true };

    // The quiet killer: HTTP said 200, so a naive crawler counts this a success
    // and produces nothing. Treat it as a failure, loudly.
    case 'empty_parse':
      return { action: 'next_plan', alert: true };

    // robots.txt disallows this path. Not an error, and not something another
    // plan on the same domain may sneak around.
    case 'robots_excluded':
      return { action: 'escalate', alert: true };

    // A page of a source we trust linked somewhere inside a network. Nothing to
    // retry and nothing to route around: a person looks at why.
    case 'blocked_address':
      return { action: 'escalate', alert: true };

    // Retrying fetches the same oversized answer again.
    case 'too_large':
      return { action: 'next_plan', alert: true };
  }
}

/** Maps an HTTP status onto a failure kind, or null when the response is usable. */
export function classifyStatus(status: number): FailureKind | null {
  if (status >= 200 && status < 300) return null;
  if (status === 429) return 'rate_limited';
  if (status === 503) return 'rate_limited';
  if (status === 401 || status === 403) return 'forbidden';
  if (status === 404 || status === 410) return 'not_found';
  if (status >= 500) return 'server_error';
  // Anything else in the 4xx range is a request we got wrong; a different route
  // is more likely to help than repeating this one.
  return 'not_found';
}

/**
 * Parse Retry-After, which may be either delta-seconds or an HTTP date.
 *
 * Returns null when absent or unparseable, so the caller falls back to its own
 * backoff rather than treating a malformed header as "retry immediately".
 */
export function parseRetryAfter(header: string | null | undefined, now: Date = new Date()): number | null {
  if (header == null) return null;
  const trimmed = header.trim();
  if (trimmed === '') return null;

  if (/^\d+$/.test(trimmed)) {
    return Number(trimmed) * 1000;
  }

  const asDate = Date.parse(trimmed);
  if (Number.isNaN(asDate)) return null;
  // A date in the past means "you may retry now", not a negative delay.
  return Math.max(0, asDate - now.getTime());
}

/**
 * Cap on how long we will honour a Retry-After before treating the source as
 * parked. A host asking us to wait six hours is not something to sleep a worker
 * on; it is something to reschedule and report.
 */
export const MAX_HONOURED_RETRY_AFTER_MS = 15 * 60 * 1000;
