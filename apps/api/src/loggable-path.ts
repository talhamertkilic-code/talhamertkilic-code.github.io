/**
 * The request path, safe to write to a log.
 *
 * Found in the 2026-09-13 security review: the rate-limit warning and the
 * catch-all error logged `req.url` whole. That is the unsubscribe token in
 * `/abonelik/<token>` and Google's one-time `code` and our `state` on the OAuth
 * callback - credentials, however short-lived, sitting in log storage that
 * outlives them and is read by more people than the database is. The query
 * string goes, and the token segment is replaced by its name.
 *
 * The calendar address was missed when it was built (found 2026-09-20) and is
 * the worst of the three to lose: it does not expire, it needs no session, and
 * it opens the firm's whole compliance calendar to whoever holds it. A rate
 * limit refusal or a failed request was enough to write one into the log.
 *
 * Every path whose last segment is a credential belongs in this list. Adding a
 * route that carries one means adding it here - which is why they are together
 * rather than each hidden at its own call site.
 */
const TOKEN_IN_PATH: readonly [RegExp, string][] = [
  [/^\/abonelik\/[^/]+/, '/abonelik/:token'],
  [/^\/takvim\/ics\/[^/]+/, '/takvim/ics/:token'],
];

export function loggablePath(rawUrl: string | undefined): string {
  const path = (rawUrl ?? '/').split(/[?#]/, 1)[0] || '/';
  for (const [pattern, name] of TOKEN_IN_PATH) {
    if (pattern.test(path)) return path.replace(pattern, name);
  }
  return path;
}
