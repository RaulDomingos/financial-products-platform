import { describe, expect, it } from 'vitest';
import { redactMetadata } from './audit.service';

describe('redactMetadata', () => {
  it('keeps harmless context', () => {
    expect(redactMetadata({ previousRole: 'VIEWER', newRole: 'ORG_ADMIN' })).toEqual({
      previousRole: 'VIEWER',
      newRole: 'ORG_ADMIN',
    });
  });

  it('redacts credential-like keys regardless of case or nesting position', () => {
    expect(
      redactMetadata({
        password: 'hunter2',
        NewPassword: 'x',
        refreshToken: 'abc',
        mfaSecret: 'JBSW',
        totpCode: '123456',
        tokenHash: 'deadbeef',
        sessionId: 'keep-me',
      }),
    ).toEqual({
      password: '[REDACTED]',
      NewPassword: '[REDACTED]',
      refreshToken: '[REDACTED]',
      mfaSecret: '[REDACTED]',
      totpCode: '[REDACTED]',
      tokenHash: '[REDACTED]',
      sessionId: 'keep-me',
    });
  });
});
