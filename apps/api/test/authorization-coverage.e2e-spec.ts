import { Controller, Get, Module } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bearer, registerAccount } from './support/auth-helpers';
import { listRoutes, type RouteInfo } from './support/routes';
import { createTestApp, type TestApp } from './support/test-app';

@Controller('test-only-unannotated')
class UnannotatedController {
  @Get()
  ping(): { reached: true } {
    return { reached: true };
  }
}

@Module({ controllers: [UnannotatedController] })
class UnannotatedModule {}

describe('authorization coverage (ADR-009)', () => {
  let t: TestApp;
  let routes: RouteInfo[];

  beforeAll(async () => {
    t = await createTestApp();
    routes = listRoutes(t.app);
  });
  afterAll(async () => {
    await t.close();
  });

  /** The routes that exist today. A new route is added here as it is built; losing one fails the test. */
  const KNOWN_ROUTES = [
    'DELETE /v1/auth/sessions/:id',
    'GET /health/live',
    'GET /health/ready',
    'GET /v1/auth/sessions',
    'GET /v1/me',
    'POST /v1/auth/change-password',
    'POST /v1/auth/forgot-password',
    'POST /v1/auth/login',
    'POST /v1/auth/logout',
    'POST /v1/auth/mfa/disable',
    'POST /v1/auth/mfa/enable',
    'POST /v1/auth/mfa/recovery',
    'POST /v1/auth/mfa/recovery-codes',
    'POST /v1/auth/mfa/setup',
    'POST /v1/auth/mfa/verify',
    'POST /v1/auth/refresh',
    'POST /v1/auth/register',
    'POST /v1/auth/reset-password',
    'POST /v1/auth/sessions/revoke-others',
    'POST /v1/auth/switch-organization',
    'GET /v1/organization',
    'PATCH /v1/organization',
    'GET /v1/organization/members',
    'PATCH /v1/organization/members/:userId/role',
    'DELETE /v1/organization/members/:userId',
    'GET /v1/organization/audit-logs',
    'POST /v1/organization/invitations',
    'GET /v1/organization/invitations',
    'DELETE /v1/organization/invitations/:id',
    'GET /v1/invitations/preview',
    'POST /v1/invitations/accept',
    'GET /v1/admin/organizations',
    'PATCH /v1/admin/organizations/:id/status',
    'POST /v1/admin/users/:id/mfa/reset',
  ];

  it('finds the application routes, so the checks below are not vacuous', () => {
    const signatures = routes.map((route) => route.signature);
    expect(signatures).toEqual(expect.arrayContaining(KNOWN_ROUTES));
    expect(new Set(signatures).size).toBe(signatures.length);
  });

  it('gives every route a policy or marks it public', () => {
    const unprotected = routes
      .filter((route) => !route.isPublic && !route.policy)
      .map((route) => `${route.signature} (${route.controller}.${route.handler})`);
    expect(unprotected).toEqual([]);
  });

  it('keeps public routes limited to authentication, MFA login and health probes', () => {
    const publicRoutes = routes.filter((route) => route.isPublic).map((route) => route.signature);
    for (const signature of publicRoutes) {
      expect(signature, signature).toMatch(
        /^(POST \/v1\/auth\/(register|login|refresh|logout|forgot-password|reset-password)|POST \/v1\/auth\/mfa\/(verify|recovery)|GET \/v1\/invitations\/preview|POST \/v1\/invitations\/accept|GET \/health\/(live|ready))$/,
      );
    }
    expect(publicRoutes.length).toBeGreaterThanOrEqual(10);
  });

  it('reserves everything under /v1/admin for platform administrators (ADR-010)', () => {
    const adminRoutes = routes.filter((route) => route.signature.includes(' /v1/admin/'));
    expect(adminRoutes.length).toBeGreaterThanOrEqual(3);
    for (const route of adminRoutes) {
      expect(route.isPublic, route.signature).toBe(false);
      expect(route.policy, route.signature).toEqual({ kind: 'platform_admin' });
    }
  });

  it('never gives a platform-admin policy to a route outside /v1/admin', () => {
    const stray = routes
      .filter((route) => route.policy?.kind === 'platform_admin')
      .filter((route) => !route.signature.includes(' /v1/admin/'));
    expect(stray.map((route) => route.signature)).toEqual([]);
  });

  it('never marks a route both public and policy-protected', () => {
    const contradictory = routes.filter((route) => route.isPublic && route.policy);
    expect(contradictory.map((route) => route.signature)).toEqual([]);
  });

  it('refuses a route that declares no policy, even to a signed-in caller', async () => {
    const probe = await createTestApp({ imports: [UnannotatedModule] });
    try {
      const account = await registerAccount(probe);
      const response = await probe.http
        .get('/v1/test-only-unannotated')
        .set('Authorization', bearer(account.accessToken))
        .expect(403);
      expect(response.body.type).toBe('https://errors.fpp.dev/forbidden');
      expect(response.body).not.toHaveProperty('reached');
      expect(
        listRoutes(probe.app)
          .filter((route) => !route.isPublic && !route.policy)
          .map((route) => route.signature),
      ).toEqual(['GET /v1/test-only-unannotated']);
    } finally {
      await probe.close();
    }
  });
});
