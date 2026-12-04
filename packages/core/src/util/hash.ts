import { createHash } from 'node:crypto';

/**
 * Content hash used for change detection and de-duplication.
 *
 * Not an optimisation: resmigazete.gov.tr answers with `Cache-Control: no-store`
 * and sends neither ETag nor Last-Modified (measured 2026-09-07), so conditional
 * requests cannot tell us whether a page changed. Hashing the normalised body is
 * the only reliable signal there.
 */
export function contentHash(body: string): string {
  return createHash('sha256').update(normaliseForHash(body), 'utf8').digest('hex');
}

/**
 * Strip the noise that changes on every render - CSRF tokens, session ids,
 * timestamps, view state - so a re-fetch of unchanged content hashes the same.
 */
export function normaliseForHash(body: string): string {
  return body
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\b(?:__VIEWSTATE|__EVENTVALIDATION|csrf[_-]?token|_token)\b\s*=\s*"[^"]*"/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}
