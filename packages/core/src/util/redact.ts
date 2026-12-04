import { createHash } from 'node:crypto';

/**
 * Personal data must not appear in logs (CLAUDE.md, conventions). When we need to
 * correlate log lines for one recipient, log this stable pseudonym instead of the
 * address itself.
 */
export function pseudonymiseEmail(email: string): string {
  return `eml_${createHash('sha256').update(email.trim().toLowerCase(), 'utf8').digest('hex').slice(0, 16)}`;
}

const EMAIL_PATTERN = /[\w.+-]+@[\w-]+\.[\w.-]+/g;

/** Last-resort scrub for free text that may carry an address into a log line. */
export function redactEmails(text: string): string {
  return text.replace(EMAIL_PATTERN, (m) => pseudonymiseEmail(m));
}

/** Keys whose values are never logged, whatever their content. */
export const SENSITIVE_KEYS: readonly string[] = [
  'password', 'token', 'access_token', 'refresh_token', 'authorization',
  'apiKey', 'api_key', 'secret', 'cookie', 'set-cookie',
  'email', 'recipientEmail', 'consentEvidence',
];
