import { timingSafeEqual } from 'node:crypto';
import { operationsSnapshot, type Database } from '@mr/db';
import type { HttpResponse } from './unsubscribe.js';

/**
 * The operations view, for us rather than for a law firm.
 *
 * "When did the robots last run" is a question asked from a phone on a Sunday,
 * and until now the only thing that could answer it was `ops:status` at a
 * terminal. A question that costs a laptop is a question that does not get
 * asked, and a crawler nobody checks is one that stops quietly.
 *
 * Deliberately not behind the firm's session. The data here belongs to no
 * tenant - source names, timestamps and counts, no firm, no client, no address -
 * and the people who need it are not users of the product. So it takes one
 * shared operator token, which is the right shape for a thing with two readers
 * and no accounts.
 *
 * It is a read. There is no operator endpoint that changes anything, on purpose:
 * the one action an operator has - crawl this source now - goes through Telegram,
 * where the chat id is a second credential nobody can guess from a leaked token.
 */

export interface OperationsDeps {
  db: Database;
  /** From `OPS_TOKEN`. Absent means the endpoint refuses everybody. */
  token?: string | undefined;
  /**
   * Origins whose pages may read the answer: the site's own, plus
   * OPS_ALLOWED_ORIGINS. Any other origin gets no CORS header, so a page
   * there cannot read the response even with the right token.
   */
  allowedOrigins?: readonly string[] | undefined;
  /** Development only: any http://localhost port, so the local panel keeps working. */
  allowLocalhost?: boolean | undefined;
  log?: (event: Record<string, unknown>) => void;
  /**
   * What the API process says about itself: its configuration as flags and how
   * long it has been up. Answered by the process that serves the request, so
   * it is true of the API that is actually running.
   */
  report?: () => Record<string, unknown>;
}

/**
 * The origin to name in Access-Control-Allow-Origin, or null for none.
 *
 * It used to be whatever the request said. That was never exploitable - the
 * header only rode on a response the right token had already unlocked - but
 * reflecting any origin is the first line of every penetration test report,
 * and a list of two is not a burden.
 */
export function permittedOrigin(
  origin: string | undefined,
  allowed: readonly string[],
  allowLocalhost: boolean,
): string | null {
  if (!origin) return null;
  if (allowed.includes(origin)) return origin;
  if (allowLocalhost && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return origin;
  return null;
}

function corsHeaders(
  deps: Pick<OperationsDeps, 'allowedOrigins' | 'allowLocalhost'>,
  origin: string | undefined,
): Record<string, string> {
  const permitted = permittedOrigin(origin, deps.allowedOrigins ?? [], deps.allowLocalhost ?? false);
  // Vary either way: a cache must not hand one origin's answer to another.
  return permitted ? { 'Access-Control-Allow-Origin': permitted, Vary: 'Origin' } : { Vary: 'Origin' };
}

function json(status: number, payload: unknown, extraHeaders: Record<string, string> = {}): HttpResponse {
  return {
    status,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(payload),
    headers: { 'Cache-Control': 'no-store', ...extraHeaders },
  };
}

/**
 * Constant-time, and length-safe.
 *
 * `timingSafeEqual` throws on a length mismatch, which would itself leak the
 * length - so the comparison happens on digests of equal size. A token check
 * that answers faster for a wrong first character is a token that gets guessed.
 */
function tokenMatches(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  if (a.length !== b.length) {
    // Still do the work, so the answer takes the same time either way.
    timingSafeEqual(a, a);
    return false;
  }
  return timingSafeEqual(a, b);
}

/** GET /operasyon - the whole picture, as data. */
export async function getOperations(
  deps: OperationsDeps,
  authorization: string | undefined,
  origin: string | undefined,
): Promise<HttpResponse> {
  if (!deps.token) {
    return json(501, { error: 'Operasyon görünümü yapılandırılmamış (OPS_TOKEN).' });
  }

  const given = /^Bearer (.+)$/i.exec((authorization ?? '').trim())?.[1];
  if (!given || !tokenMatches(given, deps.token)) {
    deps.log?.({ level: 'warn', event: 'operations_denied' });
    // The hint is for the operator who typed a key and got "no": the cause nine
    // times in ten is a key changed in .env after the process started, which
    // cost an evening once. A request that sent no key at all is a scanner, and
    // a scanner gets the bare refusal.
    return json(
      401,
      given
        ? {
            error: 'Yetkisiz.',
            ipucuTr:
              'Anahtar eşleşmedi. API, OPS_TOKEN değerini yalnızca açılışta okur: ' +
              '.env dosyasını değiştirdiyseniz API sürecini yeniden başlatın.',
          }
        : { error: 'Yetkisiz.' },
      corsHeaders(deps, origin),
    );
  }

  const snapshot = await operationsSnapshot(deps.db);

  // The page may be served from somewhere else - Vercel, a laptop - so the
  // answer names who may read it rather than assuming same-origin. A named
  // origin rather than a wildcard, because a wildcard plus a bearer token is
  // the pair browsers refuse anyway.
  return json(200, { ...snapshot, api: deps.report?.() ?? {} }, corsHeaders(deps, origin));
}

/** The browser's question before the real one. */
export function operationsPreflight(
  deps: Pick<OperationsDeps, 'allowedOrigins' | 'allowLocalhost'>,
  origin: string | undefined,
): HttpResponse {
  return {
    status: 204,
    contentType: 'text/plain; charset=utf-8',
    body: '',
    headers: {
      ...corsHeaders(deps, origin),
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization',
      'Access-Control-Max-Age': '600',
    },
  };
}
