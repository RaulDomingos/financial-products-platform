import { describe, expect, it } from 'vitest';
import { emailSchema, opaqueTokenSchema, passwordSchema, totpCodeSchema } from './common';
import {
  loginResponseSchema,
  mfaReauthRequestSchema,
  mfaRecoveryLoginRequestSchema,
  recoveryCodeSchema,
  registerRequestSchema,
} from './identity';
import { updateOrganizationRequestSchema } from './organizations';

describe('common schemas', () => {
  it('normalizes emails to trimmed lowercase', () => {
    expect(emailSchema.parse('  Ana.Silva@Example.COM ')).toBe('ana.silva@example.com');
  });

  it('rejects malformed emails', () => {
    expect(emailSchema.safeParse('not-an-email').success).toBe(false);
  });

  it('enforces the password length policy', () => {
    expect(passwordSchema.safeParse('short').success).toBe(false);
    expect(passwordSchema.safeParse('a'.repeat(12)).success).toBe(true);
    expect(passwordSchema.safeParse('a'.repeat(129)).success).toBe(false);
  });

  it('accepts only url-safe opaque tokens', () => {
    expect(opaqueTokenSchema.safeParse('A'.repeat(43)).success).toBe(true);
    expect(opaqueTokenSchema.safeParse(`${'A'.repeat(40)}'; DROP`).success).toBe(false);
  });

  it('accepts only six-digit TOTP codes', () => {
    expect(totpCodeSchema.safeParse('123456').success).toBe(true);
    expect(totpCodeSchema.safeParse('12345a').success).toBe(false);
  });
});

describe('identity contracts', () => {
  it('validates a registration request', () => {
    const result = registerRequestSchema.safeParse({
      email: 'Owner@Fictional-Bank.test',
      password: 'correct horse battery',
      displayName: 'Ana Silva',
      organizationName: 'Fictional Bank',
    });
    expect(result.success).toBe(true);
    expect(result.data?.email).toBe('owner@fictional-bank.test');
  });

  it('discriminates login responses by status', () => {
    const challenge = loginResponseSchema.parse({
      status: 'MFA_REQUIRED',
      mfaToken: 'token',
      expiresIn: 300,
    });
    expect(challenge.status).toBe('MFA_REQUIRED');
  });
});

describe('organization contracts', () => {
  it('rejects an empty update', () => {
    expect(updateOrganizationRequestSchema.safeParse({}).success).toBe(false);
  });
});

describe('MFA contracts', () => {
  it('accepts recovery codes with or without the dash, in either case', () => {
    expect(recoveryCodeSchema.safeParse('ABCDEF-234567').success).toBe(true);
    expect(recoveryCodeSchema.safeParse('abcdef234567').success).toBe(true);
    expect(recoveryCodeSchema.safeParse('  ABCDEF-234567 ').success).toBe(true);
  });

  it('rejects look-alike characters, wrong lengths and junk', () => {
    for (const bad of [
      'ABCDE0-234567',
      'ABCDEI-234567',
      'ABCDEO-234567',
      'ABCDE1-234567',
      'ABCDEF-23456',
      'ABCDEF--234567',
      "ABC'; DROP",
      '',
    ]) {
      expect(recoveryCodeSchema.safeParse(bad).success, bad).toBe(false);
    }
  });

  it('requires both the password and a six-digit code to disable or regenerate', () => {
    expect(mfaReauthRequestSchema.safeParse({ currentPassword: 'x', code: '123456' }).success).toBe(
      true,
    );
    expect(mfaReauthRequestSchema.safeParse({ code: '123456' }).success).toBe(false);
    expect(mfaReauthRequestSchema.safeParse({ currentPassword: 'x' }).success).toBe(false);
    expect(mfaReauthRequestSchema.safeParse({ currentPassword: 'x', code: 'abcdef' }).success).toBe(
      false,
    );
  });

  it('requires a challenge token with a recovery code', () => {
    expect(mfaRecoveryLoginRequestSchema.safeParse({ recoveryCode: 'ABCDEF-234567' }).success).toBe(
      false,
    );
    expect(
      mfaRecoveryLoginRequestSchema.safeParse({ mfaToken: 't', recoveryCode: 'ABCDEF-234567' })
        .success,
    ).toBe(true);
  });
});
