/**
 * A sliding-window rate limiter, in memory.
 *
 * What it is for: stopping one source from flooding an endpoint. What it is
 * explicitly NOT for: being an authorisation control. It lives in the process,
 * so behind two API instances the effective limit is doubled - which is fine for
 * the thing it defends against and useless as a security boundary. Nothing here
 * should ever be the only reason something is safe.
 *
 * A sliding window rather than a fixed one, because a fixed window lets twice
 * the limit through across a boundary: 60 requests at 11:59:59 and 60 more at
 * 12:00:00 both pass, and the burst is the thing being prevented.
 */

export interface RateLimitRule {
  /** How many requests are allowed in the window. */
  limit: number;
  windowMs: number;
}

export interface RateLimitDecision {
  allowed: boolean;
  /** Requests left in the current window. */
  remaining: number;
  /** Seconds until the caller may retry; only meaningful when refused. */
  retryAfterSeconds: number;
}

export interface RateLimiter {
  check(key: string, rule: RateLimitRule): RateLimitDecision;
  /** Drop windows that have fully elapsed. Called on a timer by the caller. */
  sweep(): number;
  readonly size: number;
}

/**
 * `now` is injected so the behaviour is testable without waiting, and so a
 * clock that jumps does not silently become a way through.
 */
export function createRateLimiter(now: () => number = Date.now): RateLimiter {
  /** key -> timestamps of the requests still inside their window. */
  const hits = new Map<string, number[]>();

  return {
    check(key: string, rule: RateLimitRule): RateLimitDecision {
      const current = now();
      const windowStart = current - rule.windowMs;

      const previous = hits.get(key) ?? [];
      // Only timestamps inside the window count. The array stays sorted because
      // entries are appended in time order, so this drops a prefix.
      let firstInWindow = 0;
      while (firstInWindow < previous.length && (previous[firstInWindow] ?? 0) <= windowStart) {
        firstInWindow += 1;
      }
      const recent = firstInWindow === 0 ? previous : previous.slice(firstInWindow);

      if (recent.length >= rule.limit) {
        hits.set(key, recent);
        const oldest = recent[0] ?? current;
        return {
          allowed: false,
          remaining: 0,
          // When the oldest request leaves the window, one slot frees up.
          retryAfterSeconds: Math.max(1, Math.ceil((oldest + rule.windowMs - current) / 1000)),
        };
      }

      recent.push(current);
      hits.set(key, recent);
      return {
        allowed: true,
        remaining: rule.limit - recent.length,
        retryAfterSeconds: 0,
      };
    },

    /**
     * Without this the map grows once per distinct key forever, which turns a
     * defence against flooding into a way of exhausting memory - the attack it
     * was added to prevent, arriving through the mitigation.
     */
    sweep(): number {
      const current = now();
      let dropped = 0;
      for (const [key, timestamps] of hits) {
        const newest = timestamps[timestamps.length - 1] ?? 0;
        // An hour past the longest window any rule uses.
        if (current - newest > 3_600_000) {
          hits.delete(key);
          dropped += 1;
        }
      }
      return dropped;
    },

    get size(): number {
      return hits.size;
    },
  };
}

/**
 * The limits, named by what they defend.
 *
 * Public endpoints are keyed by client address; authenticated ones by firm,
 * because an authenticated caller's address may be a shared office NAT and one
 * busy firm should not lock out another sharing it.
 */
