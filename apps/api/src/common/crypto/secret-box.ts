import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const VERSION = 'v1';
const IV_BYTES = 12; // 96-bit nonce, the size GCM is designed for
const KEY_BYTES = 32;

export class SecretBoxError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SecretBoxError';
  }
}

/**
 * Authenticated encryption (AES-256-GCM) for secrets that must be recoverable,
 * such as TOTP seeds. Passwords and tokens are hashed instead; this is only for
 * values the server has to read back.
 *
 * Format: `v1.<iv>.<authTag>.<ciphertext>` (base64url). The version prefix
 * allows key or algorithm rotation later without a data migration guess.
 *
 * `context` is bound as Additional Authenticated Data (we use the owner's user
 * id). A ciphertext copied into another user's row therefore fails
 * authentication instead of silently decrypting.
 */
export class SecretBox {
  private readonly key: Buffer;

  constructor(base64Key: string) {
    this.key = Buffer.from(base64Key, 'base64');
    if (this.key.length !== KEY_BYTES) {
      throw new SecretBoxError(`Encryption key must be exactly ${KEY_BYTES} bytes`);
    }
  }

  encrypt(plaintext: string, context: string): string {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(Buffer.from(context, 'utf8'));
    const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return [
      VERSION,
      iv.toString('base64url'),
      tag.toString('base64url'),
      ciphertext.toString('base64url'),
    ].join('.');
  }

  decrypt(payload: string, context: string): string {
    const [version, iv, tag, ciphertext, ...rest] = payload.split('.');
    if (version !== VERSION || !iv || !tag || ciphertext === undefined || rest.length > 0) {
      throw new SecretBoxError('Unsupported or malformed encrypted payload');
    }
    try {
      const decipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(iv, 'base64url'));
      decipher.setAAD(Buffer.from(context, 'utf8'));
      decipher.setAuthTag(Buffer.from(tag, 'base64url'));
      return Buffer.concat([
        decipher.update(Buffer.from(ciphertext, 'base64url')),
        decipher.final(),
      ]).toString('utf8');
    } catch {
      // Deliberately generic: do not reveal whether the key, context or data was wrong.
      throw new SecretBoxError('Encrypted payload failed authentication');
    }
  }
}
