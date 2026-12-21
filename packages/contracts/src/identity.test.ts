import { describe, expect, it } from 'vitest';
import { displayNameSchema } from './common';
import { adminResetMfaRequestSchema, loginRequestSchema, organizationNameSchema } from './identity';

/** The message of the first issue, as a form would show it under the field. */
function firstMessage(result: { success: boolean; error?: { issues: { message: string }[] } }) {
  return result.error?.issues[0]?.message;
}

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

describe('messages shown to people filling in a form', () => {
  it('asks for the password instead of quoting a length rule', () => {
    expect(firstMessage(loginRequestSchema.safeParse({ email: 'a@b.example', password: '' }))).toBe(
      'Enter your password',
    );
  });

  it('states the display name limits in plain words', () => {
    expect(firstMessage(displayNameSchema.safeParse('A'))).toBe('Must be at least 2 characters');
    expect(firstMessage(displayNameSchema.safeParse('A'.repeat(81)))).toBe(
      'Must be at most 80 characters',
    );
  });

  it('states the organization name limits in plain words', () => {
    expect(firstMessage(organizationNameSchema.safeParse(' '))).toBe(
      'Must be at least 2 characters',
    );
    expect(firstMessage(organizationNameSchema.safeParse('A'.repeat(121)))).toBe(
      'Must be at most 120 characters',
    );
  });
});
