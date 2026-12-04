/**
 * A firm's handle, derived from its name.
 *
 * Not cosmetic: the slug is also the sending subdomain, so it has to be a valid
 * DNS label - lowercase ASCII letters, digits and hyphens, not starting or
 * ending with one. A firm called "Öztürk & Çelik Hukuk Bürosu" must come out as
 * something a CNAME can point at.
 *
 * The Turkish letters are transliterated explicitly rather than left to Unicode
 * normalisation, because NFD does not decompose all of them: ı and ş and ğ carry
 * no combining accent that stripping diacritics would remove, so the usual
 * normalise-and-strip recipe silently drops them and turns "Işık" into "sk".
 */

const TURKISH: Record<string, string> = {
  ç: 'c', Ç: 'c',
  ğ: 'g', Ğ: 'g',
  ı: 'i', I: 'i',
  İ: 'i', i: 'i',
  ö: 'o', Ö: 'o',
  ş: 's', Ş: 's',
  ü: 'u', Ü: 'u',
};

/** The longest a DNS label may be. A slug is one label of the sending host. */
const MAX_LENGTH = 63;

export function slugify(name: string): string {
  const transliterated = [...name.trim()]
    .map((character) => TURKISH[character] ?? character)
    .join('')
    // Everything else that carries an accent - a firm named after a foreign
    // partner - loses it here rather than becoming a hyphen.
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

  const slug = transliterated
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_LENGTH)
    // Slicing can leave a trailing hyphen, which is not a legal DNS label.
    .replace(/-+$/, '');

  return slug;
}

/**
 * A slug that is not already taken.
 *
 * Two firms called "Yılmaz Hukuk" is not a mistake to reject - it is a Tuesday -
 * so the second one gets a suffix rather than an error. The caller supplies the
 * taken set from a single query, so this stays pure and testable.
 */
export function uniqueSlug(name: string, taken: ReadonlySet<string>): string {
  const base = slugify(name);

  // A name of nothing but punctuation, or of characters that all transliterate
  // away. Rare, but the alternative is an empty DNS label.
  const candidate = base === '' ? 'buro' : base;
  if (!taken.has(candidate)) return candidate;

  for (let n = 2; n < 1000; n += 1) {
    const suffix = `-${n}`;
    const next = `${candidate.slice(0, MAX_LENGTH - suffix.length).replace(/-+$/, '')}${suffix}`;
    if (!taken.has(next)) return next;
  }

  // Unreachable in practice, and a thrown error beats returning a duplicate that
  // a unique index would reject less legibly a moment later.
  throw new Error(`could not derive a free slug from "${name}"`);
}
