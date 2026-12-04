import { createRemoteJWKSet, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from 'jose';
import { AuthError, type AuthProvider, type VerifiedToken } from './provider.js';

/**
 * Supabase-issued access tokens, verified with `jose`.
 *
 * Hand-rolling this was the alternative and was rejected. JWT verification has a
 * short list of well-known ways to be subtly wrong - algorithm confusion, a
 * missing expiry check, a non-constant-time comparison - and every one of them
 * turns the tenant isolation model into decoration. A vetted library that
 * refuses `alg: none` by construction is worth more here than one fewer
 * dependency.
 *
 * Two verification modes, and the asymmetric one is the default because it is
 * strictly safer:
 *
 *   JWKS (ES256)  - the project publishes a public key; we hold nothing secret,
 *                   so there is no verification key that can leak, and Supabase
 *                   can rotate without a redeploy on our side.
 *   Shared secret - the legacy HS256 arrangement, where the same value both
 *                   signs and verifies. Anyone holding it can mint a token for
 *                   any user of any firm.
 *
 * Measured on this project (2026-09-09): the JWKS endpoint serves an ES256 key,
 * so the shared secret is not needed and deliberately not configured.
 *
 * Behind `AuthProvider`, so moving off Supabase is this file rather than an
 * audit of every call site (CLAUDE.md, portability).
 */

export interface SupabaseJwksOptions {
  /**
   * The project's public key set, e.g.
   * `https://<ref>.supabase.co/auth/v1/.well-known/jwks.json`.
   */
  jwksUrl: string;
  audience?: string;
  /**
   * The expected `iss`. Derived from `jwksUrl` when omitted: Supabase issues as
   * `https://<ref>.supabase.co/auth/v1`, the same base the key set is served from.
   */
  issuer?: string;
  now?: () => Date;
}

export interface SupabaseSecretOptions {
  /**
   * The legacy HS256 signing secret.
   *
   * Supported for projects that have not moved to asymmetric keys, and for
   * tests, which need to mint tokens. Prefer `jwksUrl`: a value that both signs
   * and verifies is one leak away from anybody minting a token for any user.
   */
  jwtSecret: string;
  audience?: string;
  now?: () => Date;
}

export type SupabaseAuthOptions = SupabaseJwksOptions | SupabaseSecretOptions;

/** The JWKS URL for a Supabase project reference. */
export function supabaseJwksUrl(projectRef: string): string {
  return `https://${projectRef}.supabase.co/auth/v1/.well-known/jwks.json`;
}

export function createSupabaseAuthProvider(options: SupabaseAuthOptions): AuthProvider {
  const audience = options.audience ?? 'authenticated';
  const asymmetric = 'jwksUrl' in options;
  // Checked as well as the signature - found missing in the 2026-09-13 security
  // audit. The signature already ties a token to this project's key, so the
  // check is defence in depth: it keeps a token minted for another purpose or
  // project, should a key ever be shared or reused, from being accepted here.
  const issuer = asymmetric
    ? options.issuer ?? options.jwksUrl.replace(/\/\.well-known\/jwks\.json$/, '')
    : undefined;

  /**
   * `createRemoteJWKSet` caches the key set and refetches on an unknown `kid`,
   * with its own rate limit - so a rotation is picked up without a restart and a
   * stream of forged tokens carrying random kids cannot turn verification into a
   * request amplifier.
   */
  const keySource: JWTVerifyGetKey | Uint8Array = asymmetric
    ? createRemoteJWKSet(new URL(options.jwksUrl), {
        cooldownDuration: 30_000,
        cacheMaxAge: 600_000,
        timeoutDuration: 5_000,
      })
    : new TextEncoder().encode(options.jwtSecret);

  return {
    name: asymmetric ? 'supabase-jwks' : 'supabase-hs256',

    async verify(token: string): Promise<VerifiedToken> {
      let payload: JWTPayload;
      try {
        ({ payload } = await jwtVerify(token, keySource as JWTVerifyGetKey, {
          // An explicit allowlist. Without it a token claiming `alg: none`, or
          // one signed with a key we publish, would be accepted - the two
          // classic JWT forgeries. Note the asymmetric list excludes HS256:
          // otherwise an attacker could sign with the *public* key as an HMAC
          // secret, which is the algorithm-confusion attack itself.
          algorithms: asymmetric ? ['ES256', 'RS256'] : ['HS256'],
          audience,
          ...(issuer ? { issuer } : {}),
          ...(options.now ? { currentDate: options.now() } : {}),
          // Supabase issues short-lived access tokens; a generous window is a
          // window, so only a few seconds of clock skew is allowed.
          clockTolerance: 5,
        }));
      } catch (error) {
        // jose distinguishes expiry from a bad signature. We do not pass that
        // on: telling a caller which half of their guess was right is a service
        // to whoever is guessing.
        const expired = error instanceof Error && error.name === 'JWTExpired';
        throw new AuthError(expired ? 'expired' : 'invalid_signature');
      }

      const subject = payload.sub;
      if (typeof subject !== 'string' || subject === '') {
        throw new AuthError('malformed');
      }

      const email = typeof payload.email === 'string' ? payload.email : null;
      if (!email) {
        // Every account in this product is an email login, and the address is
        // how a user row is matched. A token without one is not something to
        // guess at.
        throw new AuthError('no_email');
      }

      return {
        subject,
        email,
        expiresAt: new Date((payload.exp ?? 0) * 1000),
      };
    },
  };
}
