import { recoveryCodeSchema } from '@fpp/contracts';
import { describe, expect, it } from 'vitest';
import {
  generateRecoveryCode,
  generateRecoveryCodes,
  hashRecoveryCode,
  normalizeRecoveryCode,
} from './recovery-codes';

describe('recovery codes', () => {
  it('matches the contract format: two groups of six from the look-alike-free alphabet', () => {
    for (let i = 0; i < 200; i++) {
      const code = generateRecoveryCode();
      expect(code).toMatch(/^[A-HJ-NP-Z2-9]{6}-[A-HJ-NP-Z2-9]{6}$/);
      expect(recoveryCodeSchema.safeParse(code).success).toBe(true);
    }
  });

  it('issues ten distinct codes with matching hashes', () => {
    const issued = generateRecoveryCodes();
    expect(issued).toHaveLength(10);
    expect(new Set(issued.map((entry) => entry.code)).size).toBe(10);
    expect(new Set(issued.map((entry) => entry.hash)).size).toBe(10);
    for (const entry of issued) {
      expect(entry.hash).toBe(hashRecoveryCode(entry.code));
      expect(entry.hash).toMatch(/^[0-9a-f]{64}$/);
      expect(entry.hash).not.toContain(entry.code.replace('-', ''));
    }
  });

  it('draws every symbol of the alphabet, with no obvious bias', () => {
    const counts = new Map<string, number>();
    for (let i = 0; i < 4000; i++) {
      for (const symbol of generateRecoveryCode().replace('-', '')) {
        counts.set(symbol, (counts.get(symbol) ?? 0) + 1);
      }
    }
    expect(counts.size).toBe(32);
    const expected = (4000 * 12) / 32; // 1500 per symbol
    for (const count of counts.values())
      expect(Math.abs(count - expected)).toBeLessThan(expected * 0.2);
  });

  it('normalizes case, spaces and the dash before hashing', () => {
    expect(normalizeRecoveryCode(' abcdef-234567 ')).toBe('ABCDEF234567');
    const reference = hashRecoveryCode('ABCDEF-234567');
    expect(hashRecoveryCode('abcdef-234567')).toBe(reference);
    expect(hashRecoveryCode('ABCDEF234567')).toBe(reference);
    expect(hashRecoveryCode('ABCDEF-234568')).not.toBe(reference);
  });
});
