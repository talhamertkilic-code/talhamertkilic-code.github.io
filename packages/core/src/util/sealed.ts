import { createCipheriv, createDecipheriv, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Sealing an OAuth refresh token for storage.
 *
 * A refresh token is the ability to send mail as a law firm, indefinitely, until
 * somebody revokes it. It is the most dangerous single value this system holds,
 * and a database backup that leaks is the realistic way it escapes - so it never
 * touches a column in the clear.
 *
 * AES-256-GCM in the application rather than a cloud KMS. The reason is
 * portability: personal data must be able to move to Turkey (CLAUDE.md), and a
 * KMS binds the whole data layer to one provider. The key lives in
 * TOKEN_ENCRYPTION_KEY and is never written to the database, so possessing the
 * database is not possessing the tokens.
 */

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12; // 96 bits, the size GCM is defined for
const TAG_BYTES = 16;

export interface SealOptions {
  /**
   * Additional authenticated data. Pass the owning org id.
   *
   * This binds the ciphertext to the row it belongs to: a token lifted from one
   * firm's row and pasted into another's fails to open rather than quietly
   * letting the second firm send as the first. GCM authenticates it without
   * storing it, so it costs nothing.
   */
  aad: string;
  /** Which key sealed this. Lets a rotation be a background job, not a migration. */
  keyVersion?: number;
}

/** `v<version>.<base64url(iv || tag || ciphertext)>` */
export function sealToken(plaintext: string, key: Buffer, options: SealOptions): string {
  assertKey(key);
  const version = options.keyVersion ?? 1;

  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  cipher.setAAD(Buffer.from(options.aad, 'utf8'));

  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return `v${version}.${Buffer.concat([iv, tag, ciphertext]).toString('base64url')}`;
}

/**
 * Open a sealed token, or throw.
 *
 * Every failure - wrong key, tampered bytes, a token moved to another firm's row
 * - surfaces as the same error. There is nothing useful to tell apart here, and
 * a message that distinguished them would be an oracle.
 */
export function openToken(sealed: string, key: Buffer, options: SealOptions): string {
  assertKey(key);

  const separator = sealed.indexOf('.');
  if (separator < 0) throw new SealedTokenError('Sealed token is malformed.');

  const payload = Buffer.from(sealed.slice(separator + 1), 'base64url');
  if (payload.length <= IV_BYTES + TAG_BYTES) {
    throw new SealedTokenError('Sealed token is malformed.');
  }

  const iv = payload.subarray(0, IV_BYTES);
  const tag = payload.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
  const ciphertext = payload.subarray(IV_BYTES + TAG_BYTES);

  try {
    const decipher = createDecipheriv(ALGORITHM, key, iv);
    decipher.setAAD(Buffer.from(options.aad, 'utf8'));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch {
    throw new SealedTokenError('Sealed token could not be opened.');
  }
}

/** Which key version sealed this, so a rotation knows what still needs re-sealing. */
export function sealedKeyVersion(sealed: string): number {
  const match = /^v(\d+)\./.exec(sealed);
  return match?.[1] ? Number(match[1]) : 0;
}

export class SealedTokenError extends Error {
  override readonly name = 'SealedTokenError';
}

/** The key from TOKEN_ENCRYPTION_KEY, checked for length before it is used. */
export function decodeEncryptionKey(base64: string): Buffer {
  const key = Buffer.from(base64, 'base64');
  assertKey(key);
  return key;
}

function assertKey(key: Buffer): void {
  if (key.length !== 32) {
    throw new SealedTokenError('TOKEN_ENCRYPTION_KEY must be 32 bytes (base64-encoded).');
  }
}

/** Constant-time comparison, for anything an attacker can submit repeatedly. */
export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}