export const RATE_LIMITS = {
  /**
   * Printed in every client email and clicked by people with no account. The
   * token itself is a random uuid, so guessing is infeasible; this bounds the
   * load and the noise rather than the guessing.
   */
  unsubscribe: { limit: 30, windowMs: 60_000 },

  /**
   * Registering. Each one creates a firm, an owner and a subscription row, so
   * an unbounded caller fills the organizations table as fast as it can make
   * requests. A person does this once.
   */
  signUp: { limit: 5, windowMs: 3_600_000 },

  /**
   * Signing in, and changing a password.
   *
   * The per-account lockout in `app.sign_in_failed` is the real defence - it
   * cannot be dodged by rotating source addresses - and this is the other half:
   * it bounds an attacker spraying one password across many accounts, which the
   * per-account counter never sees.
   */
  signIn: { limit: 10, windowMs: 300_000 },

  /**
   * The recovery code. Twenty-six characters from a 32-symbol alphabet is far
   * past guessable, and this is tighter than sign-in anyway: the code is the
   * one credential whose loss cannot be undone by its owner.
   */
  recovery: { limit: 5, windowMs: 3_600_000 },

  /**
   * Asking for a reset code by mail. Every accepted request writes to somebody's
   * inbox, so this is per address on top of the database's own per-account cap
   * (one a minute, five a day): together they keep the endpoint from being a way
   * to flood a lawyer's mailbox from many names or many addresses.
   */
  passwordResetRequest: { limit: 5, windowMs: 3_600_000 },

  /**
   * Typing the mailed code back. Eight digits with five guesses per code is
   * already the real limit; this one keeps a single address from spraying
   * guesses across many accounts.
   */
  passwordResetCode: { limit: 10, windowMs: 3_600_000 },

  /**
   * Testing or saving a sending mailbox.
   *
   * These two are the only endpoints that make this server open a connection to
   * a host and port the caller chose, which makes an unlimited one a scanner:
   * the replies distinguish "nothing listening" from "wrong password" from "bad
   * certificate", and that difference is an answer about somebody else's
   * network. `mailboxHostProblem` refuses the addresses worth scanning and this
   * bounds the rest.
   *
   * A firm connects its mailbox once and gets it wrong two or three times while
   * finding the app password. Twelve an hour is generous for that and useless
   * for enumeration.
   */
  mailboxProbe: { limit: 12, windowMs: 3_600_000 },

  /**
   * Which provider an address lives at: one MX and at most two A lookups,
   * through our resolver, never a socket to anything the caller chose. Looser
   * than the probe because it is typed-as-you-go in the panel, but still bounded:
   * an unlimited one would be a free DNS oracle.
   */
  mailboxDetect: { limit: 30, windowMs: 3_600_000 },

  /**
   * An access export is the most expensive query in the system and produces the
   * most sensitive response. A firm answering requests does a handful a day.
   */
  dsrExport: { limit: 20, windowMs: 60_000 },

  /**
   * A calendar subscription address, fetched by Outlook or Google every few
   * hours. The token is 32 random bytes, so this bounds load, not guessing.
   */
  calendarFeed: { limit: 60, windowMs: 60_000 },

  /** Ordinary authenticated traffic. */
  authenticated: { limit: 120, windowMs: 60_000 },
} as const satisfies Record<string, RateLimitRule>;

/**
 * The client address, from the proxy header when one is trusted.
 *
 * `trustProxy` is off by default and must be turned on deliberately. A header
 * anyone can set is a rate-limit key anyone can rotate, so believing
 * X-Forwarded-For without a proxy in front is the same as having no limiter -
 * and it looks like having one, which is worse.
 */
export function clientAddress(
  headers: Record<string, string | string[] | undefined>,
  socketAddress: string | undefined,
  options: { trustProxy?: boolean } = {},
): string {
  if (options.trustProxy) {
    const forwarded = headers['x-forwarded-for'];
    const value = Array.isArray(forwarded) ? forwarded.join(',') : forwarded;
    // The right-most entry: the one our proxy appended, the address it actually
    // saw. The left-most is whatever the client chose to send - found in the
    // 2026-09-13 security audit, where taking it meant one header per request
    // was enough to walk past every limit. This assumes exactly one trusted
    // proxy in front; behind two, the proxy's own configuration must replace
    // the header rather than append to it.
    const entries = value?.split(',').map((entry) => entry.trim()).filter(Boolean) ?? [];
    const last = entries.at(-1);
    if (last) return last;
  }
  return socketAddress ?? 'unknown';
}
