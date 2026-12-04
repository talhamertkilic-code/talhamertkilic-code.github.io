import { randomBytes, randomInt, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCallback) as (
  password: string | Buffer,
  salt: Buffer,
  keylen: number,
  options: { N: number; r: number; p: number; maxmem: number },
) => Promise<Buffer>;

/**
 * Passwords, hashed with scrypt.
 *
 * scrypt rather than argon2id, and the reason is the dependency rather than the
 * algorithm. argon2id is the better function on paper; every Node binding for it
 * is a native module, which means a compiler in the build image and a binary that
 * has to match the platform - on a project that is developed on Windows and
 * deployed on Linux. scrypt is in `node:crypto`, is memory-hard, and is on
 * OWASP's list of acceptable choices with parameters it names. A password
 * function nobody can build is not more secure than one everybody can.
 *
 * bcrypt was the other candidate and is the one to avoid here: it silently
 * truncates at 72 bytes, and a Turkish passphrase reaches 72 bytes sooner than
 * anyone expects.
 *
 * The parameters travel inside the hash, so raising the cost later does not
 * invalidate a single stored password: `verifyPassword` reports when a hash was
 * made under weaker settings and the caller re-hashes on the way through.
 */

/**
 * N=2^16, r=8, p=1: OWASP's recommended scrypt parameters, about 64 MiB and
 * ~100ms on a modern core. The cost is the point - it is what a login endpoint
 * spends so that an offline attacker has to spend it too, ten billion times.
 */
const PARAMS = { N: 65_536, r: 8, p: 1 } as const;
const KEY_BYTES = 32;
const SALT_BYTES = 16;

/**
 * Node's default maxmem is 32 MiB and N=2^16 needs roughly 128 * N * r = 64 MiB.
 * Without this the call fails with `Invalid scrypt params`, which is a confusing
 * way to be told the settings are stronger than the default ceiling allows.
 */
function maxmem(params: { N: number; r: number }): number {
  return 256 * params.N * params.r;
}

/** `scrypt$N$r$p$<salt base64url>$<hash base64url>` - parsed by `verifyPassword`. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const derived = await scrypt(normalise(password), salt, KEY_BYTES, {
    ...PARAMS,
    maxmem: maxmem(PARAMS),
  });
  return [
    'scrypt',
    PARAMS.N,
    PARAMS.r,
    PARAMS.p,
    salt.toString('base64url'),
    derived.toString('base64url'),
  ].join('$');
}

export interface PasswordCheck {
  valid: boolean;
  /** True when the stored hash used weaker parameters than we use today. */
  needsRehash: boolean;
}

/**
 * Verify a password against a stored hash.
 *
 * Never throws on a malformed or absent hash - it answers `false`. A login
 * endpoint that throws for an unknown account and returns false for a wrong
 * password tells whoever is guessing which half of their guess was right, and
 * the two paths must be indistinguishable from outside.
 */
export async function verifyPassword(
  password: string,
  stored: string | null | undefined,
): Promise<PasswordCheck> {
  const parsed = parse(stored);
  if (!parsed) return { valid: false, needsRehash: false };

  const derived = await scrypt(normalise(password), parsed.salt, parsed.hash.length, {
    N: parsed.N,
    r: parsed.r,
    p: parsed.p,
    maxmem: maxmem(parsed),
  });

  // Constant time. A comparison that returns early on the first wrong byte
  // leaks, byte by byte, what the right answer would have been.
  const valid = derived.length === parsed.hash.length && timingSafeEqual(derived, parsed.hash);

  return {
    valid,
    needsRehash: valid && (parsed.N < PARAMS.N || parsed.r < PARAMS.r || parsed.p < PARAMS.p),
  };
}

/**
 * The work a wrong username should still cost.
 *
 * `begin_sign_in` returns a row with a null hash for an account that does not
 * exist, and without this the endpoint would answer immediately - so the time
 * taken would say whether the name is registered. The password is hashed against
 * a throwaway salt and the result discarded.
 */
export async function burnPasswordTime(password: string): Promise<void> {
  await scrypt(normalise(password), randomBytes(SALT_BYTES), KEY_BYTES, {
    ...PARAMS,
    maxmem: maxmem(PARAMS),
  });
}

function parse(
  stored: string | null | undefined,
): { N: number; r: number; p: number; salt: Buffer; hash: Buffer } | null {
  if (!stored) return null;
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return null;

  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (!Number.isSafeInteger(N) || !Number.isSafeInteger(r) || !Number.isSafeInteger(p)) return null;
  // A hash claiming absurd parameters is a denial-of-service switch: the
  // verification would allocate whatever it asked for. These are the widest
  // settings this codebase has ever written, not a guess.
  if (N < 1024 || N > 1_048_576 || r < 1 || r > 32 || p < 1 || p > 16) return null;

  const salt = Buffer.from(parts[4] ?? '', 'base64url');
  const hash = Buffer.from(parts[5] ?? '', 'base64url');
  if (salt.length < 8 || hash.length < 16) return null;

  return { N, r, p, salt, hash };
}

/**
 * Unicode normalisation before hashing.
 *
 * `ş` can be one code point or `s` plus a combining cedilla, and the two are the
 * same character to everyone except a byte comparison. A password typed on a
 * Turkish keyboard on macOS and the same password typed on Windows would
 * otherwise hash differently, and the person would be locked out of their own
 * account by an invisible difference.
 */
function normalise(password: string): string {
  return password.normalize('NFKC');
}

/** Minimum length, in characters. Short enough to be usable, long enough to matter. */
export const PASSWORD_MIN_LENGTH = 10;
/** A ceiling, so a megabyte of text cannot be sent to a memory-hard function. */
export const PASSWORD_MAX_LENGTH = 200;

