import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Opaque tokens (refresh, password reset, invitation) are 256-bit random values.
 * Only their SHA-256 digest is stored, so a database leak does not yield tokens
 * an attacker can present. A fast hash is appropriate here: the input already
 * has full entropy, so there is nothing to brute-force (unlike passwords).
 */
export interface OpaqueToken {
  /** Sent to the user; never stored. */
  token: string;
  /** Hex SHA-256 of the token; the only form persisted. */
  hash: string;
}

export function generateOpaqueToken(): OpaqueToken {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashToken(token) };
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** Constant-time comparison for values that must not leak through timing. */
export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}
