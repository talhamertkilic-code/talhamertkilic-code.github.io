/**
 * robots.txt: reading it, and knowing when there isn't one.
 *
 * The politeness contract says the file is respected where it exists and that
 * its absence is not permission. Both halves were documented and neither was
 * implemented: `robots_cache` existed, `robots_excluded` existed as a failure
 * kind, and nothing ever fetched or parsed a robots file. This is that code.
 *
 * The half that is easy to get wrong is the second one, and it is not
 * theoretical. Measured 2026-09-09: kvkk.gov.tr and rekabet.gov.tr both answer
 * GET /robots.txt with **200 and an HTML page** - the site's home page and a
 * "sayfa bulunamadı" page respectively. Fed to a parser that looks for
 * `Disallow:` lines, both yield no rules, which is indistinguishable from a real
 * file that permits everything. The crawler would then record that robots.txt
 * allowed it, and the record would be false.
 *
 * So a body is only a robots file if it says so: text/plain, and containing at
 * least one directive line that belongs in one. Anything else is `absent`, which
 * is a different answer from `allowed` and is stored as a different answer.
 */

/** One group in the file: the agents it addresses and the rules it carries. */
interface RobotsGroup {
  agents: string[];
  rules: { allow: boolean; path: string }[];
  crawlDelayS: number | null;
}

export interface RobotsFile {
  groups: RobotsGroup[];
  /** Sitemaps are file-level, not group-level, per the specification. */
  sitemaps: string[];
}

/**
 * Does this response contain a robots file at all?
 *
 * Both conditions matter. The content type alone would accept a plain-text 404
 * body; the shape alone would accept an HTML page that happens to contain the
 * word "Sitemap". Together they are hard to trip accidentally, and the failure
 * direction is safe: a real robots file misread as absent means we apply our own
 * rules, which are stricter than any of these institutions ask for.
 */
export function looksLikeRobots(body: string, contentType: string | undefined): boolean {
  if (contentType !== undefined && !/^text\/plain\b/i.test(contentType)) return false;
  // A directive at the start of a line. `<!doctype html>` has none of these, and
  // neither does a plain-text error message.
  return /^\s*(user-agent|disallow|allow|sitemap|crawl-delay)\s*:/im.test(body);
}

/**
 * Parse a robots file.
 *
 * Consecutive `User-agent` lines share the group that follows them, which is why
 * agents accumulate until the first rule line and reset after it. Getting that
 * wrong splits `User-agent: A` / `User-agent: B` / `Disallow: /x` into a group
 * for A with the rule and a group for B with nothing - and B would then be told
 * it may fetch /x. TÜİK's file is written exactly that way, with fourteen agents
 * sharing one `Allow: /`.
 */
