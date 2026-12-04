import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  SealedTokenError,
  decodeEncryptionKey,
  openToken,
  safeEqual,
  sealToken,
  sealedKeyVersion,
} from './sealed.js';

const key = randomBytes(32);
const otherKey = randomBytes(32);
const orgA = '11111111-1111-1111-1111-111111111111';
const orgB = '22222222-2222-2222-2222-222222222222';

describe('sealing and opening', () => {
  it('round-trips a refresh token', () => {
    const sealed = sealToken('1//refresh-token-value', key, { aad: orgA });
    expect(openToken(sealed, key, { aad: orgA })).toBe('1//refresh-token-value');
  });

  it('never puts the token in the stored string', () => {
    const sealed = sealToken('1//refresh-token-value', key, { aad: orgA });
    expect(sealed).not.toContain('refresh-token-value');
  });

  it('produces a different ciphertext every time, so equal tokens are not visibly equal', () => {
    const a = sealToken('same', key, { aad: orgA });
    const b = sealToken('same', key, { aad: orgA });
    expect(a).not.toBe(b);
    expect(openToken(a, key, { aad: orgA })).toBe(openToken(b, key, { aad: orgA }));
  });

  it('records the key version, so a rotation knows what is left to re-seal', () => {
    expect(sealedKeyVersion(sealToken('x', key, { aad: orgA, keyVersion: 3 }))).toBe(3);
    expect(sealedKeyVersion(sealToken('x', key, { aad: orgA }))).toBe(1);
  });
});

describe('what it refuses', () => {
  it('will not open with the wrong key', () => {
    const sealed = sealToken('secret', key, { aad: orgA });
    expect(() => openToken(sealed, otherKey, { aad: orgA })).toThrow(SealedTokenError);
  });

  /**
   * The property worth having: a ciphertext lifted from one firm's row and
   * pasted into another's does not open. Without the org id as authenticated
   * data, anyone who could write to the table could send mail as any firm whose
   * ciphertext they had seen.
   */
  it('will not open against a different firm', () => {
    const sealed = sealToken('secret', key, { aad: orgA });
    expect(() => openToken(sealed, key, { aad: orgB })).toThrow(SealedTokenError);
  });

  it('will not open a tampered ciphertext', () => {
    const sealed = sealToken('secret', key, { aad: orgA });
    const flipped = `${sealed.slice(0, -2)}${sealed.slice(-2) === 'AA' ? 'AB' : 'AA'}`;
    expect(() => openToken(flipped, key, { aad: orgA })).toThrow(SealedTokenError);
  });

  it('rejects a malformed string rather than returning something', () => {
    expect(() => openToken('not-sealed', key, { aad: orgA })).toThrow(SealedTokenError);
    expect(() => openToken('v1.short', key, { aad: orgA })).toThrow(SealedTokenError);
  });

  /**
   * Every failure reads the same. Telling a wrong key apart from a wrong org
   * would answer a question an attacker is asking.
   */
  it('gives the same message whatever went wrong', () => {
    const sealed = sealToken('secret', key, { aad: orgA });
    const wrongKey = tryOpen(() => openToken(sealed, otherKey, { aad: orgA }));
    const wrongOrg = tryOpen(() => openToken(sealed, key, { aad: orgB }));
    expect(wrongKey).toBe(wrongOrg);
  });

  it('refuses a key that is not 32 bytes', () => {
    expect(() => sealToken('x', randomBytes(16), { aad: orgA })).toThrow(SealedTokenError);
    expect(() => decodeEncryptionKey(randomBytes(16).toString('base64'))).toThrow(SealedTokenError);
  });

  it('accepts a correctly sized base64 key', () => {
    expect(decodeEncryptionKey(key.toString('base64'))).toHaveLength(32);
  });
});

describe('safeEqual', () => {
  it('compares equal strings as equal', () => {
    expect(safeEqual('token', 'token')).toBe(true);
  });

  it('rejects different strings, including different lengths', () => {
    expect(safeEqual('token', 'tokem')).toBe(false);
    expect(safeEqual('token', 'token-longer')).toBe(false);
  });
});

function tryOpen(fn: () => string): string {
  try {
    fn();
    return 'no error';
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}
