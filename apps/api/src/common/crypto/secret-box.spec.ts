import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { SecretBox, SecretBoxError } from './secret-box';

const key = randomBytes(32).toString('base64');
const userA = '0193f0a1-0000-7000-8000-00000000000a';
const userB = '0193f0a1-0000-7000-8000-00000000000b';

describe('SecretBox', () => {
  const box = new SecretBox(key);

  it('round-trips a secret', () => {
    const payload = box.encrypt('JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP', userA);
    expect(box.decrypt(payload, userA)).toBe('JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP');
  });

  it('uses the versioned four-part format and never exposes the plaintext', () => {
    const payload = box.encrypt('super-secret-seed', userA);
    expect(payload.split('.')).toHaveLength(4);
    expect(payload.startsWith('v1.')).toBe(true);
    expect(payload).not.toContain('super-secret-seed');
  });

  it('produces a different ciphertext each time (random nonce)', () => {
    expect(box.encrypt('same', userA)).not.toBe(box.encrypt('same', userA));
  });

  it('refuses to decrypt a payload moved to another user (context binding)', () => {
    const payload = box.encrypt('seed', userA);
    expect(() => box.decrypt(payload, userB)).toThrow(SecretBoxError);
  });

  it('detects tampering with the ciphertext', () => {
    const [version, iv, tag, ciphertext] = box.encrypt('seed', userA).split('.');
    const flipped = Buffer.from(ciphertext ?? '', 'base64url');
    flipped[0] = (flipped[0] ?? 0) ^ 0xff;
    const tampered = [version, iv, tag, flipped.toString('base64url')].join('.');
    expect(() => box.decrypt(tampered, userA)).toThrow(SecretBoxError);
  });

  it('refuses to decrypt with a different key', () => {
    const other = new SecretBox(randomBytes(32).toString('base64'));
    expect(() => other.decrypt(box.encrypt('seed', userA), userA)).toThrow(SecretBoxError);
  });

  it('rejects malformed or unknown-version payloads', () => {
    expect(() => box.decrypt('garbage', userA)).toThrow(/malformed/);
    expect(() => box.decrypt('v9.a.b.c', userA)).toThrow(/malformed/);
    expect(() => box.decrypt('v1.a.b.c.d', userA)).toThrow(/malformed/);
  });

  it('requires a 32-byte key', () => {
    expect(() => new SecretBox(randomBytes(16).toString('base64'))).toThrow(/32 bytes/);
  });
});