export function parseRobots(body: string): RobotsFile {
  const groups: RobotsGroup[] = [];
  const sitemaps: string[] = [];

  let pending: string[] = [];
  let current: RobotsGroup | null = null;

  for (const rawLine of body.split(/\r?\n/)) {
    // Comments run to end of line; a line that is only a comment disappears.
    const line = rawLine.replace(/#.*$/, '').trim();
    if (line === '') continue;

    const separator = line.indexOf(':');
    if (separator < 0) continue;

    const field = line.slice(0, separator).trim().toLowerCase();
    const value = line.slice(separator + 1).trim();

    switch (field) {
      case 'user-agent': {
        // A new agent line after a rule starts a new group.
        if (current !== null) {
          pending = [];
          current = null;
        }
        pending.push(value.toLowerCase());
        break;
      }

      case 'allow':
      case 'disallow': {
        if (pending.length === 0) continue; // a rule addressed to nobody
        if (current === null) {
          current = { agents: pending, rules: [], crawlDelayS: null };
          groups.push(current);
        }
        // `Disallow:` with an empty value means "nothing is disallowed" and must
        // not become a rule matching every path.
        if (field === 'disallow' && value === '') break;
        current.rules.push({ allow: field === 'allow', path: value });
        break;
      }

      case 'crawl-delay': {
        if (pending.length === 0) continue;
        if (current === null) {
          current = { agents: pending, rules: [], crawlDelayS: null };
          groups.push(current);
        }
        const seconds = Number(value.replace(',', '.'));
        if (Number.isFinite(seconds) && seconds > 0) current.crawlDelayS = seconds;
        break;
      }

      case 'sitemap':
        if (value !== '') sitemaps.push(value);
        break;

      default:
        // Noindex, Host, and whatever else a site invents. mevzuat.gov.tr's file
        // is 64 `Noindex:` lines addressed to Googlebot; none of them is a rule
        // about fetching, and treating an unknown field as one would be an
        // invention of our own.
        break;
    }
  }

  return { groups, sitemaps };
}

/**
 * The group that applies to us.
 *
 * Specific agent first, `*` second, nothing third - which is the specification's
 * order and also the conservative one: a site that writes a rule for our name
 * meant it for us, and a wildcard group is what it says to everyone else.
 */
function groupFor(file: RobotsFile, userAgent: string): RobotsGroup | null {
  const agent = userAgent.toLowerCase();

  const named = file.groups.find((g) =>
    g.agents.some((a) => a !== '*' && a !== '' && agent.includes(a)),
  );
  if (named) return named;

  return file.groups.find((g) => g.agents.includes('*')) ?? null;
}

/**
 * Does a rule pattern match this path?
 *
 * `*` matches any run of characters and `$` anchors the end - both are
 * extensions rather than the original standard, but every major crawler honours
 * them, and a site whose rule opens with a star before "search+results" (TCMB's
 * does) means them. Everything between is matched literally, so a path
 * containing regex metacharacters cannot turn a rule into a different rule.
 *
 * The star-slash pair is spelled out in words above rather than quoted, because
 * quoting it inside a block comment ends the comment: the parser then reads the
 * rest of the sentence as code. Measured here - the build failed pointing at a
 * line six below the real cause.
 */
function matches(pattern: string, path: string): boolean {
  if (pattern === '') return false;

  const anchored = pattern.endsWith('$');
  const body = anchored ? pattern.slice(0, -1) : pattern;

  const expression = body.split('*').map(escapeLiteral).join('.*');

  return new RegExp(`^${expression}${anchored ? '$' : ''}`).test(path);
}

/**
 * Every regular-expression metacharacter, escaped, so a rule is matched as the
 * text it is. Written as a lookup rather than a character class because the
 * class that expresses this is famously hard to read and easy to get subtly
 * wrong - and the cost of getting it wrong is a path that rewrites the rule
 * meant to constrain it.
 */
const META = new Set(['.', '+', '?', '^', '$', '(', ')', '|', '{', '}', '[', ']', '\\']);

function escapeLiteral(text: string): string {
  return [...text].map((character) => (META.has(character) ? `\\${character}` : character)).join('');
}

export type RobotsVerdict = 'allowed' | 'disallowed';

/**
 * May we fetch this path?
 *
 * Longest match wins, and `Allow` wins a tie. That is the documented behaviour
 * of every crawler a site would have tested its file against, so it is what the
 * author of the file expected when they wrote `Disallow: /x` next to
 * `Allow: /x/public`.
 */
export function pathVerdict(file: RobotsFile, path: string, userAgent: string): RobotsVerdict {
  const group = groupFor(file, userAgent);
  if (group === null) return 'allowed';

  let best: { allow: boolean; length: number } | null = null;

  for (const rule of group.rules) {
    if (!matches(rule.path, path)) continue;
    const length = rule.path.length;
    if (best === null || length > best.length || (length === best.length && rule.allow)) {
      best = { allow: rule.allow, length };
    }
  }

  return best === null || best.allow ? 'allowed' : 'disallowed';
}

/** A `Crawl-delay` addressed to us, in milliseconds. Null when none applies. */
export function crawlDelayMs(file: RobotsFile, userAgent: string): number | null {
  const group = groupFor(file, userAgent);
  if (group?.crawlDelayS == null) return null;
  return Math.round(group.crawlDelayS * 1000);
}

/** The path and query a robots rule is matched against. */
export function robotsPath(url: string): string {
  const parsed = new URL(url);
  return `${parsed.pathname}${parsed.search}`;
}
