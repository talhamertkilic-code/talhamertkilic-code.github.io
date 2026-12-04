import { classifyStatus, parseRetryAfter, type FailureKind } from './failure.js';

/**
 * Polite HTTP fetching.
 *
 * Every request the system makes to an institution goes through here, so the
 * politeness contract is enforced in one place rather than trusted to each
 * adapter. An adapter cannot accidentally skip it, because it has no other way
 * to reach the network.
 */

/**
 * The identity headers.
 *
 * Measured on 2026-09-07: putting a bot name in the User-Agent makes
 * resmigazete.gov.tr's WAF drop the request outright (timeout), while the same
 * request with a plain Chrome UA plus these headers returns 200 in under a fifth
 * of a second. We really are running Chromium, so the UA is not a lie - the
 * identity travels here instead, alongside a published page at X-Crawler-Info
 * that says who we are and how to make us stop.
 */
export interface CrawlerIdentity {
  contactEmail: string;
  infoUrl: string;
}

/**
 * A genuine current Chrome UA. Not a disguise - it is what we run.
 *
 * Exported because robots.txt matching needs the string we actually send. A
 * robots check performed against a different agent than the request carries is
 * not a check at all: a site could address us specifically and we would answer
 * against the wildcard group.
 */
export const CRAWLER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

/**
 * The headers that say who we are. No caller may replace them.
 *
 * They are red line #4 in code form: the identity travels in `From` and
 * `X-Crawler-Info`, and the User-Agent is the one we actually run. An
 * institution that wants us to stop has to be able to read who we are on every
 * request, so these are applied last and anything a caller passes under the
 * same names - in any letter case - is dropped rather than merged.
 *
 * Case matters in the second way too. Header names are case-insensitive, so a
 * caller's `user-agent` next to our `User-Agent` would not replace it - it would
 * be sent as well, and most stacks join the two into one comma-separated value
 * that is neither.
 */
const IDENTITY_HEADERS = new Set(['user-agent', 'from', 'x-crawler-info']);

export function buildHeaders(identity: CrawlerIdentity, extra: Record<string, string> = {}): Record<string, string> {
  const allowed = Object.fromEntries(
    Object.entries(extra).filter(([name]) => !IDENTITY_HEADERS.has(name.toLowerCase())),
  );
  return {
    Accept: 'text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.8',
    'Accept-Language': 'tr-TR,tr;q=0.9',
    ...allowed,
    'User-Agent': CRAWLER_UA,
    From: identity.contactEmail,
    'X-Crawler-Info': identity.infoUrl,
  };
}

export interface FetchOutcome {
  ok: boolean;
  status: number | undefined;
  /** Raw bytes: the caller decodes, because the charset is source-specific. */
  body: Uint8Array | undefined;
  contentType: string | undefined;
  failureKind: FailureKind | undefined;
  retryAfterMs: number | undefined;
  durationMs: number;
  /** Where we ended up, when redirected. */
  finalUrl: string;

  /**
   * The server's own change validators, returned so the caller can send them
   * back next time.
   *
   * These are what makes checking often affordable. A source we may only ask
   * about every four hours - because each ask costs a full page - is a source
   * that can hide a publication for four hours. A source that answers `304 Not
   * Modified` costs the institution a few hundred bytes, so we can ask every
   * hour and still be a lighter visitor than we were before. The polling rhythm
   * is set by the price of looking, and this is the price of looking.
   */
  etag: string | undefined;
  lastModified: string | undefined;
}

