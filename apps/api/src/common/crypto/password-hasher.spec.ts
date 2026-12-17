import { hash as rawHash } from '@node-rs/argon2';
import { describe, expect, it } from 'vitest';
import { PASSWORD_HASH_POLICY, PasswordHasher } from './password-hasher';

describe('PasswordHasher', () => {
  const hasher = new PasswordHasher();

  it('produces an argon2id hash with the pinned OWASP parameters', async () => {
    const hashed = await hasher.hash('correct horse battery staple');
    expect(hashed).toContain(
      `$argon2id$v=19$m=${PASSWORD_HASH_POLICY.memoryCost},t=${PASSWORD_HASH_POLICY.timeCost},p=${PASSWORD_HASH_POLICY.parallelism}$`,
    );
    expect(hashed).not.toContain('correct horse');
  });

  it('salts every hash', async () => {
    const [a, b] = await Promise.all([hasher.hash('same-password'), hasher.hash('same-password')]);
    expect(a).not.toBe(b);
  });

  it('verifies the right password and rejects the wrong one', async () => {
    const hashed = await hasher.hash('right-password-123');
    await expect(hasher.verify(hashed, 'right-password-123')).resolves.toBe(true);
    await expect(hasher.verify(hashed, 'wrong-password-123')).resolves.toBe(false);
  });

  it('treats a malformed stored hash as a failed verification instead of throwing', async () => {
    await expect(hasher.verify('not-a-hash', 'whatever')).resolves.toBe(false);
  });

  it('flags hashes that are weaker than the current policy for rehashing', async () => {
    const current = await hasher.hash('password-for-rehash');
    const weak = await rawHash('password-for-rehash', { memoryCost: 4096, timeCost: 1 });
    expect(hasher.needsRehash(current)).toBe(false);
    expect(hasher.needsRehash(weak)).toBe(true);
    expect(hasher.needsRehash('not-a-hash')).toBe(true);
  });

  it('burns comparable work for unknown accounts without throwing', async () => {
    await expect(hasher.burn('anything')).resolves.toBeUndefined();
  });
});
