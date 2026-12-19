import { describe, expect, it } from 'vitest';
import { parseEnv } from './env';

const valid = {
  DATABASE_URL: 'postgresql://fpp:fpp@localhost:5433/fpp',
  WEB_APP_URL: 'http://localhost:3000',
  JWT_ACCESS_SECRET: 'x'.repeat(40),
  MFA_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
};

describe('parseEnv', () => {
  it('applies secure defaults', () => {
    const env = parseEnv(valid);
    expect(env.ACCESS_TOKEN_TTL_SECONDS).toBe(900);
    expect(env.COOKIE_SECURE).toBe(true);
    expect(env.CORS_ORIGINS).toEqual([]);
  });

  it('splits comma-separated CORS origins', () => {
    const env = parseEnv({ ...valid, CORS_ORIGINS: 'http://a.test, http://b.test' });
    expect(env.CORS_ORIGINS).toEqual(['http://a.test', 'http://b.test']);
  });

  it('rejects short JWT secrets and malformed MFA keys with readable messages', () => {
    expect(() => parseEnv({ ...valid, JWT_ACCESS_SECRET: 'short' })).toThrow(/JWT_ACCESS_SECRET/);
    expect(() => parseEnv({ ...valid, MFA_ENCRYPTION_KEY: 'abc' })).toThrow(/MFA_ENCRYPTION_KEY/);
  });

  it('refuses insecure cookies in production', () => {
    expect(() => parseEnv({ ...valid, NODE_ENV: 'production', COOKIE_SECURE: 'false' })).toThrow(
      /COOKIE_SECURE/,
    );
  });

  describe('rate limiting', () => {
    it('defaults to a strict budget for credential endpoints', () => {
      const env = parseEnv(valid);
      expect(env.AUTH_RATE_LIMIT_PER_MINUTE).toBe(10);
      expect(env.RATE_LIMIT_PER_MINUTE).toBe(300);
    });

    it('rejects a zero or negative limit', () => {
      expect(() => parseEnv({ ...valid, AUTH_RATE_LIMIT_PER_MINUTE: '0' })).toThrow(
        /AUTH_RATE_LIMIT_PER_MINUTE/,
      );
    });
  });

  describe('invitations', () => {
    it('defaults to seven days and twenty invitations per organization per hour', () => {
      const env = parseEnv(valid);
      expect(env.INVITATION_TTL_DAYS).toBe(7);
      expect(env.INVITATION_RATE_LIMIT_PER_HOUR).toBe(20);
    });

    it('bounds both settings', () => {
      expect(() => parseEnv({ ...valid, INVITATION_TTL_DAYS: '0' })).toThrow(/INVITATION_TTL_DAYS/);
      expect(() => parseEnv({ ...valid, INVITATION_TTL_DAYS: '31' })).toThrow(
        /INVITATION_TTL_DAYS/,
      );
      expect(() => parseEnv({ ...valid, INVITATION_RATE_LIMIT_PER_HOUR: '0' })).toThrow(
        /INVITATION_RATE_LIMIT_PER_HOUR/,
      );
    });
  });

  describe('mail configuration', () => {
    it('defaults to logging emails outside production', () => {
      expect(parseEnv(valid).MAIL_TRANSPORT).toBe('log');
    });

    it('requires an smtp url when delivering over smtp', () => {
      expect(() => parseEnv({ ...valid, MAIL_TRANSPORT: 'smtp' })).toThrow(/SMTP_URL/);
      const env = parseEnv({
        ...valid,
        MAIL_TRANSPORT: 'smtp',
        SMTP_URL: 'smtp://localhost:1025',
      });
      expect(env.SMTP_URL).toBe('smtp://localhost:1025');
    });

    it('refuses to run production with a transport that drops messages', () => {
      const production = { ...valid, NODE_ENV: 'production', JWT_ACCESS_SECRET: 'p'.repeat(40) };
      expect(() => parseEnv({ ...production, MAIL_TRANSPORT: 'log' })).toThrow(/MAIL_TRANSPORT/);
      expect(() => parseEnv({ ...production, MAIL_TRANSPORT: 'memory' })).toThrow(/MAIL_TRANSPORT/);
    });
  });
});
