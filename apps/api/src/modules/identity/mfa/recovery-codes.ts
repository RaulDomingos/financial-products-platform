import { randomBytes } from 'node:crypto';
import { RECOVERY_CODE_COUNT } from '@fpp/contracts';
import { hashToken } from '../../../common/crypto/tokens';

/** 32 symbols with no 0, 1, I or O, so a code read off paper cannot be misread. */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const GROUP_LENGTH = 6;

export interface IssuedRecoveryCode {
  /** Shown to the user once; never stored. */
  code: string;
  /** SHA-256 of the normalized code; the only form persisted. */
  hash: string;
}

/**
 * 12 symbols x 5 bits = 60 bits. 256 is a multiple of 32, so masking a random
 * byte to 5 bits is uniform (no modulo bias).
 */
export function generateRecoveryCode(): string {
  const bytes = randomBytes(GROUP_LENGTH * 2);
  const symbols = Array.from(bytes, (byte) => ALPHABET[byte & 31]).join('');
  return `${symbols.slice(0, GROUP_LENGTH)}-${symbols.slice(GROUP_LENGTH)}`;
}

/** Case, whitespace and the dash carry no information, so they are ignored when comparing. */
export function normalizeRecoveryCode(code: string): string {
  return code.trim().replaceAll('-', '').toUpperCase();
}

export function hashRecoveryCode(code: string): string {
  return hashToken(normalizeRecoveryCode(code));
}

export function generateRecoveryCodes(count = RECOVERY_CODE_COUNT): IssuedRecoveryCode[] {
  return Array.from({ length: count }, () => {
    const code = generateRecoveryCode();
    return { code, hash: hashRecoveryCode(code) };
  });
}
