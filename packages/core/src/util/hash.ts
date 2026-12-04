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

/**
 * Plain SHA-256, hex.
 *
 * For the values this system stores as fingerprints rather than as themselves:
 * the calendar feed token, the invitation token, the refresh token. All three
 * are high-entropy values we generated, so there is nothing to slow down and a
 * password KDF would only make the lookup expensive.
 *
 * Lived in `packages/delivery/src/oauth.ts` until the mailbox stopped being an
 * OAuth grant, which was never the right home for it - it hashes tokens, not
 * mail.
 */
export function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}
