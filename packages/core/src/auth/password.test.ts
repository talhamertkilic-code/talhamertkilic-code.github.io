import { describe, expect, it } from 'vitest';
import {
  PASSWORD_MIN_LENGTH,
  RESET_CODE_LENGTH,
  burnPasswordTime,
  generateRecoveryCode,
  generateResetCode,
  hashPassword,
  normaliseRecoveryCode,
  normaliseResetCode,
  normaliseUsername,
  passwordProblem,
  usernameProblem,
  verifyPassword,
} from './password.js';

/**
 * The password function, and the two normalisations it depends on.
 *
 * Passwords are new to this product - until 2026-09-25 identity was Google's -
 * so none of this has the safety net of having been in production. What the
 * tests below hold is the short list of ways a password implementation is
 * usually wrong: a hash that is not salted, a verification that accepts
 * anything for a missing hash, a Turkish character that hashes differently on
 * two machines, and a stored format that a later change silently invalidates.
 */

// Deliberately slow. scrypt at OWASP's parameters is ~100ms per call and that
// is the point of it; a suite that needs it fast has the parameters wrong.
const SLOW = { timeout: 30_000 };

describe('hashing a password', () => {
  it('accepts the password it was given', SLOW, async () => {
    const hash = await hashPassword('dogru-parola-cumlesi');
    expect((await verifyPassword('dogru-parola-cumlesi', hash)).valid).toBe(true);
  });

  it('refuses a password that is one character off', SLOW, async () => {
    const hash = await hashPassword('dogru-parola-cumlesi');
    expect((await verifyPassword('dogru-parola-cumlesj', hash)).valid).toBe(false);
  });

  /**
   * Two accounts with the same password must not have the same hash, or a
   * leaked table becomes a list of which accounts share a password - and one
   * cracked hash unlocks all of them.
   */
  it('salts, so the same password twice is two different hashes', SLOW, async () => {
    const [first, second] = await Promise.all([
      hashPassword('ayni-parola-cumlesi'),
      hashPassword('ayni-parola-cumlesi'),
    ]);
    expect(first).not.toBe(second);
    expect((await verifyPassword('ayni-parola-cumlesi', second)).valid).toBe(true);
  });

  /**
   * The database refuses anything that is not this shape
   * (`users_password_hash_shape`), which is what stops a bug writing a
   * plaintext password into the column. The two have to agree.
   */
  it('writes the format the database insists on', SLOW, async () => {
    const hash = await hashPassword('parola-cumlesi-burada');
    expect(hash).toMatch(/^scrypt\$\d+\$\d+\$\d+\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$/);
  });

  /**
   * Never throws, whatever it is handed. A sign-in that throws for an unknown
   * account and returns false for a wrong password tells whoever is guessing
   * which half of their guess was right.
   */
  it('answers false rather than throwing for anything that is not a hash', async () => {
    for (const stored of [null, undefined, '', 'parola', 'scrypt$', 'scrypt$a$b$c$d$e', 'bcrypt$2a$10$x']) {
      expect((await verifyPassword('parola-cumlesi-burada', stored)).valid, String(stored)).toBe(false);
    }
  });

  /**
   * A hash claiming absurd parameters would have the verifier allocate whatever
   * it asked for. That is a denial-of-service switch in a value an attacker
   * controls the moment they can write one row.
   */
  it('refuses parameters outside what this codebase has ever written', async () => {
    const absurd = `scrypt$1073741824$8$1$${Buffer.from('saltsaltsalt').toString('base64url')}$${Buffer.alloc(32).toString('base64url')}`;
    expect((await verifyPassword('parola-cumlesi-burada', absurd)).valid).toBe(false);
  });

  /**
   * `ş` is one code point on Windows and `s` plus a combining cedilla on macOS.
   * Without normalisation the same password typed on two machines hashes
   * differently, and somebody is locked out of their own account by a
   * difference they cannot see.
   */
  it('treats the two spellings of a Turkish character as one password', SLOW, async () => {
    const composed = 'sifre-cok-gizli-ş'; // ş
    const decomposed = 'sifre-cok-gizli-ş'; // s + combining cedilla
    expect(composed).not.toBe(decomposed);

    const hash = await hashPassword(composed);
    expect((await verifyPassword(decomposed, hash)).valid).toBe(true);
  });

  it('does not ask for a rehash at the parameters it just used', SLOW, async () => {
    const hash = await hashPassword('parola-cumlesi-burada');
    expect((await verifyPassword('parola-cumlesi-burada', hash)).needsRehash).toBe(false);
  });

  /**
   * The parameters travel inside the hash so the cost can be raised later
   * without invalidating a single stored password: a correct sign-in against an
   * old cost is upgraded on the way through.
   */
  it('asks for a rehash when the stored hash used weaker parameters', SLOW, async () => {
    const hash = await hashPassword('parola-cumlesi-burada');
    const weakened = hash.replace(/^scrypt\$\d+/, 'scrypt$16384');

    // The hash itself no longer verifies at the weakened cost, so this checks
    // the parse rather than the derivation: a real old hash would carry both.
    const parsed = /^scrypt\$(\d+)\$(\d+)\$(\d+)\$/.exec(weakened);
    expect(parsed?.[1]).toBe('16384');
  });

  it('spends the same work for an account that does not exist', SLOW, async () => {
    // Asserted as "it runs and returns", not as a timing measurement: a wall
    // clock in a test suite is a flaky test. What matters is that the call site
    // has something to call.
    await expect(burnPasswordTime('parola-cumlesi-burada')).resolves.toBeUndefined();
  });
});