/**
 * Why a password is refused, in the words the person reading it needs.
 *
 * Length first and composition rules absent, deliberately. Mandatory symbols and
 * digits produce `Sifre123!` and nothing else; length is what actually costs an
 * attacker. NIST dropped the composition rules for this reason, and the one rule
 * kept here is the one it added: refuse the passwords everybody picks.
 */
export function passwordProblem(password: string): string | null {
  const value = normalise(password ?? '');
  if (value.length < PASSWORD_MIN_LENGTH) {
    return `Şifre en az ${PASSWORD_MIN_LENGTH} karakter olmalı.`;
  }
  if (value.length > PASSWORD_MAX_LENGTH) {
    return `Şifre en çok ${PASSWORD_MAX_LENGTH} karakter olabilir.`;
  }
  if (/^(.)\1*$/.test(value)) {
    return 'Şifre tek bir karakterin tekrarı olamaz.';
  }
  if (COMMON_PASSWORDS.has(value.toLowerCase())) {
    return 'Bu şifre çok yaygın; saldırganların ilk denediği listelerde yer alıyor.';
  }
  return null;
}

/**
 * The passwords that get tried first.
 *
 * A short list rather than a downloaded corpus: the long tail is what the length
 * rule and the per-account lockout are for, and a 100MB word list is a
 * dependency to keep current. Turkish entries included, because an attacker
 * targeting Turkish law firms uses a Turkish list.
 */
const COMMON_PASSWORDS = new Set([
  'password', 'password1', 'password123', '1234567890', '12345678901',
  'qwertyuiop', 'qwerty1234', 'iloveyou12', 'administrator',
  'sifre123456', 'parola12345', 'mevzudar123', 'avukat12345',
  'turkiye1234', 'galatasaray', 'fenerbahce1', 'besiktas123',
]);

/**
 * The recovery code, shown once and never again.
 *
 * Twenty-six letters and digits from a 32-character alphabet - about 130 bits,
 * which is far past anything guessable and the only credential standing between
 * a forgotten password and a lost account, since we hold no address to send a
 * reset link to.
 *
 * Crockford's alphabet: no I, L, O or U, so a code read off a screen and typed
 * back cannot become a different code through a confused one and l, or zero and
 * O. Grouped in fives because that is how people copy things accurately.
 */
const RECOVERY_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export function generateRecoveryCode(): string {
  const groups: string[] = [];
  for (let group = 0; group < 5; group += 1) {
    // rejection-free: 32 divides 256, so every byte maps to exactly one symbol
    // and the distribution stays uniform.
    const bytes = randomBytes(5);
    groups.push([...bytes].map((byte) => RECOVERY_ALPHABET[byte % 32]).join(''));
  }
  return groups.join('-');
}

/**
 * Accept a recovery code however it was copied.
 *
 * Hyphens, spaces and lower case all come back from a person retyping what they
 * wrote down, and none of them is a different code. The confusable characters
 * are folded to what they must have meant, since the alphabet never contains
 * their alternatives.
 */
export function normaliseRecoveryCode(code: string): string {
  return (code ?? '')
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1')
    .replace(/U/g, 'V');
}

/**
 * The code mailed to a member who asked for a password reset (`20261005100000`).
 *
 * Eight digits rather than the usual six because the mailbox it goes to is not
 * ours to secure and the guessing budget is what keeps it safe: five wrong
 * guesses end a code and an account gets at most five codes a day, so a stranger
 * has one chance in four million a day. Digits only, because it is read off a
 * phone and typed into a laptop.
 */
export const RESET_CODE_LENGTH = 8;

export function generateResetCode(): string {
  // randomInt is uniform over the range (no modulo bias) and CSPRNG-backed.
  return String(randomInt(0, 10 ** RESET_CODE_LENGTH)).padStart(RESET_CODE_LENGTH, '0');
}

/** Accept the code however it was copied: "1234 5678", "1234-5678", with a stray tab. */
export function normaliseResetCode(code: string): string {
  return (code ?? '').replace(/[^0-9]/g, '');
}

/** The same rule the database enforces, so the form can say it before the round trip. */
const USERNAME_SHAPE = /^[a-z0-9][a-z0-9._-]{1,30}[a-z0-9]$/;

/**
 * One definition of what a username becomes, matching `app.normalise_username`.
 *
 * `toLowerCase` alone is wrong for Turkish - it maps `I` to `ı` under a Turkish
 * locale and to `i` elsewhere, so the same typed name would produce different
 * accounts on different machines. The dotted and dotless pairs are mapped
 * explicitly first, to the ASCII letters the shape allows.
 */
export function normaliseUsername(username: string): string {
  const folded = (username ?? '').trim().replace(/[İIıÇçĞğÖöŞşÜü]/g, (character) => {
    const map: Record<string, string> = {
      'İ': 'i', 'I': 'i', 'ı': 'i',
      'Ç': 'c', 'ç': 'c', 'Ğ': 'g', 'ğ': 'g',
      'Ö': 'o', 'ö': 'o', 'Ş': 's', 'ş': 's', 'Ü': 'u', 'ü': 'u',
    };
    return map[character] ?? character;
  });
  return folded.toLowerCase();
}

export function usernameProblem(username: string): string | null {
  const value = normaliseUsername(username);
  if (!USERNAME_SHAPE.test(value)) {
    return 'Giriş adı 3-32 karakter olmalı; İngilizce harf, rakam, nokta, tire ve alt çizgi kullanılabilir.';
  }
  return null;
}
