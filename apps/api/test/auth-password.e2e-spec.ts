import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generateOpaqueToken, hashToken } from '../src/common/crypto/tokens';
import { Clock, FixedClock, HOUR, MINUTE, SECOND } from '../src/common/time/clock';
import { Mailer, type MailMessage } from '../src/infrastructure/mail/mailer';
import {
  PASSWORD,
  bearer,
  loginRequest,
  meRequest,
  noticeEmailsTo,
  outbox,
  refreshRequest,
  refreshSetCookie,
  refreshTokenFrom,
  registerAccount,
  resetEmailsTo,
  resetTokenFrom,
  settle,
  uniqueEmail,
  type Account,
} from './support/auth-helpers';
import { createTestApp, type TestApp } from './support/test-app';

const NEW_PASSWORD = 'a completely different passphrase 42';
const INVALID_TOKEN = 'https://errors.fpp.dev/invalid-reset-token';

describe('password recovery and change', () => {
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

  const forgot = async (email: string) => {
    const response = await t.http.post('/v1/auth/forgot-password').send({ email });
    await settle(t);
    return response;
  };
  const reset = (token: string, newPassword = NEW_PASSWORD) =>
    t.http.post('/v1/auth/reset-password').send({ token, newPassword });
  const issueToken = async (email: string) => {
    await forgot(email).then((response) => expect(response.status).toBe(202));
    return resetTokenFrom(resetEmailsTo(t, email).at(-1));
  };
  const change = (account: { accessToken: string }, currentPassword: string, newPassword: string) =>
    t.http
      .post('/v1/auth/change-password')
      .set('Authorization', bearer(account.accessToken))
      .send({ currentPassword, newPassword });
  const userOf = (email: string) => t.prisma.user.findUniqueOrThrow({ where: { email } });
  const problemCore = (body: Record<string, unknown>) => ({
    type: body.type,
    title: body.title,
    status: body.status,
    detail: body.detail,
  });

  async function secondDevice(account: Account) {
    const response = await loginRequest(t, account.email, account.password).expect(200);
    return {
      accessToken: response.body.accessToken as string,
      refreshToken: refreshTokenFrom(response),
    };
  }

  describe('POST /v1/auth/forgot-password', () => {
    it('answers every email the same way, registered or not', async () => {
      const account = await registerAccount(t);
      const known = await forgot(account.email);
      const unknown = await forgot(uniqueEmail('ghost'));

      expect(known.status).toBe(202);
      expect(unknown.status).toBe(202);
      expect(known.text).toBe(unknown.text);
      expect(known.text).toBe('');
    });

    it('sends the email only to registered, active accounts', async () => {
      const account = await registerAccount(t);
      const disabled = await registerAccount(t);
      await t.prisma.user.update({
        where: { email: disabled.email },
        data: { status: 'DISABLED' },
      });
      const ghost = uniqueEmail('ghost');

      await forgot(account.email);
      await forgot(disabled.email);
      await forgot(ghost);

      expect(resetEmailsTo(t, account.email)).toHaveLength(1);
      expect(resetEmailsTo(t, disabled.email)).toHaveLength(0);
      expect(outbox(t).to(ghost)).toHaveLength(0);
    });

    it('links to the web app and stores only the hash of a 30-minute token', async () => {
      const account = await registerAccount(t);
      await forgot(account.email);

      const mail = resetEmailsTo(t, account.email)[0];
      const token = resetTokenFrom(mail);
      expect(mail?.text).toContain(`http://localhost:3000/reset-password?token=${token}`);
      expect(mail?.text).toContain('30 minutes');

      const user = await userOf(account.email);
      const stored = await t.prisma.passwordResetToken.findFirstOrThrow({
        where: { userId: user.id },
      });
      expect(stored.tokenHash).toBe(hashToken(token));
      expect(stored.tokenHash).not.toBe(token);
      expect(stored.expiresAt.getTime()).toBe(clock.now().getTime() + 30 * MINUTE);
      expect(stored.usedAt).toBeNull();
    });

    it('lets only the newest link work', async () => {
      const account = await registerAccount(t);
      const first = await issueToken(account.email);
      clock.advance(SECOND);
      const second = await issueToken(account.email);

      const stale = await reset(first).expect(400);
      expect(stale.body.type).toBe(INVALID_TOKEN);
      await reset(second).expect(204);
    });

    it('sends at most three emails per account per hour, still answering 202', async () => {
      const account = await registerAccount(t);
      for (let i = 0; i < 4; i++) {
        const response = await forgot(account.email);
        expect(response.status).toBe(202);
        clock.advance(SECOND);
      }
      expect(resetEmailsTo(t, account.email)).toHaveLength(3);

      const user = await userOf(account.email);
      const outcomes = await t.prisma.auditLog.findMany({
        where: { action: 'identity.password.reset_requested', targetId: user.id },
        orderBy: { id: 'asc' },
      });
      expect(outcomes.map((entry) => (entry.metadata as { outcome: string }).outcome)).toEqual([
        'sent',
        'sent',
        'sent',
        'throttled',
      ]);

      clock.advance(HOUR);
      await forgot(account.email);
      expect(resetEmailsTo(t, account.email)).toHaveLength(4);
    });

    it('audits requests for real accounts and writes nothing for unknown emails', async () => {
      const account = await registerAccount(t);
      const before = await t.prisma.auditLog.count({
        where: { action: 'identity.password.reset_requested' },
      });

      await forgot(uniqueEmail('ghost'));
      expect(
        await t.prisma.auditLog.count({ where: { action: 'identity.password.reset_requested' } }),
      ).toBe(before);

      await forgot(account.email);
      expect(
        await t.prisma.auditLog.count({ where: { action: 'identity.password.reset_requested' } }),
      ).toBe(before + 1);
    });

    it('rejects a malformed email', async () => {
      const response = await t.http
        .post('/v1/auth/forgot-password')
        .send({ email: 'nope' })
        .expect(400);
      expect((response.body.errors as { path: string }[]).map((error) => error.path)).toContain(
        'email',
      );
    });
  });

  describe('POST /v1/auth/reset-password', () => {
    it('sets the password, signs out every device and does not sign anyone in', async () => {
      const account = await registerAccount(t);
      const phone = await secondDevice(account);
      const token = await issueToken(account.email);

      const response = await reset(token).expect(204);

      expect(response.text).toBe('');
      expect(refreshSetCookie(response)).toMatch(/^fpp_refresh=;/); // cleared, not issued
      await loginRequest(t, account.email, NEW_PASSWORD).expect(200);
      await loginRequest(t, account.email, account.password).expect(401);

      for (const session of [account, phone]) {
        const dead = await meRequest(t, session.accessToken).expect(401);
        expect(dead.body.type).toBe('https://errors.fpp.dev/session-inactive');
        await refreshRequest(t, session.refreshToken).expect(401);
      }
      const sessions = await t.prisma.session.findMany({
        where: { user: { email: account.email }, userAgent: null },
      });
      expect(sessions.filter((s) => s.revokedReason === 'password_reset')).toHaveLength(2);
    });

    it('works once', async () => {
      const account = await registerAccount(t);
      const token = await issueToken(account.email);

      await reset(token, NEW_PASSWORD).expect(204);
      const replay = await reset(token, 'yet another long passphrase 99').expect(400);

      expect(replay.body.type).toBe(INVALID_TOKEN);
      await loginRequest(t, account.email, NEW_PASSWORD).expect(200);
    });

    it('expires exactly at 30 minutes', async () => {
      const early = await registerAccount(t);
      const earlyToken = await issueToken(early.email);
      const late = await registerAccount(t);
      const lateToken = await issueToken(late.email);

      clock.advance(30 * MINUTE - SECOND);
      await reset(earlyToken).expect(204);
      clock.advance(SECOND);
      await reset(lateToken).expect(400);
    });

    it('gives the same answer for unknown, used, expired and disabled-account links', async () => {
      const used = await registerAccount(t);
      const usedToken = await issueToken(used.email);
      await reset(usedToken).expect(204);

      const expired = await registerAccount(t);
      const expiredToken = await issueToken(expired.email);
      clock.advance(31 * MINUTE);

      const disabled = await registerAccount(t);
      const disabledToken = await issueToken(disabled.email);
      await t.prisma.user.update({
        where: { email: disabled.email },
        data: { status: 'DISABLED' },
      });

      const answers = await Promise.all(
        [generateOpaqueToken().token, usedToken, expiredToken, disabledToken].map(async (token) => {
          const response = await reset(token).expect(400);
          return problemCore(response.body as Record<string, unknown>);
        }),
      );
      for (const answer of answers) expect(answer).toEqual(answers[0]);
      expect(answers[0]?.type).toBe(INVALID_TOKEN);
    });

    it('rejects a weak password without consuming the link', async () => {
      const account = await registerAccount(t);
      const token = await issueToken(account.email);

      const weak = await reset(token, 'short').expect(400);
      expect((weak.body.errors as { path: string }[]).map((error) => error.path)).toContain(
        'newPassword',
      );
      await reset(token).expect(204);
    });

    it('rejects a malformed token before touching the database', async () => {
      await t.http
        .post('/v1/auth/reset-password')
        .send({ token: "x'; DROP TABLE users;--", newPassword: NEW_PASSWORD })
        .expect(400);
    });

    it('clears an account lockout so the owner can sign in right away', async () => {
      const account = await registerAccount(t);
      for (let i = 0; i < 5; i++)
        await loginRequest(t, account.email, `wrong-password-${i}`).expect(401);
      expect((await userOf(account.email)).lockedUntil).not.toBeNull();
      const token = await issueToken(account.email);

      await reset(token).expect(204);

      expect(await userOf(account.email)).toMatchObject({
        failedLoginAttempts: 0,
        lockedUntil: null,
      });
      await loginRequest(t, account.email, NEW_PASSWORD).expect(200);
    });

    it('audits the reset and sends a security notice without credentials', async () => {
      const account = await registerAccount(t);
      await secondDevice(account);
      const token = await issueToken(account.email);
      await reset(token).expect(204);
      await settle(t);

      const user = await userOf(account.email);
      const audit = await t.prisma.auditLog.findFirstOrThrow({
        where: { action: 'identity.password.reset', actorUserId: user.id },
      });
      expect(audit.metadata).toMatchObject({ revokedSessions: 2 });

      const notice = noticeEmailsTo(t, account.email);
      expect(notice).toHaveLength(1);
      expect(notice[0]?.text).toContain('every device was signed out');
      expect(`${notice[0]?.text ?? ''}${notice[0]?.html ?? ''}`).not.toContain(token);
      expect(notice[0]?.text).not.toContain(NEW_PASSWORD);
    });

    it('lets exactly one of two simultaneous submissions win', async () => {
      const account = await registerAccount(t);
      const token = await issueToken(account.email);
      const [a, b] = ['first winner candidate 111', 'second winner candidate 222'];

      const results = await Promise.all([reset(token, a), reset(token, b)]);

      expect(results.map((r) => r.status).sort()).toEqual([204, 400]);
      const winner = results[0]?.status === 204 ? a : b;
      const loser = winner === a ? b : a;
      await loginRequest(t, account.email, winner).expect(200);
      await loginRequest(t, account.email, loser).expect(401);
    });

    it("leaves other users' sessions alone", async () => {
      const alice = await registerAccount(t);
      const bob = await registerAccount(t);
      await reset(await issueToken(alice.email)).expect(204);

      await meRequest(t, bob.accessToken).expect(200);
    });

    it('still succeeds when the notice email cannot be delivered', async () => {
      const failing = await createTestApp({
        override: (builder) =>
          builder.overrideProvider(Mailer).useValue({
            send: () => Promise.reject(new Error('smtp down')),
          }),
      });
      try {
        const account = await registerAccount(failing);
        const user = await failing.prisma.user.findUniqueOrThrow({
          where: { email: account.email },
        });
        const { token, hash } = generateOpaqueToken();
        await failing.prisma.passwordResetToken.create({
          data: { userId: user.id, tokenHash: hash, expiresAt: new Date(Date.now() + HOUR) },
        });

        await failing.http
          .post('/v1/auth/reset-password')
          .send({ token, newPassword: NEW_PASSWORD })
          .expect(204);
        await settle(failing);
        await loginRequest(failing, account.email, NEW_PASSWORD).expect(200);
      } finally {
        await failing.close();
      }
    });
  });

  describe('POST /v1/auth/forgot-password: delivery', () => {
    it('answers before the email is delivered, so slow SMTP cannot reveal accounts', async () => {
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const delivered: MailMessage[] = [];
      const slow = await createTestApp({
        override: (builder) =>
          builder.overrideProvider(Mailer).useValue({
            send: async (mail: MailMessage) => {
              await gate;
              delivered.push(mail);
            },
          }),
      });
      try {
        const account = await registerAccount(slow);
        const response = await slow.http
          .post('/v1/auth/forgot-password')
          .send({ email: account.email });

        expect(response.status).toBe(202);
        expect(delivered).toHaveLength(0); // the request completed while delivery was still blocked

        release();
        await settle(slow);
        expect(delivered).toHaveLength(1);
      } finally {
        release();
        await slow.close();
      }
    });

    it('survives a mail outage: still 202, token stored, API keeps serving', async () => {
      const broken = await createTestApp({
        override: (builder) =>
          builder.overrideProvider(Mailer).useValue({
            send: () => Promise.reject(new Error('smtp down')),
          }),
      });
      try {
        const account = await registerAccount(broken);
        const response = await broken.http
          .post('/v1/auth/forgot-password')
          .send({ email: account.email });
        await settle(broken);

        expect(response.status).toBe(202);
        const user = await broken.prisma.user.findUniqueOrThrow({
          where: { email: account.email },
        });
        expect(await broken.prisma.passwordResetToken.count({ where: { userId: user.id } })).toBe(
          1,
        );
        await broken.http.get('/health/live').expect(200);
      } finally {
        await broken.close();
      }
    });
  });

  describe('POST /v1/auth/change-password', () => {
    it('changes the password, signs out other devices and keeps this one', async () => {
      const account = await registerAccount(t);
      const phone = await secondDevice(account);

      await change(account, account.password, NEW_PASSWORD).expect(204);

      await meRequest(t, account.accessToken).expect(200);
      await refreshRequest(t, account.refreshToken).expect(200);
      const dead = await meRequest(t, phone.accessToken).expect(401);
      expect(dead.body.type).toBe('https://errors.fpp.dev/session-inactive');
      await refreshRequest(t, phone.refreshToken).expect(401);

      await loginRequest(t, account.email, NEW_PASSWORD).expect(200);
      await loginRequest(t, account.email, account.password).expect(401);
    });

    it('rejects a wrong current password with 422 and leaves everything unchanged', async () => {
      const account = await registerAccount(t);

      const response = await change(account, 'not my password at all', NEW_PASSWORD).expect(422);

      expect(response.body.type).toBe('https://errors.fpp.dev/invalid-current-password');
      await loginRequest(t, account.email, account.password).expect(200);
      const user = await userOf(account.email);
      const audit = await t.prisma.auditLog.findFirstOrThrow({
        where: { action: 'identity.password.change_rejected', actorUserId: user.id },
      });
      expect(audit.targetId).toBe(user.id);
    });

    it('counts wrong attempts toward the same lockout as login', async () => {
      const account = await registerAccount(t);
      for (let i = 0; i < 5; i++)
        await change(account, `wrong-guess-${i}`, NEW_PASSWORD).expect(422);

      const locked = await change(account, account.password, NEW_PASSWORD).expect(429);
      expect(locked.body.type).toBe('https://errors.fpp.dev/account-locked');
      const signIn = await loginRequest(t, account.email, account.password).expect(401);
      expect(signIn.body.type).toBe('https://errors.fpp.dev/invalid-credentials');

      clock.advance(MINUTE + SECOND);
      await change(account, account.password, NEW_PASSWORD).expect(204);
    });

    it('rejects a new password equal to the current one', async () => {
      const account = await registerAccount(t);
      const before = (await userOf(account.email)).passwordHash;

      const response = await change(account, account.password, account.password).expect(422);

      expect(response.body.type).toBe('https://errors.fpp.dev/password-unchanged');
      expect((await userOf(account.email)).passwordHash).toBe(before);
    });

    it('rejects a weak new password and unauthenticated callers', async () => {
      const account = await registerAccount(t);
      await change(account, account.password, 'short').expect(400);
      await t.http
        .post('/v1/auth/change-password')
        .send({ currentPassword: account.password, newPassword: NEW_PASSWORD })
        .expect(401);
    });

    it('audits the change, notifies the owner and kills pending reset links', async () => {
      const account = await registerAccount(t);
      await secondDevice(account);
      const pending = await issueToken(account.email);

      await change(account, account.password, NEW_PASSWORD).expect(204);
      await settle(t);

      const user = await userOf(account.email);
      const audit = await t.prisma.auditLog.findFirstOrThrow({
        where: { action: 'identity.password.changed', actorUserId: user.id },
      });
      expect(audit.metadata).toMatchObject({ revokedSessions: 1 });
      expect(noticeEmailsTo(t, account.email).at(-1)?.text).toContain(
        'every other device was signed out',
      );
      await reset(pending).expect(400);
    });

    it('is rate limited like the other credential endpoints', async () => {
      const limited = await createTestApp({ env: { AUTH_RATE_LIMIT_PER_MINUTE: '2' } });
      try {
        const account = await registerAccount(limited);
        const attempt = () =>
          limited.http
            .post('/v1/auth/change-password')
            .set('Authorization', bearer(account.accessToken))
            .send({ currentPassword: 'wrong-guess-value', newPassword: NEW_PASSWORD });
        // registerAccount already used one strict slot.
        await attempt().expect(422);
        await attempt().expect(429);
      } finally {
        await limited.close();
      }
    });
  });

  it('keeps the original password policy: reset accepts the same passwords registration does', async () => {
    const account = await registerAccount(t);
    const token = await issueToken(account.email);
    await reset(token, PASSWORD).expect(204);
    await loginRequest(t, account.email, PASSWORD).expect(200);
  });
});
