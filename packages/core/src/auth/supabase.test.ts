import { SignJWT, UnsecuredJWT } from 'jose';
import { describe, expect, it } from 'vitest';
import { AuthError, bearerToken } from './provider.js';
import { createSupabaseAuthProvider } from './supabase.js';

const secret = 'a-very-long-supabase-jwt-secret-value-for-tests';
const key = new TextEncoder().encode(secret);
const provider = createSupabaseAuthProvider({ jwtSecret: secret });

async function token(
  over: Record<string, unknown> = {},
  options: { expiresIn?: string; secret?: Uint8Array } = {},
): Promise<string> {
  return new SignJWT({ email: 'avukat@buro.av.tr', ...over })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(typeof over.sub === 'string' ? over.sub : 'auth-subject-1')
    .setAudience('authenticated')
    .setIssuedAt()
    .setExpirationTime(options.expiresIn ?? '1h')
    .sign(options.secret ?? key);
}

describe('a valid token', () => {
  it('yields the subject and the email', async () => {
    const verified = await provider.verify(await token());
    expect(verified.subject).toBe('auth-subject-1');
    expect(verified.email).toBe('avukat@buro.av.tr');
    expect(verified.expiresAt.getTime()).toBeGreaterThan(Date.now());
  });
});

describe('the forgeries a JWT verifier exists to refuse', () => {
  /**
   * The classic one. An unsecured token declares `alg: none` and carries no
   * signature at all; a verifier that reads the header to decide how to check
   * accepts it, and anyone can then mint any identity they like.
   */
  it('refuses an unsigned token', async () => {
    const unsecured = new UnsecuredJWT({ email: 'saldirgan@example.com' })
      .setSubject('anyone')
      .setAudience('authenticated')
      .setExpirationTime('1h')
      .encode();

    await expect(provider.verify(unsecured)).rejects.toBeInstanceOf(AuthError);
  });

  it('refuses a token signed with a different secret', async () => {
    const forged = await token({}, { secret: new TextEncoder().encode('wrong-secret-wrong') });
    await expect(provider.verify(forged)).rejects.toBeInstanceOf(AuthError);
  });

  it('refuses a token whose payload was edited after signing', async () => {
    const [header, payload, signature] = (await token()).split('.');
    const edited = Buffer.from(
      JSON.stringify({ sub: 'someone-else', email: 'x@y.com', aud: 'authenticated', exp: 9e9 }),
      'utf8',
    ).toString('base64url');
    await expect(provider.verify(`${header}.${edited}.${signature}`)).rejects.toBeInstanceOf(AuthError);
    expect(payload).not.toBe(edited);
  });

  it('refuses an expired token', async () => {
    const stale = await new SignJWT({ email: 'a@b.com' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('s')
      .setAudience('authenticated')
      .setExpirationTime(Math.floor(Date.now() / 1000) - 3600)
      .sign(key);

    await expect(provider.verify(stale)).rejects.toMatchObject({ reason: 'expired' });
  });

  it('refuses a token minted for another audience', async () => {
    const other = await new SignJWT({ email: 'a@b.com' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('s')
      .setAudience('some-other-service')
      .setExpirationTime('1h')
      .sign(key);

    await expect(provider.verify(other)).rejects.toBeInstanceOf(AuthError);
  });

  it('refuses a token with no subject', async () => {
    const anonymous = await new SignJWT({ email: 'a@b.com' })
      .setProtectedHeader({ alg: 'HS256' })
      .setAudience('authenticated')
      .setExpirationTime('1h')
      .sign(key);

    await expect(provider.verify(anonymous)).rejects.toMatchObject({ reason: 'malformed' });
  });

  it('refuses a token with no email, since that is how a user row is matched', async () => {
    const noEmail = await new SignJWT({})
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('s')
      .setAudience('authenticated')
      .setExpirationTime('1h')
      .sign(key);

    await expect(provider.verify(noEmail)).rejects.toMatchObject({ reason: 'no_email' });
  });

  it('refuses obvious rubbish without crashing', async () => {
    for (const rubbish of ['', 'not.a.token', 'a.b', '...', 'Bearer x']) {
      await expect(provider.verify(rubbish)).rejects.toBeInstanceOf(AuthError);
    }
  });

  /**
   * Every failure reads the same to the caller. Which half of a guess was right
   * is exactly what a guesser wants to know, so `reason` stays in our logs and
   * the message does not vary.
   */
  it('says the same thing however it failed', async () => {
    const messages = new Set<string>();
    for (const bad of [
      await token({}, { secret: new TextEncoder().encode('wrong-secret-wrong') }),
      'not.a.token',
    ]) {
      await provider.verify(bad).catch((e: unknown) => {
        if (e instanceof Error) messages.add(e.message);
      });
    }
    expect(messages.size).toBe(1);
  });
});

describe('bearerToken', () => {
  it('reads a well-formed header', () => {
    expect(bearerToken('Bearer abc.def.ghi')).toBe('abc.def.ghi');
    expect(bearerToken('bearer abc.def.ghi')).toBe('abc.def.ghi');
  });

  /**
   * Strict on purpose. Accepting sloppier forms - two spaces, a missing scheme,
   * a different scheme - is how a proxy's quirk turns into an accidental bypass.
   */
  it.each([undefined, null, '', 'abc.def.ghi', 'Basic abc', 'Bearer  abc', 'Bearer'])(
    'refuses %p',
    (header) => {
      expect(() => bearerToken(header as string | undefined)).toThrow(AuthError);
    },
  );
});
