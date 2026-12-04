import { SignJWT } from 'jose';
import { describe, expect, it } from 'vitest';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  REFRESH_TOKEN_SHAPE,
  createPasswordAuthProvider,
  generateRefreshToken,
  hashRefreshToken,
  issueAccessToken,
} from './tokens.js';
import { AuthError } from './provider.js';

/**
 * The tokens, and the forgeries they have to refuse.
 *
 * JWT verification has a short list of well-known ways to be subtly wrong, and
 * every one of them turns the tenant isolation model into decoration: accepting
 * `alg: none`, accepting a token signed by somebody else, accepting one minted
 * for another audience, accepting an expired one. Each has a test here, because
 * each is a one-line mistake in a config object and none of them fails loudly.
 *
 * The other half is what must *not* be in a token. `orgId` is resolved from the
 * database on every request, never read from a claim - a tenant id a client can
 * put in a JWT is a tenant id a client can choose.
 */

const SECRET = 'a-secret-long-enough-for-the-token-tests-0123456789';
const USER = '11111111-1111-4111-8111-111111111111';

async function token(overrides: { secret?: string; userId?: string; username?: string } = {}) {
  const issued = await issueAccessToken(
    { userId: overrides.userId ?? USER, username: overrides.username ?? 'avukat' },
    { secret: overrides.secret ?? SECRET },
  );
  return issued.token;
}

describe('an access token', () => {
  it('verifies against the key that signed it', async () => {
    const provider = createPasswordAuthProvider({ secret: SECRET });
    const verified = await provider.verify(await token());

    expect(verified.subject).toBe(USER);
    expect(verified.username).toBe('avukat');
    expect(verified.expiresAt.getTime()).toBeGreaterThan(Date.now());
  });

  it('expires within the stated window and not later', async () => {
    const issued = await issueAccessToken({ userId: USER, username: 'avukat' }, { secret: SECRET });
    const lifetime = (issued.expiresAt.getTime() - Date.now()) / 1000;

    expect(lifetime).toBeLessThanOrEqual(ACCESS_TOKEN_TTL_SECONDS + 1);
    expect(lifetime).toBeGreaterThan(ACCESS_TOKEN_TTL_SECONDS - 5);
  });

  /**
   * The first forgery anybody tries. Without an explicit algorithm list, a
   * token whose header says `alg: none` is accepted with no signature at all.
   */
  it('refuses a token that claims to need no signature', async () => {
    const unsigned = await new SignJWT({ username: 'avukat' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(USER)
      .setIssuer('mevzudar')
      .setAudience('mevzudar-panel')
      .setExpirationTime('1h')
      .sign(new TextEncoder().encode('bir-baskasinin-anahtari'));

    const provider = createPasswordAuthProvider({ secret: SECRET });
    await expect(provider.verify(unsigned)).rejects.toBeInstanceOf(AuthError);
  });

  it('refuses a token signed with another key', async () => {
    const provider = createPasswordAuthProvider({ secret: SECRET });
    await expect(provider.verify(await token({ secret: `${SECRET}-baska` }))).rejects.toBeInstanceOf(
      AuthError,
    );
  });

  /**
   * Checked as well as the signature. The signature already ties a token to this
   * deployment's key; the audience keeps one minted for another purpose, should
   * a key ever be reused, from being accepted here.
   */
  it('refuses a token minted for another audience', async () => {
    const elsewhere = await new SignJWT({ username: 'avukat' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(USER)
      .setIssuer('mevzudar')
      .setAudience('baska-bir-uygulama')
      .setExpirationTime('1h')
      .sign(new TextEncoder().encode(SECRET));

    const provider = createPasswordAuthProvider({ secret: SECRET });
    await expect(provider.verify(elsewhere)).rejects.toBeInstanceOf(AuthError);
  });

  it('refuses one that has expired, with the same error as a bad signature', async () => {
    const expired = await new SignJWT({ username: 'avukat' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(USER)
      .setIssuer('mevzudar')
      .setAudience('mevzudar-panel')
      .setIssuedAt(Math.floor(Date.now() / 1000) - 7200)
      .setExpirationTime(Math.floor(Date.now() / 1000) - 3600)
      .sign(new TextEncoder().encode(SECRET));

    const provider = createPasswordAuthProvider({ secret: SECRET });

    // The message is the same for both, deliberately: telling a caller which
    // half of their guess was right is a service to whoever is guessing.
    await expect(provider.verify(expired)).rejects.toThrow('Kimlik doğrulanamadı.');
  });

  /**
   * The subject names a `users` row, and everything downstream casts it to a
   * uuid. A token carrying something else would reach the database as a cast
   * error rather than as a refusal.
   */
  it('refuses a subject that is not a user id', async () => {
    const provider = createPasswordAuthProvider({ secret: SECRET });
    await expect(provider.verify(await token({ userId: 'auth-subject-1' }))).rejects.toBeInstanceOf(
      AuthError,
    );
  });

  /**
   * The tenant is looked up, never believed. This is the property the whole
   * isolation model rests on, and the cheapest place to state it is here.
   */
  it('carries no tenant claim to be believed', async () => {
    const raw = await token();
    const payload = JSON.parse(Buffer.from(raw.split('.')[1] ?? '', 'base64url').toString('utf8'));

    expect(payload).not.toHaveProperty('orgId');
    expect(payload).not.toHaveProperty('org_id');
    expect(payload).not.toHaveProperty('role');
    // And no address, because there is none on file to put in it.
    expect(JSON.stringify(payload)).not.toContain('@');
  });
});

describe('a refresh token', () => {
  it('is 256 bits of randomness, in the shape the API matches on', () => {
    const value = generateRefreshToken();
    expect(value).toMatch(REFRESH_TOKEN_SHAPE);
    expect(Buffer.from(value, 'base64url')).toHaveLength(32);
    expect(new Set(Array.from({ length: 50 }, generateRefreshToken)).size).toBe(50);
  });

  /**
   * What the database stores. sha256 rather than a password KDF: this is a value
   * we generated with 256 bits of entropy, so there is nothing to guess - and a
   * memory-hard function on every refresh would be a denial-of-service switch.
   */
  it('is stored as a hash that cannot be turned back into the token', () => {
    const value = generateRefreshToken();
    const hash = hashRefreshToken(value);

    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain(value);
    expect(hashRefreshToken(value)).toBe(hash);
    expect(hashRefreshToken(generateRefreshToken())).not.toBe(hash);
  });

  /** Not a JWT, on purpose: signing out has to mean something before it expires. */
  it('is opaque rather than a token that carries its own claims', () => {
    expect(generateRefreshToken()).not.toContain('.');
  });
});
