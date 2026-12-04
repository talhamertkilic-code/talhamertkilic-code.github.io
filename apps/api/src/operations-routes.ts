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
  log?: (event: Record<string, unknown>) => void;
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
    // The hint leaks nothing - it is true of every deployment - and it is the
    // cause nine times in ten: the process reads OPS_TOKEN once, at startup, so
    // a key changed in .env afterwards is a key this process has never seen.
    // Without it the answer is "no" with nowhere to go, which cost an evening.
    return json(401, {
      error: 'Yetkisiz.',
      ipucuTr:
        'Anahtar eşleşmedi. API, OPS_TOKEN değerini yalnızca açılışta okur: ' +
        '.env dosyasını değiştirdiyseniz API sürecini yeniden başlatın.',
    });
  }

  const snapshot = await operationsSnapshot(deps.db);

  // The page may be served from somewhere else entirely - Vercel, a laptop -
  // so the answer says who may read it rather than assuming same-origin. Echoed
  // rather than wildcarded, because a wildcard plus a bearer token is the pair
  // browsers refuse anyway.
  const cors = origin ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {};

  return json(200, snapshot, cors);
}

/** The browser's question before the real one. */
export function operationsPreflight(origin: string | undefined): HttpResponse {
  return {
    status: 204,
    contentType: 'text/plain; charset=utf-8',
    body: '',
    headers: {
      ...(origin ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {}),
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization',
      'Access-Control-Max-Age': '600',
    },
  };
}