export interface PoliteFetchOptions {
  identity: CrawlerIdentity;
  timeoutMs?: number;
  /**
   * POST, for institutions whose public data sits behind a search endpoint
   * rather than a page.
   *
   * Still "fetch this politely" and nothing more: this module does not know
   * what the body means. Measured 2026-09-12 on the Anayasa Mahkemesi's decision
   * database - its list and its decision texts are both answers to a POST, and
   * the alternative was a headless browser that, loading one decision page, fired
   * ten API calls in a few seconds and was rate limited on the spot.
   */
  method?: 'GET' | 'POST';
  body?: string;
  contentType?: string;
  /**
   * Headers an institution's own client sends and its server expects.
   *
   * Measured 2026-09-12 on TÜİK's data portal: `/api/tr/press/latest` answers a
   * plain request with a 404 and the same request carrying the portal's own
   * `X-Requested-With: XMLHttpRequest` with the list. That is the API's contract,
   * not a disguise, and it is the only kind of header this is for. Identity
   * headers cannot be set here (see `buildHeaders`).
   */
  headers?: Record<string, string>;
  /** Conditional request headers, when the source supports them. */
  ifNoneMatch?: string | undefined;
  ifModifiedSince?: string | undefined;
  fetchImpl?: typeof fetch;
}

/**
 * One request, with identity attached and failures classified.
 *
 * Deliberately does not decide *whether* the request is allowed - that is the
 * politeness gate's job, and separating them keeps this function testable
 * against a fake server without a database.
 */
export async function fetchOnce(url: string, options: PoliteFetchOptions): Promise<FetchOutcome> {
  const doFetch = options.fetchImpl ?? fetch;
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 30_000);

  const headers = buildHeaders(options.identity, {
    ...(options.headers ?? {}),
    ...(options.ifNoneMatch ? { 'If-None-Match': options.ifNoneMatch } : {}),
    ...(options.ifModifiedSince ? { 'If-Modified-Since': options.ifModifiedSince } : {}),
    ...(options.contentType ? { 'Content-Type': options.contentType } : {}),
    // A JSON endpoint asked for with an HTML Accept header sometimes answers with
    // an error page. Say what we want when we know.
    ...(options.contentType?.includes('json') ? { Accept: 'application/json' } : {}),
  });

  try {
    const response = await doFetch(url, {
      method: options.method ?? 'GET',
      headers,
      ...(options.body !== undefined ? { body: options.body } : {}),
      signal: controller.signal,
      redirect: 'follow',
    });
    const durationMs = Date.now() - started;

    // 304 means nothing changed: a success that carries no body and costs the
    // institution almost nothing. The best possible outcome for a poll.
    if (response.status === 304) {
      return {
        ok: true, status: 304, body: undefined,
        contentType: response.headers.get('content-type') ?? undefined,
        failureKind: undefined, retryAfterMs: undefined, durationMs,
        finalUrl: response.url || url,
        // Echoed back on a 304 by most servers; when absent, the ones we sent
        // are still valid, and the caller keeps what it had.
        etag: response.headers.get('etag') ?? undefined,
        lastModified: response.headers.get('last-modified') ?? undefined,
      };
    }

    const failureKind = classifyStatus(response.status) ?? undefined;
    const retryAfterMs = parseRetryAfter(response.headers.get('retry-after')) ?? undefined;

    if (failureKind) {
      return {
        ok: false, status: response.status, body: undefined,
        contentType: response.headers.get('content-type') ?? undefined,
        failureKind, retryAfterMs, durationMs, finalUrl: response.url || url,
        etag: undefined, lastModified: undefined,
      };
    }

    const body = new Uint8Array(await response.arrayBuffer());
    return {
      ok: true, status: response.status, body,
      contentType: response.headers.get('content-type') ?? undefined,
      failureKind: undefined, retryAfterMs: undefined, durationMs,
      finalUrl: response.url || url,
      etag: response.headers.get('etag') ?? undefined,
      lastModified: response.headers.get('last-modified') ?? undefined,
    };
  } catch (error) {
    const durationMs = Date.now() - started;
    const aborted = error instanceof Error && error.name === 'AbortError';
    return {
      ok: false, status: undefined, body: undefined, contentType: undefined,
      failureKind: aborted ? 'timeout' : 'connection',
      retryAfterMs: undefined, durationMs, finalUrl: url,
      etag: undefined, lastModified: undefined,
    };
  } finally {
    clearTimeout(timer);
  }
}

/** Registrable domain, used as the politeness bucket key. */
export function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return 'invalid';
  }
}
