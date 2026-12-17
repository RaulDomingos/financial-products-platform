import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { permissionsForRole } from '@fpp/contracts';
import { Clock, DAY, FixedClock, SECOND } from '../src/common/time/clock';
import {
  bearer,
  loginRequest,
  meRequest,
  refreshRequest,
  refreshSetCookie,
  refreshTokenFrom,
  registerAccount,
  type Account,
} from './support/auth-helpers';
import { createTestApp, type TestApp } from './support/test-app';

describe('session management and organization switching', () => {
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

  interface SessionView {
    id: string;
    userAgent: string | null;
    lastUsedAt: string;
    current: boolean;
  }

  const NOT_FOUND = 'https://errors.fpp.dev/not-found';
  const authed = (account: { accessToken: string }) => ({
    Authorization: bearer(account.accessToken),
  });

  /** Signs the same user in on another "device"; returns its own tokens. */
  async function signInAgain(account: Account, userAgent: string) {
    const response = await loginRequest(t, account.email, account.password)
      .set('User-Agent', userAgent)
      .expect(200);
    return {
      accessToken: response.body.accessToken as string,
      refreshToken: refreshTokenFrom(response),
    };
  }

  const listSessions = (account: { accessToken: string }) =>
    t.http.get('/v1/auth/sessions').set(authed(account));

  const sessionIdOf = async (email: string, userAgent?: string) =>
    (
      await t.prisma.session.findFirstOrThrow({
        where: { user: { email }, ...(userAgent && { userAgent }) },
      })
    ).id;

  describe('GET /v1/auth/sessions', () => {
    it('lists the active devices and marks the one making the request', async () => {
      const account = await registerAccount(t);
      clock.advance(SECOND);
      const phone = await signInAgain(account, 'Phone/1.0');
      clock.advance(SECOND);
      const laptop = await signInAgain(account, 'Laptop/2.0');

      const asLaptop = await listSessions(laptop).expect(200);
      expect(asLaptop.headers['cache-control']).toBe('no-store');
      const laptopView = asLaptop.body as SessionView[];
      expect(laptopView).toHaveLength(3);
      expect(laptopView.filter((session) => session.current)).toHaveLength(1);
      expect(laptopView.find((session) => session.current)?.userAgent).toBe('Laptop/2.0');

      const phoneView = (await listSessions(phone).expect(200)).body as SessionView[];
      expect(phoneView.find((session) => session.current)?.userAgent).toBe('Phone/1.0');
    });

    it('orders by most recent activity and exposes no credential material', async () => {
      const account = await registerAccount(t);
      clock.advance(SECOND);
      await signInAgain(account, 'Second/1.0');

      const body = (await listSessions(account).expect(200)).body as { lastUsedAt: string }[];
      const times = body.map((s) => Date.parse(s.lastUsedAt));
      expect(times).toEqual([...times].sort((a, b) => b - a));
      expect(JSON.stringify(body)).not.toMatch(/token|hash|secret/i);
    });

    it('omits revoked and expired sessions', async () => {
      const account = await registerAccount(t);
      await signInAgain(account, 'Revoked/1.0');
      await signInAgain(account, 'Expired/1.0');
      await t.prisma.session.updateMany({
        where: { user: { email: account.email }, userAgent: 'Revoked/1.0' },
        data: { revokedAt: clock.now() },
      });
      await t.prisma.session.updateMany({
        where: { user: { email: account.email }, userAgent: 'Expired/1.0' },
        data: { expiresAt: new Date(clock.now().getTime() - DAY) },
      });

      const body = (await listSessions(account).expect(200)).body as { userAgent: string | null }[];
      expect(body.map((s) => s.userAgent)).not.toContain('Revoked/1.0');
      expect(body.map((s) => s.userAgent)).not.toContain('Expired/1.0');
      expect(body).toHaveLength(1);
    });

    it("never shows another user's sessions", async () => {
      const alice = await registerAccount(t);
      const bob = await registerAccount(t);
      const aliceSessions = (await listSessions(alice).expect(200)).body as { id: string }[];
      const bobSessionId = await sessionIdOf(bob.email);

      expect(aliceSessions.map((s) => s.id)).not.toContain(bobSessionId);
    });

    it('requires authentication', async () => {
      await t.http.get('/v1/auth/sessions').expect(401);
    });
  });

  describe('DELETE /v1/auth/sessions/:id', () => {
    it('signs out another device: its access and refresh tokens die, this one keeps working', async () => {
      const account = await registerAccount(t);
      const phone = await signInAgain(account, 'Phone/1.0');
      const phoneSessionId = await sessionIdOf(account.email, 'Phone/1.0');

      await t.http.delete(`/v1/auth/sessions/${phoneSessionId}`).set(authed(account)).expect(204);

      const dead = await meRequest(t, phone.accessToken).expect(401);
      expect(dead.body.type).toBe('https://errors.fpp.dev/session-inactive');
      await refreshRequest(t, phone.refreshToken).expect(401);
      await meRequest(t, account.accessToken).expect(200);
      await refreshRequest(t, account.refreshToken).expect(200);

      const audit = await t.prisma.auditLog.findFirstOrThrow({
        where: { action: 'identity.session.revoked', targetId: phoneSessionId },
      });
      expect(audit.metadata).toMatchObject({ reason: 'user_revoked' });
      expect(await listSessions(account).then((r) => (r.body as unknown[]).length)).toBe(1);
    });

    it('can end the current session, which also clears the refresh cookie', async () => {
      const account = await registerAccount(t);
      const currentId = await sessionIdOf(account.email);

      const response = await t.http
        .delete(`/v1/auth/sessions/${currentId}`)
        .set(authed(account))
        .expect(204);

      expect(refreshSetCookie(response)).toMatch(/^fpp_refresh=;/);
      await meRequest(t, account.accessToken).expect(401);
    });

    it("answers 404 for someone else's session and leaves it untouched", async () => {
      const alice = await registerAccount(t);
      const bob = await registerAccount(t);
      const bobSessionId = await sessionIdOf(bob.email);

      const attempt = await t.http
        .delete(`/v1/auth/sessions/${bobSessionId}`)
        .set(authed(alice))
        .expect(404);
      const unknown = await t.http
        .delete('/v1/auth/sessions/0193f0a1-0000-7000-8000-000000000000')
        .set(authed(alice))
        .expect(404);

      expect(attempt.body.type).toBe(NOT_FOUND);
      // Indistinguishable from a session that does not exist.
      expect({ ...attempt.body, instance: '', requestId: '' }).toEqual({
        ...unknown.body,
        instance: '',
        requestId: '',
      });
      const untouched = await t.prisma.session.findUniqueOrThrow({ where: { id: bobSessionId } });
      expect(untouched.revokedAt).toBeNull();
      await meRequest(t, bob.accessToken).expect(200);
    });

    it('answers 404 for a session that is already revoked, and audits only once', async () => {
      const account = await registerAccount(t);
      await signInAgain(account, 'Phone/1.0');
      const phoneId = await sessionIdOf(account.email, 'Phone/1.0');

      await t.http.delete(`/v1/auth/sessions/${phoneId}`).set(authed(account)).expect(204);
      await t.http.delete(`/v1/auth/sessions/${phoneId}`).set(authed(account)).expect(404);

      expect(
        await t.prisma.auditLog.count({
          where: { action: 'identity.session.revoked', targetId: phoneId },
        }),
      ).toBe(1);
    });

    it('rejects a malformed id and unauthenticated callers', async () => {
      const account = await registerAccount(t);
      await t.http.delete('/v1/auth/sessions/not-a-uuid').set(authed(account)).expect(400);
      await t.http.delete('/v1/auth/sessions/0193f0a1-0000-7000-8000-000000000000').expect(401);
    });
  });

  describe('POST /v1/auth/sessions/revoke-others', () => {
    it('signs out every other device and keeps the current one', async () => {
      const account = await registerAccount(t);
      const phone = await signInAgain(account, 'Phone/1.0');
      const tablet = await signInAgain(account, 'Tablet/1.0');

      await t.http.post('/v1/auth/sessions/revoke-others').set(authed(account)).expect(204);

      await meRequest(t, phone.accessToken).expect(401);
      await refreshRequest(t, tablet.refreshToken).expect(401);
      await meRequest(t, account.accessToken).expect(200);
      expect((await listSessions(account)).body).toHaveLength(1);
    });

    it('writes one audit entry with the number of sessions it revoked', async () => {
      const account = await registerAccount(t);
      await signInAgain(account, 'Phone/1.0');
      await signInAgain(account, 'Tablet/1.0');
      const user = await t.prisma.user.findUniqueOrThrow({ where: { email: account.email } });

      await t.http.post('/v1/auth/sessions/revoke-others').set(authed(account)).expect(204);
      await t.http.post('/v1/auth/sessions/revoke-others').set(authed(account)).expect(204);

      const entries = await t.prisma.auditLog.findMany({
        where: { action: 'identity.session.revoked', targetType: 'user', targetId: user.id },
      });
      expect(entries).toHaveLength(1); // the second call revoked nothing, so it wrote nothing
      expect(entries[0]?.metadata).toMatchObject({ reason: 'revoke_others', revokedSessions: 2 });
    });

    it("does not touch other users' sessions", async () => {
      const alice = await registerAccount(t);
      const bob = await registerAccount(t);
      await signInAgain(alice, 'Phone/1.0');

      await t.http.post('/v1/auth/sessions/revoke-others').set(authed(alice)).expect(204);

      await meRequest(t, bob.accessToken).expect(200);
    });
  });

  describe('POST /v1/auth/switch-organization', () => {
    async function addMembership(
      account: Account,
      name: string,
      role: 'VIEWER' | 'PRODUCT_MANAGER',
    ) {
      const user = await t.prisma.user.findUniqueOrThrow({ where: { email: account.email } });
      const organization = await t.prisma.organization.create({
        data: { name, slug: `${name.toLowerCase().replaceAll(' ', '-')}-${user.id.slice(-6)}` },
      });
      await t.prisma.membership.create({
        data: { organizationId: organization.id, userId: user.id, role },
      });
      return organization;
    }

    const switchTo = (account: { accessToken: string }, organizationId: string) =>
      t.http.post('/v1/auth/switch-organization').set(authed(account)).send({ organizationId });

    it('moves the session to another organization the user belongs to', async () => {
      const account = await registerAccount(t, { organizationName: 'Home Bank' });
      const partner = await addMembership(account, 'Partner Fund', 'VIEWER');

      const response = await switchTo(account, partner.id).expect(200);

      expect(response.body.activeOrganization).toMatchObject({
        organizationId: partner.id,
        organizationName: 'Partner Fund',
        role: 'VIEWER',
      });
      expect(response.body.permissions).toEqual(permissionsForRole('VIEWER'));
      expect(response.body.memberships).toHaveLength(2);

      // The same access token now acts on the new organization, with that organization's role.
      const me = await meRequest(t, account.accessToken).expect(200);
      expect(me.body.activeOrganization.organizationId).toBe(partner.id);
      expect(me.body.permissions).not.toContain('members:manage');
    });

    it('changes only this session, and records where it came from and went', async () => {
      const account = await registerAccount(t, { organizationName: 'Home Bank' });
      const other = await signInAgain(account, 'Phone/1.0');
      const partner = await addMembership(account, 'Partner Fund', 'PRODUCT_MANAGER');
      const user = await t.prisma.user.findUniqueOrThrow({ where: { email: account.email } });
      const home = await t.prisma.membership.findFirstOrThrow({
        where: { userId: user.id, role: 'ORG_ADMIN' },
      });

      await switchTo(account, partner.id).expect(200);

      const phoneMe = await meRequest(t, other.accessToken).expect(200);
      expect(phoneMe.body.activeOrganization.organizationName).toBe('Home Bank');

      const audit = await t.prisma.auditLog.findFirstOrThrow({
        where: { action: 'identity.session.organization_switched', actorUserId: user.id },
      });
      expect(audit).toMatchObject({ organizationId: partner.id });
      expect(audit.metadata).toMatchObject({ from: home.organizationId, to: partner.id });
    });

    it('can switch back and forth', async () => {
      const account = await registerAccount(t, { organizationName: 'Home Bank' });
      const partner = await addMembership(account, 'Partner Fund', 'VIEWER');
      const home = (await meRequest(t, account.accessToken)).body.activeOrganization
        .organizationId as string;

      await switchTo(account, partner.id).expect(200);
      const back = await switchTo(account, home).expect(200);
      expect(back.body.activeOrganization.organizationName).toBe('Home Bank');
    });

    it('answers 404 for an organization the user does not belong to', async () => {
      const alice = await registerAccount(t, { organizationName: 'Alice Org' });
      const bob = await registerAccount(t, { organizationName: 'Bob Org' });
      const bobOrg = await t.prisma.organization.findFirstOrThrow({ where: { name: 'Bob Org' } });
      const aliceHome = (await meRequest(t, alice.accessToken)).body.activeOrganization
        .organizationId as string;

      const foreign = await switchTo(alice, bobOrg.id).expect(404);
      const unknown = await switchTo(alice, '0193f0a1-0000-7000-8000-000000000000').expect(404);

      expect(foreign.body.type).toBe(NOT_FOUND);
      expect({ ...foreign.body, instance: '', requestId: '' }).toEqual({
        ...unknown.body,
        instance: '',
        requestId: '',
      });
      const me = await meRequest(t, alice.accessToken).expect(200);
      expect(me.body.activeOrganization.organizationId).toBe(aliceHome);
      await meRequest(t, bob.accessToken).expect(200);
    });

    it('answers 404 for a suspended organization', async () => {
      const account = await registerAccount(t, { organizationName: 'Home Bank' });
      const partner = await addMembership(account, 'Frozen Fund', 'VIEWER');
      await t.prisma.organization.update({
        where: { id: partner.id },
        data: { status: 'SUSPENDED' },
      });

      await switchTo(account, partner.id).expect(404);
    });

    it('rejects an invalid body and unauthenticated callers', async () => {
      const account = await registerAccount(t);
      await t.http.post('/v1/auth/switch-organization').set(authed(account)).send({}).expect(400);
      await t.http
        .post('/v1/auth/switch-organization')
        .set(authed(account))
        .send({ organizationId: 'nope' })
        .expect(400);
      await t.http
        .post('/v1/auth/switch-organization')
        .send({ organizationId: '0193f0a1-0000-7000-8000-000000000000' })
        .expect(401);
    });
  });
});
