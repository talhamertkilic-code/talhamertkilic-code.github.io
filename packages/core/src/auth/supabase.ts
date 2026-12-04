import { jwtVerify, type JWTPayload } from 'jose';
import { AuthError, type AuthProvider, type VerifiedToken } from './provider.js';

/**
 * Supabase-issued JWTs, verified with `jose`.
 *
 * Hand-rolling this was the alternative and was rejected. JWT verification has a
 * short list of well-known ways to be subtly wrong - algorithm confusion, a
 * missing expiry check, a non-constant-time comparison - and every one of them
 * turns the tenant isolation model into decoration. A vetted library that
 * refuses `alg: none` by construction is worth more here than one fewer
 * dependency.
 *
 * Behind `AuthProvider`, so moving off Supabase is this file rather than an
 * audit of every call site (CLAUDE.md, portability).
 */

export interface SupabaseAuthOptions {
  /** The project's JWT secret. HS256 is what Supabase signs access tokens with. */
  jwtSecret: string;
  /** Defaults to Supabase's own audience for a signed-in user. */
  audience?: string;
  /** Injected in tests. */
  now?: () => Date;
}

export function createSupabaseAuthProvider(options: SupabaseAuthOptions): AuthProvider {
  const key = new TextEncoder().encode(options.jwtSecret);
  const audience = options.audience ?? 'authenticated';

  return {
    name: 'supabase',

    async verify(token: string): Promise<VerifiedToken> {
      let payload: JWTPayload;
      try {
        ({ payload } = await jwtVerify(token, key, {
          // An explicit allowlist. Without it a token claiming `alg: none`, or
          // one signed with a public key we publish elsewhere, would be accepted
          // - the two classic JWT forgeries.
          algorithms: ['HS256'],
          audience,
          ...(options.now ? { currentDate: options.now() } : {}),
          // Supabase issues short-lived access tokens; no clock skew is allowed
          // beyond the small default, because a generous window is a window.
          clockTolerance: 5,
        }));
      } catch (error) {
        // jose distinguishes expiry from a bad signature. We do not pass that on:
        // telling a caller which half of their guess was right is a service to
        // whoever is guessing.
        const expired =
          error instanceof Error && error.name === 'JWTExpired';
        throw new AuthError(expired ? 'expired' : 'invalid_signature');
      }

      const subject = payload.sub;
      if (typeof subject !== 'string' || subject === '') {
        throw new AuthError('malformed');
      }

      const email = typeof payload.email === 'string' ? payload.email : null;
      if (!email) {
        // Every account in this product is an email login, and the address is how
        // a user row is matched. A token without one is not something to guess at.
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
