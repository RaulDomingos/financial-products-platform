import { permissionsForRole } from '@fpp/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Clock, FixedClock, MINUTE, SECOND } from '../src/common/time/clock';
import { AccessTokenService } from '../src/modules/identity/access-token.service';
import { bearer, meRequest, registerAccount } from './support/auth-helpers';
import { createTestApp, type TestApp } from './support/test-app';

describe('authentication guard and GET /v1/me', () => {
  let t: TestApp;
  const clock = new FixedClock(new Date());

  beforeAll(async () => {
    t = await createTestApp({
      override: (builder) => builder.overrideProvider(Clock).useValue(clock),
    });
  });
  afterAll(async () => {
    await t.close();
  });

  const expectProblem = (response: { status: number; body: { type: string } }, type: string) => {
    expect(response.status).toBe(401);
    expect(response.body.type).toBe(`https://errors.fpp.dev/${type}`);
  };

  describe('token verification', () => {
    it('requires a bearer token', async () => {
      expectProblem(await t.http.get('/v1/me'), 'unauthorized');
      expectProblem(
        await t.http.get('/v1/me').set('Authorization', 'Basic dXNlcjpwYXNz'),
        'unauthorized',
      );
      expectProblem(await t.http.get('/v1/me').set('Authorization', 'Bearer'), 'unauthorized');
    });

    it('rejects garbage, a tampered signature and an unsigned alg:none token', async () => {
      const account = await registerAccount(t);
      expectProblem(await meRequest(t, 'not-a-jwt'), 'invalid-token');

      const [header, payload, signature] = account.accessToken.split('.');
      const flipped = signature?.startsWith('A')
        ? `B${signature.slice(1)}`
        : `A${(signature ?? '').slice(1)}`;
      expectProblem(await meRequest(t, `${header}.${payload}.${flipped}`), 'invalid-token');

      const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
      const claims = JSON.parse(Buffer.from(payload ?? '', 'base64url').toString()) as object;
      const unsigned = `${encode({ alg: 'none', typ: 'JWT' })}.${encode(claims)}.`;
      expectProblem(await meRequest(t, unsigned), 'invalid-token');
    });

    it('tells an expired token apart so clients know to refresh', async () => {
      const account = await registerAccount(t);
      await meRequest(t, account.accessToken).expect(200);
      clock.advance(15 * MINUTE + SECOND);
      expectProblem(await meRequest(t, account.accessToken), 'token-expired');
    });

    it('rejects a token whose session belongs to someone else', async () => {
      const alice = await registerAccount(t);
      const bob = await registerAccount(t);
      const bobSession = await t.prisma.session.findFirstOrThrow({
        where: { user: { email: bob.email } },
      });
      const aliceUser = await t.prisma.user.findUniqueOrThrow({ where: { email: alice.email } });

      const mismatched = t.app
        .get(AccessTokenService)
        .sign({ userId: aliceUser.id, sessionId: bobSession.id }).token;
      expectProblem(await meRequest(t, mismatched), 'session-inactive');
    });
  });

  describe('state is re-read on every request', () => {
    it('stops honoring a token the moment its session is revoked', async () => {
      const account = await registerAccount(t);
      await meRequest(t, account.accessToken).expect(200);
      await t.prisma.session.updateMany({
        where: { user: { email: account.email } },
        data: { revokedAt: clock.now(), revokedReason: 'test' },
      });
      expectProblem(await meRequest(t, account.accessToken), 'session-inactive');
    });

    it('stops honoring a token when the user is disabled', async () => {
      const account = await registerAccount(t);
      await t.prisma.user.update({ where: { email: account.email }, data: { status: 'DISABLED' } });
      expectProblem(await meRequest(t, account.accessToken), 'session-inactive');
    });

    it('stops honoring a session past its absolute lifetime even with a fresh token', async () => {
      const account = await registerAccount(t);
      await t.prisma.session.updateMany({
        where: { user: { email: account.email } },
        data: { expiresAt: new Date(clock.now().getTime() - SECOND) },
      });
      expectProblem(await meRequest(t, account.accessToken), 'session-inactive');
    });

    it('applies a role change on the very next request with the same token', async () => {
      const account = await registerAccount(t);
      const before = await meRequest(t, account.accessToken).expect(200);
      expect(before.body.activeOrganization.role).toBe('ORG_ADMIN');

      await t.prisma.membership.updateMany({
        where: { user: { email: account.email } },
        data: { role: 'VIEWER' },
      });

      const after = await meRequest(t, account.accessToken).expect(200);
      expect(after.body.activeOrganization.role).toBe('VIEWER');
      expect(after.body.permissions).toEqual(permissionsForRole('VIEWER'));
      expect(after.body.permissions).not.toContain('members:manage');
    });

    it('leaves the caller authenticated but tenant-less when the membership is removed', async () => {
      const account = await registerAccount(t);
      await t.prisma.membership.deleteMany({ where: { user: { email: account.email } } });

      const me = await meRequest(t, account.accessToken).expect(200);
      expect(me.body).toMatchObject({ activeOrganization: null, permissions: [], memberships: [] });
    });

    it('treats a suspended organization as no active tenant', async () => {
      const account = await registerAccount(t);
      await t.prisma.organization.updateMany({
        where: { memberships: { some: { user: { email: account.email } } } },
        data: { status: 'SUSPENDED' },
      });

      const me = await meRequest(t, account.accessToken).expect(200);
      expect(me.body).toMatchObject({ activeOrganization: null, permissions: [], memberships: [] });
    });
  });

  describe('session activity tracking', () => {
    it('persists lastUsedAt at most once a minute', async () => {
      const account = await registerAccount(t);
      const read = async () =>
        (await t.prisma.session.findFirstOrThrow({ where: { user: { email: account.email } } }))
          .lastUsedAt;
      const registeredAt = await read();

      clock.advance(30 * SECOND);
      await meRequest(t, account.accessToken).expect(200);
      expect((await read()).getTime()).toBe(registeredAt.getTime());

      clock.advance(31 * SECOND);
      await meRequest(t, account.accessToken).expect(200);
      expect((await read()).getTime()).toBe(clock.now().getTime());
    });
  });

  describe('GET /v1/me', () => {
    it('describes the user, active organization, permissions and memberships', async () => {
      const account = await registerAccount(t, { organizationName: 'Shell Test Bank' });
      const response = await meRequest(t, account.accessToken).expect(200);

      expect(response.body).toMatchObject({
        user: {
          email: account.email,
          displayName: 'Test User',
          isPlatformAdmin: false,
          mfaEnabled: false,
        },
        activeOrganization: { organizationName: 'Shell Test Bank', role: 'ORG_ADMIN' },
        permissions: permissionsForRole('ORG_ADMIN'),
      });
      expect(response.body.memberships).toHaveLength(1);
      expect(response.body.user).not.toHaveProperty('passwordHash');
      expect(JSON.stringify(response.body)).not.toMatch(/argon2|passwordHash|mfaSecret/i);
    });

    it('never exposes another user or organization', async () => {
      const alice = await registerAccount(t, { organizationName: 'Alice Org' });
      const bob = await registerAccount(t, { organizationName: 'Bob Org' });

      const me = await meRequest(t, alice.accessToken).expect(200);
      expect(me.body.user.email).toBe(alice.email);
      expect(JSON.stringify(me.body)).not.toContain(bob.email);
      expect(JSON.stringify(me.body)).not.toContain('Bob Org');
    });
  });

  describe('public surface', () => {
    it('keeps health probes and API docs open without a token', async () => {
      await t.http.get('/health/live').expect(200);
      await t.http.get('/health/ready').expect(200);
      await t.http.get('/docs/openapi.json').expect(200);
    });

    it('documents bearer authentication in the OpenAPI spec', async () => {
      const spec = (await t.http.get('/docs/openapi.json').expect(200)).body as {
        paths: Record<string, unknown>;
        components: { securitySchemes: Record<string, unknown> };
      };
      expect(Object.keys(spec.paths)).toEqual(
        expect.arrayContaining([
          '/v1/auth/register',
          '/v1/auth/login',
          '/v1/auth/refresh',
          '/v1/auth/logout',
          '/v1/me',
        ]),
      );
      expect(spec.components.securitySchemes).toHaveProperty('bearer');
    });
  });

  it('ignores a forged Authorization header on public routes', async () => {
    await t.http.get('/health/live').set('Authorization', bearer('garbage')).expect(200);
  });
});