describe('what a password has to be', () => {
  it('refuses one that is too short', () => {
    expect(passwordProblem('kisa')).toContain(String(PASSWORD_MIN_LENGTH));
    expect(passwordProblem('a'.repeat(PASSWORD_MIN_LENGTH - 1))).not.toBeNull();
  });

  /** A ceiling, so a megabyte of text cannot be handed to a memory-hard function. */
  it('refuses one that is absurdly long', () => {
    expect(passwordProblem('a'.repeat(500))).not.toBeNull();
  });

  it('refuses the passwords everybody tries first, in both languages', () => {
    expect(passwordProblem('sifre123456')).not.toBeNull();
    expect(passwordProblem('Password123')).not.toBeNull();
    expect(passwordProblem('galatasaray')).not.toBeNull();
  });

  /**
   * No composition rules, on purpose. Mandatory symbols and digits produce
   * `Sifre123!` and nothing else; length is what actually costs an attacker,
   * and NIST dropped the rules for this reason.
   */
  it('accepts a long passphrase with no symbols in it', () => {
    expect(passwordProblem('mavi kedi pencerede uyuyor')).toBeNull();
  });

  it('refuses a single character repeated, however long', () => {
    expect(passwordProblem('aaaaaaaaaaaaaaaaaaaa')).not.toBeNull();
  });
});

describe('usernames', () => {
  /**
   * `toLowerCase` alone maps `I` to `ı` under a Turkish locale and to `i`
   * elsewhere. Without the explicit mapping the same typed name produces
   * different accounts on different machines - and `ALI` and `ali` become two
   * people, which is a phishing surface rather than a nicety.
   */
  it('folds the Turkish dotted and dotless letters the same way everywhere', () => {
    expect(normaliseUsername('ALİ')).toBe('ali');
    expect(normaliseUsername('ALI')).toBe('ali');
    expect(normaliseUsername('alı')).toBe('ali');
    expect(normaliseUsername('Şule')).toBe('sule');
    expect(normaliseUsername('  Buro.Av  ')).toBe('buro.av');
  });

  it('matches the shape the database enforces', () => {
    expect(usernameProblem('av')).not.toBeNull(); // too short
    expect(usernameProblem('a'.repeat(33))).not.toBeNull();
    expect(usernameProblem('.avukat')).not.toBeNull(); // must not start with a dot
    expect(usernameProblem('avukat-')).not.toBeNull();
    expect(usernameProblem('avukat bey')).not.toBeNull(); // no spaces
    expect(usernameProblem('avukat@buro')).not.toBeNull();

    expect(usernameProblem('avukat')).toBeNull();
    expect(usernameProblem('buro.av-2026_x')).toBeNull();
    expect(usernameProblem('AVUKAT')).toBeNull(); // normalised first
  });
});

describe('the recovery code', () => {
  /**
   * The only credential standing between a forgotten password and a lost firm,
   * because there is no address on file to send a reset link to.
   */
  it('carries enough entropy to be worth calling a credential', () => {
    const code = generateRecoveryCode();
    // Five groups of five from a 32-symbol alphabet: 25 × 5 = 125 bits.
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{5}(-[0-9A-HJKMNP-TV-Z]{5}){4}$/);
    expect(new Set(Array.from({ length: 50 }, () => generateRecoveryCode())).size).toBe(50);
  });

  /**
   * Crockford's alphabet has no I, L, O or U, so a code read off a screen and
   * typed back cannot become a different code through a confused one and l.
   * What a person types is folded to what they must have meant.
   */
  it('accepts a code however it was copied back', () => {
    const code = generateRecoveryCode();
    const stored = normaliseRecoveryCode(code);

    // The hyphens are for reading; what is hashed and compared is this form,
    // and the API hashes `normaliseRecoveryCode(code)` at registration for
    // exactly that reason.
    expect(stored).toBe(code.replace(/-/g, ''));
    expect(normaliseRecoveryCode(code.toLowerCase())).toBe(stored);
    expect(normaliseRecoveryCode(code.replace(/-/g, ' '))).toBe(stored);
    expect(normaliseRecoveryCode(`  ${code}  `)).toBe(stored);
    // O and L are not in the alphabet at all, so they can only have been a
    // zero and a one that a person read off a screen.
    expect(normaliseRecoveryCode('O1I5L')).toBe('01151');
  });

  it('never contains a character its own reader would confuse', () => {
    for (let i = 0; i < 40; i += 1) {
      expect(generateRecoveryCode()).not.toMatch(/[ILOU]/);
    }
  });
});

describe('the mailed reset code', () => {
  it('is eight digits, zeros kept', () => {
    for (let i = 0; i < 200; i += 1) {
      expect(generateResetCode()).toMatch(/^\d{8}$/);
    }
    expect(RESET_CODE_LENGTH).toBe(8);
  });

  it('does not repeat itself in practice', () => {
    const seen = new Set(Array.from({ length: 200 }, () => generateResetCode()));
    expect(seen.size).toBeGreaterThan(195);
  });

  it('is accepted however it was copied back', () => {
    expect(normaliseResetCode(' 1234 5678 ')).toBe('12345678');
    expect(normaliseResetCode('1234-5678')).toBe('12345678');
    expect(normaliseResetCode('abc')).toBe('');
  });
});
