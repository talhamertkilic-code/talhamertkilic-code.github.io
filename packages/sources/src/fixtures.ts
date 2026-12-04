/**
 * Recording a fixture without carrying somebody else's credential into the repo.
 *
 * Found the hard way on 2026-09-12: TÜRKPATENT's announcement page embeds the
 * institution's own live Google Maps API key in its page configuration, and the
 * recorded fixture carried it into a commit. The pre-commit guard caught it and
 * it was right to - the key is not ours, we have no business republishing it,
 * and a repository is the last place a working credential should sit.
 *
 * These pages are written by other people and we do not control what they put in
 * them. So the redaction runs on the way in, every time, rather than depending on
 * anyone remembering to look.
 *
 * What is deliberately NOT done here: stripping scripts, minifying, or
 * prettifying. A fixture is evidence of what the institution actually served,
 * and a doctored one turns a "the site changed" regression test into a test of
 * our own tidying. Only credentials go, and each one leaves a visible marker
 * saying so.
 */

/** The same shapes the repository's pre-commit guard looks for. */
const CREDENTIAL_PATTERNS: readonly { name: string; re: RegExp }[] = [
  { name: 'anthropic', re: /sk-ant-api[0-9]{2}-[A-Za-z0-9_-]{20,}/g },
  { name: 'openai-project', re: /sk-proj-[A-Za-z0-9_-]{20,}/g },
  { name: 'openai', re: /sk-[A-Za-z0-9]{32,}/g },
  { name: 'google-api', re: /AIza[0-9A-Za-z_-]{35}/g },
  { name: 'slack', re: /xox[baprs]-[A-Za-z0-9-]{10,}/g },
  { name: 'github', re: /gh[pousr]_[A-Za-z0-9]{36}/g },
  { name: 'google-oauth-secret', re: /GOCSPX-[A-Za-z0-9_-]{20,}/g },
  { name: 'private-key', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  { name: 'telegram', re: /[0-9]{8,10}:AA[A-Za-z0-9_-]{33}/g },
];

export interface RedactionResult {
  html: string;
  /** What was removed, by pattern name. Empty on a clean page. */
  removed: string[];
}

/**
 * Replace anything credential-shaped with a marker that says what happened.
 *
 * The marker keeps the same rough shape as what it replaces, so a parser that
 * happened to depend on the surrounding markup still sees a well-formed
 * attribute value rather than an empty string.
 */
export function redactCredentials(html: string): RedactionResult {
  let out = html;
  const removed: string[] = [];

  for (const { name, re } of CREDENTIAL_PATTERNS) {
    re.lastIndex = 0;
    if (!re.test(out)) continue;
    removed.push(name);
    re.lastIndex = 0;
    out = out.replace(re, `REDACTED_${name.toUpperCase().replace(/-/g, '_')}_NOT_OURS`);
  }

  return { html: out, removed };
}
