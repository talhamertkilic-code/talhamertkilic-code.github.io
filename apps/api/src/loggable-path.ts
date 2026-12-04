/**
 * The request path, safe to write to a log.
 *
 * Found in the 2026-09-13 security review: the rate-limit warning and the
 * catch-all error logged `req.url` whole. That is the unsubscribe token in
 * `/abonelik/<token>` and Google's one-time `code` and our `state` on the OAuth
 * callback - credentials, however short-lived, sitting in log storage that
 * outlives them and is read by more people than the database is. The query
 * string goes, and the token segment is replaced by its name.
 */
export function loggablePath(rawUrl: string | undefined): string {
  const path = (rawUrl ?? '/').split(/[?#]/, 1)[0] || '/';
  return path.replace(/^\/abonelik\/[^/]+/, '/abonelik/:token');
}
