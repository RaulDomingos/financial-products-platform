import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { hashToken } from '../src/common/crypto/tokens';
import { AuditService } from '../src/modules/audit/audit.service';
import { PASSWORD, refreshSetCookie, refreshTokenFrom, uniqueEmail } from './support/auth-helpers';
import { createTestApp, type TestApp } from './support/test-app';

describe('POST /v1/auth/register', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });

  const body = (overrides: Record<string, unknown> = {}) => ({
    email: uniqueEmail('owner'),
    password: PASSWORD,
    displayName: 'Ana Owner',
    organizationName: 'Atlas Test Bank',
    ...overrides,
  });

  it('creates the user, organization, admin membership and session in one go', async () => {
    const payload = body({
      email: `Mixed.Case.${randomUUID().slice(0, 8)}@Tests.Example`,
    });
    const response = await t.http.post('/v1/auth/register').send(payload).expect(201);

    expect(response.body).toEqual({
      status: 'AUTHENTICATED',
      accessToken: expect.any(String),
      tokenType: 'Bearer',
      expiresIn: 900,
    });
    expect(response.headers['cache-control']).toBe('no-store');

    const user = await t.prisma.user.findUniqueOrThrow({
      where: { email: payload.email.toLowerCase() },
      include: { memberships: { include: { organization: true } }, sessions: true },
    });
    expect(user.passwordHash).toMatch(/^\$argon2id\$/);
    expect(user.passwordHash).not.toContain(PASSWORD);
    expect(user.memberships).toHaveLength(1);
    expect(user.memberships[0]).toMatchObject({ role: 'ORG_ADMIN' });
    expect(user.memberships[0]?.organization).toMatchObject({
      name: 'Atlas Test Bank',
      status: 'ACTIVE',
      settings: { baseCurrency: 'USD', timezone: 'UTC' },
    });
    expect(user.sessions).toHaveLength(1);
    expect(user.sessions[0]?.activeOrganizationId).toBe(user.memberships[0]?.organizationId);
  });

  it('stores only a hash of the refresh token and keeps it out of the body', async () => {
    const response = await t.http.post('/v1/auth/register').send(body()).expect(201);
    const refreshToken = refreshTokenFrom(response);

    expect(JSON.stringify(response.body)).not.toContain(refreshToken);
    const stored = await t.prisma.refreshToken.findUniqueOrThrow({
      where: { tokenHash: hashToken(refreshToken) },
    });
    expect(stored.tokenHash).not.toBe(refreshToken);
    expect(stored.usedAt).toBeNull();
  });

  it('sets the refresh cookie as HttpOnly, SameSite=Strict and scoped to the auth routes', async () => {
    const response = await t.http.post('/v1/auth/register').send(body()).expect(201);
    const cookie = refreshSetCookie(response) ?? '';

    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');
    expect(cookie).toContain('Path=/v1/auth');
    expect(cookie).toContain('Expires=');
  });

  it('marks the cookie Secure when configured', async () => {
    const secure = await createTestApp({ env: { COOKIE_SECURE: 'true' } });
    try {
      const response = await secure.http.post('/v1/auth/register').send(body()).expect(201);
      expect(refreshSetCookie(response)).toContain('Secure');
    } finally {
      await secure.close();
    }
  });

  it('audits the registration and the organization creation with the request context', async () => {
    const payload = body();
    await t.http
      .post('/v1/auth/register')
      .set('User-Agent', 'register-suite/1.0')
      .set('X-Request-Id', 'register-audit-0001')
      .send(payload)
      .expect(201);

    const user = await t.prisma.user.findUniqueOrThrow({ where: { email: payload.email } });
    const entries = await t.prisma.auditLog.findMany({ where: { actorUserId: user.id } });
    expect(entries.map((entry) => entry.action).sort()).toEqual([
      'identity.user.registered',
      'organizations.organization.created',
    ]);
    expect(entries[0]).toMatchObject({
      userAgent: 'register-suite/1.0',
      requestId: 'register-audit-0001',
    });
  });

  it('rejects a duplicate email regardless of case, without creating another organization', async () => {
    const payload = body();
    await t.http.post('/v1/auth/register').send(payload).expect(201);
    const organizationsBefore = await t.prisma.organization.count();

    const duplicate = await t.http
      .post('/v1/auth/register')
      .send({ ...payload, email: payload.email.toUpperCase() })
      .expect(409);

    expect(duplicate.body).toMatchObject({
      type: 'https://errors.fpp.dev/email-already-registered',
      status: 409,
    });
    expect(await t.prisma.organization.count()).toBe(organizationsBefore);
  });

  it('rejects invalid input with field-level problem details', async () => {
    const response = await t.http
      .post('/v1/auth/register')
      .send(body({ password: 'short', email: 'not-an-email', displayName: '' }))
      .expect(400);

    expect(response.headers['content-type']).toContain('application/problem+json');
    const paths = (response.body.errors as { path: string }[]).map((error) => error.path);
    expect(paths).toEqual(expect.arrayContaining(['password', 'email', 'displayName']));
  });

  it('leaves nothing behind when a step of the transaction fails', async () => {
    const audit = t.app.get(AuditService);
    const failure = vi.spyOn(audit, 'record').mockRejectedValueOnce(new Error('audit store down'));
    const payload = body();
    const counts = async () => ({
      users: await t.prisma.user.count({ where: { email: payload.email } }),
      organizations: await t.prisma.organization.count({ where: { name: 'Atomic Failure Org' } }),
      sessions: await t.prisma.session.count(),
      refreshTokens: await t.prisma.refreshToken.count(),
    });
    const before = await counts();

    await t.http
      .post('/v1/auth/register')
      .send({ ...payload, organizationName: 'Atomic Failure Org' })
      .expect(500);
    failure.mockRestore();

    expect(await counts()).toEqual(before);
    // The same email can register once the dependency recovers.
    await t.http.post('/v1/auth/register').send(payload).expect(201);
  });
});
