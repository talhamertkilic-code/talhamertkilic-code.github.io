/**
 * Reducing an address to the mailbox it actually reaches.
 *
 * The trial is claimable once per mailbox, permanently - including after the
 * account is deleted. A guard that compares raw addresses stops nobody:
 * `a.h.m.e.t+deneme@gmail.com`, `ahmet+2@gmail.com` and `Ahmet@Gmail.com` are
 * one inbox, and anyone who wants a sixth day works that out in a minute.
 *
 * So the comparison is made on a normalised form, and the normalisation is
 * deliberately narrow. Case and plus-addressing are folded for everybody,
 * because every provider in practice treats them as one mailbox. Dots are
 * folded only for Gmail, because only Gmail promises to ignore them - stripping
 * them everywhere would merge two genuinely different people at a provider that
 * treats `a.b@` and `ab@` as separate, and refusing a real firm their trial is
 * a worse failure than granting a second one.
 */

/** Providers that deliver `a.b@` and `ab@` to the same inbox. */
const DOT_INSENSITIVE = new Set(['gmail.com', 'googlemail.com']);

/** Domains that are the same service under different names. */
const DOMAIN_ALIASES: Record<string, string> = {
  'googlemail.com': 'gmail.com',
};

/**
 * The mailbox key for an address, or null if it is not an address at all.
 *
 * Returns null rather than throwing: a malformed address at signup is the
 * validator's problem, and this function refusing to answer is more useful to
 * the caller than an exception it has to catch to find out.
 */
export function trialMailboxKey(rawEmail: string): string | null {
  const trimmed = rawEmail.trim();
  const at = trimmed.lastIndexOf('@');
  if (at <= 0 || at === trimmed.length - 1) return null;

  const local = trimmed.slice(0, at);
  const domain = trimmed.slice(at + 1).toLowerCase();

  // No dot in the domain is not a deliverable address, and accepting it would
  // put a junk key in a table that never forgets.
  if (!domain.includes('.') || domain.startsWith('.') || domain.endsWith('.')) return null;

  const canonicalDomain = DOMAIN_ALIASES[domain] ?? domain;

  // Everything from the first `+` is a tag the provider discards.
  const plus = local.indexOf('+');
  let canonicalLocal = (plus === -1 ? local : local.slice(0, plus)).toLowerCase();

  if (DOT_INSENSITIVE.has(canonicalDomain)) {
    canonicalLocal = canonicalLocal.replaceAll('.', '');
  }

  if (canonicalLocal.length === 0) return null;

  return `${canonicalLocal}@${canonicalDomain}`;
}
