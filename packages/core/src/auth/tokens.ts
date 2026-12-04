import { createHash, randomBytes } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import { AuthError, type AuthProvider, type VerifiedToken } from './provider.js';

/**
 * The tokens are ours now.
 *
 * Supabase issued them until 2026-09-25 and this file replaces that: a short
 * access token we sign and verify, and an opaque refresh token the database
 * holds the hash of. Nothing here talks to a third party, which is the whole
 * point - CLAUDE.md requires the personal data to be movable to Turkey, and
 * identity was the one part of the system that could not move.
 *
 * HS256 rather than the asymmetric pair Supabase served. Asymmetric verification
 * is worth its cost when the signer and the verifier are different parties, so
 * that the verifier holds nothing that could mint a token. Here they are the same
 * process: an attacker who could read the verification key could read the signing
 * key either way, and a public key nobody consumes is ceremony. What matters is
 * that the algorithm is pinned - `alg: none` and algorithm confusion are the two
 * ways JWT verification is usually wrong, and both are refused by construction.
 *
 * The refresh token is deliberately not a JWT. A JWT is valid until it expires
 * and signing out has to mean something before then; an opaque value looked up
 * in `auth_sessions` can be revoked, and its rotation gives reuse detection for
 * free (see `app.rotate_session`).
 */

/** Fifteen minutes: long enough that the panel is not refreshing constantly,
 * short enough that a leaked access token is a short-lived problem. */
export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
/** Thirty days, rotated on every use. A lawyer should not sign in every morning. */
export const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;

const ISSUER = 'mevzudar';
const AUDIENCE = 'mevzudar-panel';

export interface AccessTokenClaims {
  /** `users.id`. The tenant is never in here - it is resolved from the database. */
  userId: string;
  username: string;
}

export interface TokenOptions {
  /** AUTH_JWT_SECRET, at least 32 bytes of entropy. */
  secret: string;
  ttlSeconds?: number;
  now?: () => Date;
}

function key(secret: string): Uint8Array {
  return new TextEncoder().encode(secret);
}

/**
 * Sign an access token.
 *
 * The username rides along so the panel can greet somebody without a second
 * request; the authorisation decisions read `sub` and look everything else up.
 * A tenant id in a claim is a tenant id the client can choose, which is why
 * there has never been one here and must never be.
 */
export async function issueAccessToken(
  claims: AccessTokenClaims,
  options: TokenOptions,
): Promise<{ token: string; expiresAt: Date }> {
  const issuedAt = options.now?.() ?? new Date();
  const ttl = options.ttlSeconds ?? ACCESS_TOKEN_TTL_SECONDS;
  const expiresAt = new Date(issuedAt.getTime() + ttl * 1000);

  const token = await new SignJWT({ username: claims.username })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(claims.userId)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt(Math.floor(issuedAt.getTime() / 1000))
    .setExpirationTime(Math.floor(expiresAt.getTime() / 1000))
    .sign(key(options.secret));

  return { token, expiresAt };
}

/**
 * The verifier the API installs as its `AuthProvider`.
 *
 * Behind the same interface Supabase sat behind, so replacing it was this file
 * and not an audit of every call site - which is the reason the interface exists
 * (CLAUDE.md, portability).
 */
export function createPasswordAuthProvider(options: {
  secret: string;
  now?: () => Date;
}): AuthProvider {
  const secret = key(options.secret);

  return {
    name: 'mevzudar-password',

    async verify(token: string): Promise<VerifiedToken> {
      let payload;
      try {
        ({ payload } = await jwtVerify(token, secret, {
          // An explicit allowlist. Without it a token claiming `alg: none` is
          // accepted, which is the first forgery anybody tries.
          algorithms: ['HS256'],
          issuer: ISSUER,
          audience: AUDIENCE,
          ...(options.now ? { currentDate: options.now() } : {}),
          // A few seconds of clock skew, no more: a generous window is a window.
          clockTolerance: 5,
        }));
      } catch (error) {
        // jose distinguishes expiry from a bad signature and we do not pass that
        // on. Telling a caller which half of their guess was right is a service
        // to whoever is guessing.
        const expired = error instanceof Error && error.name === 'JWTExpired';
        throw new AuthError(expired ? 'expired' : 'invalid_signature');
      }

      const subject = payload.sub;
      if (typeof subject !== 'string' || !UUID.test(subject)) {
        throw new AuthError('malformed');
      }

      const username = typeof payload.username === 'string' ? payload.username : null;
      if (!username) throw new AuthError('malformed');

      // Every token we issue carries it; one without it cannot be placed before
      // or after a password change, so it is not believed.
      if (typeof payload.iat !== 'number') throw new AuthError('malformed');

      return {
        subject,
        username,
        expiresAt: new Date((payload.exp ?? 0) * 1000),
        issuedAt: new Date(payload.iat * 1000),
      };
    },
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A refresh token: 32 random bytes, and nothing derived from the user.
 *
 * base64url so it survives a cookie, a header and a JSON body unchanged.
 */
export function generateRefreshToken(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * What the database stores instead of the token.
 *
 * sha256 and not a password KDF: this is a value we generated with 256 bits of
 * entropy, so there is nothing to guess and nothing to slow down - and running a
 * memory-hard function on every refresh would turn the refresh endpoint into a
 * denial-of-service switch.
 */
export function hashRefreshToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** The shape we issue. Anything else is not worth a database round trip. */
export const REFRESH_TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;
