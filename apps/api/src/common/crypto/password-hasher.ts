import { Injectable } from '@nestjs/common';
import { hash, parseOptions, verify } from '@node-rs/argon2';

/**
 * Password hashing policy: Argon2id, OWASP Password Storage Cheat Sheet
 * minimum (19 MiB memory, 2 passes, 1 lane). Pinned explicitly so a library
 * default change can never weaken the policy silently; raise these values
 * deliberately and existing hashes upgrade on the next successful login.
 */
export const PASSWORD_HASH_POLICY = {
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
} as const;

const DUMMY_PASSWORD = 'timing-equalization-placeholder';

@Injectable()
export class PasswordHasher {
  private dummyHash: Promise<string> | undefined;

  hash(password: string): Promise<string> {
    return hash(password, PASSWORD_HASH_POLICY);
  }

  /** Returns false (never throws) for a wrong password or a malformed stored hash. */
  async verify(storedHash: string, password: string): Promise<boolean> {
    try {
      return await verify(storedHash, password);
    } catch {
      return false;
    }
  }

  /** True when the stored hash was produced with weaker parameters than the current policy. */
  needsRehash(storedHash: string): boolean {
    try {
      if (!storedHash.startsWith('$argon2id$')) return true;
      const parsed = parseOptions(storedHash);
      return (
        parsed.memoryCost < PASSWORD_HASH_POLICY.memoryCost ||
        parsed.timeCost < PASSWORD_HASH_POLICY.timeCost ||
        parsed.parallelism < PASSWORD_HASH_POLICY.parallelism
      );
    } catch {
      return true;
    }
  }

  /**
   * Spends the same CPU/memory as a real verification. Login calls this when the
   * email does not exist, so response time does not reveal which emails are
   * registered (account enumeration through timing).
   */
  async burn(password: string): Promise<void> {
    this.dummyHash ??= this.hash(DUMMY_PASSWORD);
    await this.verify(await this.dummyHash, password);
  }
}
