import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  PASSWORD,
  bearer,
  loginRequest,
  registerAccount,
  uniqueEmail,
} from './support/auth-helpers';
import { createTestApp, type TestApp } from './support/test-app';

describe('rate limiting', () => {
  describe('credential endpoints (strict budget)', () => {
    let t: TestApp;

    beforeAll(async () => {
      t = await createTestApp({
        env: {
          AUTH_RATE_LIMIT_PER_MINUTE: '3',
          RATE_LIMIT_PER_MINUTE: '1000',
          TRUST_PROXY_HOPS: '1',
        },
      });
    });
    afterAll(async () => {
      await t.close();
    });

    const attempt = (ip: string) =>
      t.http
        .post('/v1/auth/login')
        .set('X-Forwarded-For', ip)
        .send({ email: uniqueEmail('ghost'), password: PASSWORD });

    it('rejects the request that exceeds the budget with a retry hint', async () => {
      for (let i = 0; i < 3; i++) await attempt('198.51.100.10').expect(401);

      const limited = await attempt('198.51.100.10').expect(429);
      expect(limited.headers['content-type']).toContain('application/problem+json');
      expect(limited.body).toMatchObject({
        type: 'https://errors.fpp.dev/rate-limited',
        status: 429,
      });
      expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    });

    it('counts per client IP, using the address supplied by the trusted proxy', async () => {
      for (let i = 0; i < 3; i++) await attempt('198.51.100.20').expect(401);
      await attempt('198.51.100.20').expect(429);

      // A different client behind the same proxy has its own budget.
      await attempt('198.51.100.21').expect(401);
    });

    it('applies to every credential route, not just login', async () => {
      const ip = '198.51.100.30';
      for (let i = 0; i < 3; i++) {
        await t.http.post('/v1/auth/refresh').set('X-Forwarded-For', ip).expect(401);
      }
      await t.http.post('/v1/auth/logout').set('X-Forwarded-For', ip).expect(429);
    });

    it('does not throttle non-credential routes or health probes with the strict budget', async () => {
      const ip = '198.51.100.40';
      for (let i = 0; i < 10; i++) {
        await t.http
          .get('/v1/me')
          .set('X-Forwarded-For', ip)
          .set('Authorization', bearer('x'))
          .expect(401);
      }
      for (let i = 0; i < 10; i++) {
        await t.http.get('/health/live').set('X-Forwarded-For', ip).expect(200);
      }
    });
  });

  describe('whole-API budget', () => {
    let t: TestApp;

    beforeAll(async () => {
      t = await createTestApp({ env: { RATE_LIMIT_PER_MINUTE: '5' } });
    });
    afterAll(async () => {
      await t.close();
    });

    it('limits ordinary routes too, but never the health probes', async () => {
      for (let i = 0; i < 5; i++) await t.http.get('/v1/me').expect(401);
      const limited = await t.http.get('/v1/me').expect(429);
      expect(limited.body.type).toBe('https://errors.fpp.dev/rate-limited');

      await t.http.get('/health/live').expect(200);
      await t.http.get('/health/ready').expect(200);
    });
  });

  describe('without a trusted proxy', () => {
    let t: TestApp;

    beforeAll(async () => {
      t = await createTestApp({ env: { AUTH_RATE_LIMIT_PER_MINUTE: '2', TRUST_PROXY_HOPS: '0' } });
    });
    afterAll(async () => {
      await t.close();
    });

    it('ignores a spoofed X-Forwarded-For, so an attacker cannot mint fresh budgets', async () => {
      const spoof = (ip: string) =>
        loginRequest(t, uniqueEmail('ghost'), PASSWORD).set('X-Forwarded-For', ip);

      await spoof('203.0.113.1').expect(401);
      await spoof('203.0.113.2').expect(401);
      await spoof('203.0.113.3').expect(429);
    });

    it('still lets a registered user in after the window is not exceeded', async () => {
      const fresh = await createTestApp({ env: { AUTH_RATE_LIMIT_PER_MINUTE: '5' } });
      try {
        const account = await registerAccount(fresh);
        await loginRequest(fresh, account.email, account.password).expect(200);
      } finally {
        await fresh.close();
      }
    });
  });
});
