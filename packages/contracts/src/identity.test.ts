import { describe, expect, it } from 'vitest';
import { adminResetMfaRequestSchema } from './identity';

describe('adminResetMfaRequestSchema', () => {
  it('requires a real reason, not a placeholder', () => {
    expect(adminResetMfaRequestSchema.safeParse({}).success).toBe(false);
    expect(adminResetMfaRequestSchema.safeParse({ reason: 'x' }).success).toBe(false);
    expect(adminResetMfaRequestSchema.safeParse({ reason: 'too short' }).success).toBe(false);
    expect(adminResetMfaRequestSchema.safeParse({ reason: '          ' }).success).toBe(false);
  });

  it('counts the reason after trimming, so padding cannot satisfy the minimum', () => {
    expect(adminResetMfaRequestSchema.safeParse({ reason: `   ${'a'.repeat(9)}   ` }).success).toBe(
      false,
    );
    const parsed = adminResetMfaRequestSchema.parse({ reason: `  ${'a'.repeat(10)}  ` });
    expect(parsed.reason).toBe('a'.repeat(10));
  });

  it('keeps the audit row small', () => {
    expect(adminResetMfaRequestSchema.safeParse({ reason: 'a'.repeat(500) }).success).toBe(true);
    expect(adminResetMfaRequestSchema.safeParse({ reason: 'a'.repeat(501) }).success).toBe(false);
  });
});
