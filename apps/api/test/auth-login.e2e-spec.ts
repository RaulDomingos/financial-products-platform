import { hash as weakHash } from '@node-rs/argon2';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FixedClock, MINUTE } from '../src/common/time/clock';
import { Clock } from '../src/common/time/clock';
import {
  PASSWORD,
  loginRequest,
  meRequest,
  refreshSetCookie,
  registerAccount,
  uniqueEmail,
} from './support/auth-helpers';
import { createTestApp, type TestApp } from './support/test-app';

describe('POST /v1/auth/login', () => {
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

  const problemCore = (body: Record<string, unknown>) => ({
    type: body.type,
    title: body.title,
    status: body.status,
    detail: body.detail,
  });

  it('signs in, sets the refresh cookie and opens a new session', async () => {
    const account = await registerAccount(t);
    const response = await loginRequest(t, account.email, account.password).expect(200);

    expect(response.body).toMatchObject({
      status: 'AUTHENTICATED',
      tokenType: 'Bearer',
      expiresIn: 900,
    });
    expect(refreshSetCookie(response)).toContain('HttpOnly');
    expect(response.headers['cache-control']).toBe('no-store');

    const user = await t.prisma.user.findUniqueOrThrow({
      where: { email: account.email },
      include: { sessions: true },
    });
    expect(user.sessions).toHaveLength(2); // registration + this login
    await meRequest(t, response.body.accessToken as string).expect(200);
  });

  it('treats the email case-insensitively', async () => {
    const account = await registerAccount(t);
    await loginRequest(t, account.email.toUpperCase(), account.password).expect(200);
  });

  it('answers a wrong password and an unknown email with the same problem', async () => {
    const account = await registerAccount(t);
    const wrongPassword = await loginRequest(t, account.email, 'definitely-wrong-password').expect(
      401,
    );
    const unknownEmail = await loginRequest(t, uniqueEmail('ghost'), PASSWORD).expect(401);

    expect(wrongPassword.body.type).toBe('https://errors.fpp.dev/invalid-credentials');
    expect(problemCore(wrongPassword.body as Record<string, unknown>)).toEqual(
      problemCore(unknownEmail.body as Record<string, unknown>),
    );
    expect(refreshSetCookie(wrongPassword)).toBeUndefined();
  });

  it('records why each failure happened in the audit log, never in the response', async () => {
    const account = await registerAccount(t);
    const ghost = uniqueEmail('ghost');
    await loginRequest(t, account.email, 'wrong-password-123').expect(401);
    await loginRequest(t, ghost, PASSWORD).expect(401);

    const failures = await t.prisma.auditLog.findMany({
      where: { action: 'identity.login.failed' },
      orderBy: { id: 'desc' },
      take: 2,
    });
    expect(failures.map((entry) => (entry.metadata as { reason: string }).reason).sort()).toEqual([
      'unknown_email',
      'wrong_password',
    ]);
    expect(JSON.stringify(failures)).not.toContain(ghost);
  });

  it('refuses a disabled account even with the right password', async () => {
    const account = await registerAccount(t);
    await t.prisma.user.update({ where: { email: account.email }, data: { status: 'DISABLED' } });

    const response = await loginRequest(t, account.email, account.password).expect(401);
    expect(response.body.type).toBe('https://errors.fpp.dev/invalid-credentials');
  });

  it('upgrades a password hash created under a weaker policy', async () => {
    const account = await registerAccount(t);
    const weak = await weakHash(account.password, { memoryCost: 4096, timeCost: 1 });
    await t.prisma.user.update({ where: { email: account.email }, data: { passwordHash: weak } });

    await loginRequest(t, account.email, account.password).expect(200);

    const { passwordHash } = await t.prisma.user.findUniqueOrThrow({
      where: { email: account.email },
    });
    expect(passwordHash).toContain('$m=19456,t=2,p=1$');
  });

  describe('account lockout', () => {
    it('locks after five failures, rejects even the right password, then recovers', async () => {
      const account = await registerAccount(t);
      for (let attempt = 1; attempt <= 5; attempt++) {
        await loginRequest(t, account.email, `wrong-password-${attempt}`).expect(401);
      }
      const locked = await t.prisma.user.findUniqueOrThrow({ where: { email: account.email } });
      expect(locked.failedLoginAttempts).toBe(5);
      expect(locked.lockedUntil?.getTime()).toBe(clock.now().getTime() + MINUTE);

      const sessionsBefore = await t.prisma.session.count({ where: { userId: locked.id } });
      const whileLocked = await loginRequest(t, account.email, account.password).expect(401);
      expect(whileLocked.body.type).toBe('https://errors.fpp.dev/invalid-credentials');
      expect(await t.prisma.session.count({ where: { userId: locked.id } })).toBe(sessionsBefore);

      const lockEvents = await t.prisma.auditLog.findMany({
        where: { action: 'identity.login.locked', targetId: locked.id },
      });
      expect(lockEvents).toHaveLength(1);
      expect(lockEvents[0]?.metadata).toMatchObject({ failedAttempts: 5, lockedForSeconds: 60 });

      clock.advance(MINUTE + 1000);
      await loginRequest(t, account.email, account.password).expect(200);
      const recovered = await t.prisma.user.findUniqueOrThrow({ where: { email: account.email } });
      expect(recovered).toMatchObject({ failedLoginAttempts: 0, lockedUntil: null });
    });

    it('doubles the lock when the attacker resumes right after it expires', async () => {
      const account = await registerAccount(t);
      for (let attempt = 1; attempt <= 5; attempt++) {
        await loginRequest(t, account.email, `wrong-password-${attempt}`).expect(401);
      }
      clock.advance(MINUTE + 1000);
      await loginRequest(t, account.email, 'wrong-password-6').expect(401);

      const user = await t.prisma.user.findUniqueOrThrow({ where: { email: account.email } });
      expect(user.failedLoginAttempts).toBe(6);
      expect(user.lockedUntil?.getTime()).toBe(clock.now().getTime() + 2 * MINUTE);
    });

    it('does not lock before the fifth failure, and a success clears the counter', async () => {
      const account = await registerAccount(t);
      for (let attempt = 1; attempt <= 4; attempt++) {
        await loginRequest(t, account.email, `wrong-password-${attempt}`).expect(401);
      }
      await loginRequest(t, account.email, account.password).expect(200);

      const user = await t.prisma.user.findUniqueOrThrow({ where: { email: account.email } });
      expect(user).toMatchObject({ failedLoginAttempts: 0, lockedUntil: null });
    });
  });
});
