import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashToken } from '../src/common/crypto/tokens';
import { Clock, DAY, FixedClock, SECOND } from '../src/common/time/clock';
import {
  cookieHeader,
  loginRequest,
  meRequest,
  refreshRequest,
  refreshSetCookie,
  refreshTokenFrom,
  registerAccount,
} from './support/auth-helpers';
import { createTestApp, type TestApp } from './support/test-app';

describe('refresh token rotation and logout', () => {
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

  const sessionOf = async (email: string) =>
    await t.prisma.session.findFirstOrThrow({
      where: { user: { email } },
      orderBy: { id: 'desc' },
    });

  describe('POST /v1/auth/refresh', () => {
    it('rotates the token, marks the old one used and returns a working access token', async () => {
      const account = await registerAccount(t);
      const response = await refreshRequest(t, account.refreshToken).expect(200);
      const next = refreshTokenFrom(response);

      expect(next).not.toBe(account.refreshToken);
      expect(response.body).toMatchObject({ status: 'AUTHENTICATED', tokenType: 'Bearer' });
      await meRequest(t, response.body.accessToken as string).expect(200);

      const old = await t.prisma.refreshToken.findUniqueOrThrow({
        where: { tokenHash: hashToken(account.refreshToken) },
      });
      const current = await t.prisma.refreshToken.findUniqueOrThrow({
        where: { tokenHash: hashToken(next) },
      });
      expect(old.usedAt).not.toBeNull();
      expect(current.usedAt).toBeNull();
      expect(current.sessionId).toBe(old.sessionId);
    });

    it('rejects a missing or unknown refresh cookie', async () => {
      const missing = await t.http.post('/v1/auth/refresh').expect(401);
      expect(missing.body.type).toBe('https://errors.fpp.dev/invalid-refresh-token');
      await refreshRequest(t, 'A'.repeat(43)).expect(401);
    });

    it('treats a rotated token presented within the grace window as a race: rejected, session intact', async () => {
      const account = await registerAccount(t);
      const first = await refreshRequest(t, account.refreshToken).expect(200);
      clock.advance(5 * SECOND); // inside the documented 10 s grace window

      await refreshRequest(t, account.refreshToken).expect(401);

      expect((await sessionOf(account.email)).revokedAt).toBeNull();
      await refreshRequest(t, refreshTokenFrom(first)).expect(200);
    });

    it('revokes the whole session when a rotated token is replayed after the grace window', async () => {
      const account = await registerAccount(t);
      const first = await refreshRequest(t, account.refreshToken).expect(200);
      const stolenReplay = account.refreshToken;
      clock.advance(11 * SECOND); // just past the documented 10 s grace window

      const replay = await refreshRequest(t, stolenReplay).expect(401);
      expect(replay.body.type).toBe('https://errors.fpp.dev/invalid-refresh-token');

      const session = await sessionOf(account.email);
      expect(session).toMatchObject({ revokedReason: 'refresh_reuse_detected' });
      expect(session.revokedAt).not.toBeNull();

      // The legitimate holder is cut off too: the newest token and its access token are dead.
      await refreshRequest(t, refreshTokenFrom(first)).expect(401);
      const dead = await meRequest(t, first.body.accessToken as string).expect(401);
      expect(dead.body.type).toBe('https://errors.fpp.dev/session-inactive');

      const audit = await t.prisma.auditLog.findFirstOrThrow({
        where: { action: 'identity.session.reuse_detected', targetId: session.id },
      });
      expect(audit.actorUserId).toBe(session.userId);
    });

    it('rejects an expired refresh token', async () => {
      const account = await registerAccount(t);
      clock.advance(7 * DAY + SECOND);
      await refreshRequest(t, account.refreshToken).expect(401);
    });

    it('never lets rotation extend a session past its absolute lifetime', async () => {
      const account = await registerAccount(t);
      let token = account.refreshToken;
      for (const days of [6, 6, 6, 6, 5]) {
        clock.advance(days * DAY);
        token = refreshTokenFrom(await refreshRequest(t, token).expect(200));
      }
      const session = await sessionOf(account.email);
      const latest = await t.prisma.refreshToken.findUniqueOrThrow({
        where: { tokenHash: hashToken(token) },
      });
      expect(latest.expiresAt.getTime()).toBeLessThanOrEqual(session.expiresAt.getTime());

      clock.advance(DAY + SECOND); // day 30 plus one second since registration
      await refreshRequest(t, token).expect(401);
    });

    it('lets exactly one of two simultaneous refreshes win and keeps the session alive', async () => {
      const account = await registerAccount(t);
      const [a, b] = await Promise.all([
        refreshRequest(t, account.refreshToken),
        refreshRequest(t, account.refreshToken),
      ]);

      expect([a.status, b.status].sort()).toEqual([200, 401]);
      const winner = a.status === 200 ? a : b;
      expect((await sessionOf(account.email)).revokedAt).toBeNull();
      await refreshRequest(t, refreshTokenFrom(winner)).expect(200);
    });

    it('revokes the session when the user was disabled after signing in', async () => {
      const account = await registerAccount(t);
      await t.prisma.user.update({ where: { email: account.email }, data: { status: 'DISABLED' } });

      await refreshRequest(t, account.refreshToken).expect(401);
      expect((await sessionOf(account.email)).revokedReason).toBe('user_disabled');
    });
  });

  describe('POST /v1/auth/logout', () => {
    it('revokes the session, clears the cookie and kills both tokens', async () => {
      const account = await registerAccount(t);
      const response = await t.http
        .post('/v1/auth/logout')
        .set('Cookie', cookieHeader(account.refreshToken))
        .expect(204);

      expect(refreshSetCookie(response)).toMatch(/^fpp_refresh=;/);
      expect(refreshSetCookie(response)).toContain('Expires=Thu, 01 Jan 1970');

      const session = await sessionOf(account.email);
      expect(session).toMatchObject({ revokedReason: 'logout' });
      await refreshRequest(t, account.refreshToken).expect(401);
      await meRequest(t, account.accessToken).expect(401);

      const audit = await t.prisma.auditLog.findFirstOrThrow({
        where: { action: 'identity.session.revoked', targetId: session.id },
      });
      expect(audit).toMatchObject({ actorUserId: session.userId, metadata: { reason: 'logout' } });
    });

    it('is idempotent and tolerates a missing or unknown cookie', async () => {
      const account = await registerAccount(t);
      const logout = () =>
        t.http.post('/v1/auth/logout').set('Cookie', cookieHeader(account.refreshToken));
      await logout().expect(204);
      await logout().expect(204);
      await t.http.post('/v1/auth/logout').expect(204);
      await t.http
        .post('/v1/auth/logout')
        .set('Cookie', cookieHeader('B'.repeat(43)))
        .expect(204);

      const entries = await t.prisma.auditLog.count({
        where: {
          action: 'identity.session.revoked',
          metadata: { path: ['reason'], equals: 'logout' },
          targetId: (await sessionOf(account.email)).id,
        },
      });
      expect(entries).toBe(1);
    });

    it('only ends the current session; other devices stay signed in', async () => {
      const account = await registerAccount(t);
      const otherDevice = await loginRequest(t, account.email, account.password).expect(200);

      await t.http
        .post('/v1/auth/logout')
        .set('Cookie', cookieHeader(account.refreshToken))
        .expect(204);

      await meRequest(t, otherDevice.body.accessToken as string).expect(200);
      await refreshRequest(t, refreshTokenFrom(otherDevice)).expect(200);
    });
  });
});
