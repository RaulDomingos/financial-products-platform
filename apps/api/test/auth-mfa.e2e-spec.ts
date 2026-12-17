import { RECOVERY_CODE_COUNT } from '@fpp/contracts';
import { hash as weakHash } from '@node-rs/argon2';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { SecretBox } from '../src/common/crypto/secret-box';
import { generateOpaqueToken } from '../src/common/crypto/tokens';
import { Clock, FixedClock, MINUTE, SECOND } from '../src/common/time/clock';
import { hashRecoveryCode } from '../src/modules/identity/mfa/recovery-codes';
import { TotpService } from '../src/modules/identity/mfa/totp.service';
import {
  PASSWORD,
  bearer,
  loginRequest,
  meRequest,
  refreshSetCookie,
  registerAccount,
  type Account,
} from './support/auth-helpers';
import { createTestApp, type TestApp } from './support/test-app';

describe('multi-factor authentication', () => {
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

  const url = (path: string) => `/v1/auth/mfa/${path}`;
  const authed = (account: { accessToken: string }) => ({
    Authorization: bearer(account.accessToken),
  });
  const codeNow = (secret: string) => t.app.get(TotpService).codeAt(secret, clock.now());
  const userOf = (email: string) => t.prisma.user.findUniqueOrThrow({ where: { email } });
  const typeOf = (slug: string) => `https://errors.fpp.dev/${slug}`;

  const setupRequest = (account: Account, currentPassword = account.password) =>
    t.http.post(url('setup')).set(authed(account)).send({ currentPassword });
  const enableRequest = (account: Account, code: string) =>
    t.http.post(url('enable')).set(authed(account)).send({ code });
  const disableRequest = (account: Account, code: string, currentPassword = account.password) =>
    t.http.post(url('disable')).set(authed(account)).send({ currentPassword, code });
  const regenerateRequest = (account: Account, code: string, currentPassword = account.password) =>
    t.http.post(url('recovery-codes')).set(authed(account)).send({ currentPassword, code });
  const verifyRequest = (mfaToken: string, code: string) =>
    t.http.post(url('verify')).send({ mfaToken, code });
  const recoveryRequest = (mfaToken: string, recoveryCode: string) =>
    t.http.post(url('recovery')).send({ mfaToken, recoveryCode });

  /** Password step of an MFA login; returns the challenge token. */
  async function challengeFor(account: Account): Promise<string> {
    const response = await loginRequest(t, account.email, account.password).expect(200);
    expect(response.body.status).toBe('MFA_REQUIRED');
    return response.body.mfaToken as string;
  }

  interface MfaAccount extends Account {
    secret: string;
    recoveryCodes: string[];
  }

  /** Registers an account and completes enrollment, then moves to a fresh 30 s time step. */
  async function accountWithMfa(): Promise<MfaAccount> {
    const account = await registerAccount(t);
    const secret = (await setupRequest(account).expect(200)).body.secret as string;
    const enabled = await enableRequest(account, await codeNow(secret)).expect(200);
    // The enrollment code's step is burned; the next valid code belongs to a new step.
    clock.advance(30 * SECOND);
    return { ...account, secret, recoveryCodes: enabled.body.recoveryCodes as string[] };
  }

  // ------------------------------------------------------------------------ setup

  describe('POST /v1/auth/mfa/setup', () => {
    it('requires authentication', async () => {
      await t.http.post(url('setup')).send({ currentPassword: PASSWORD }).expect(401);
    });

    it('re-checks the password: a wrong one is a 422 that counts toward the lockout and is audited', async () => {
      const account = await registerAccount(t);
      const response = await setupRequest(account, 'not the password').expect(422);

      expect(response.body.type).toBe(typeOf('invalid-current-password'));
      const user = await userOf(account.email);
      expect(user).toMatchObject({ failedLoginAttempts: 1, mfaPendingSecretEncrypted: null });
      const audit = await t.prisma.auditLog.findFirstOrThrow({
        where: { action: 'identity.reauth.failed', actorUserId: user.id },
      });
      expect(audit.metadata).toMatchObject({ purpose: 'mfa_setup', factor: 'password' });
    });

    it('returns a scannable secret and keeps MFA off until it is confirmed', async () => {
      const account = await registerAccount(t);
      const response = await setupRequest(account).expect(200);

      expect(response.headers['cache-control']).toBe('no-store');
      const secret = response.body.secret as string;
      expect(secret).toMatch(/^[A-Z2-7]{32}$/);
      const otpauth = new URL(response.body.otpauthUrl as string);
      expect(otpauth.searchParams.get('secret')).toBe(secret);
      expect(otpauth.searchParams.get('issuer')).toBe('Financial Products Platform');

      expect((await meRequest(t, account.accessToken)).body.user.mfaEnabled).toBe(false);
      const login = await loginRequest(t, account.email, account.password).expect(200);
      expect(login.body.status).toBe('AUTHENTICATED'); // a pending secret does not demand a code
      const user = await userOf(account.email);
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'identity.mfa.setup_started', actorUserId: user.id },
        }),
      ).toBe(1);
    });

    it('stores the pending secret encrypted and bound to its owner', async () => {
      const account = await registerAccount(t);
      const secret = (await setupRequest(account).expect(200)).body.secret as string;
      const user = await userOf(account.email);
      const stored = user.mfaPendingSecretEncrypted ?? '';
      const box = t.app.get(SecretBox);

      expect(stored).not.toContain(secret);
      expect(stored.startsWith('v1.')).toBe(true);
      expect(box.decrypt(stored, user.id)).toBe(secret);
      expect(() => box.decrypt(stored, '0193f0a1-0000-7000-8000-00000000000b')).toThrow();
    });

    it('replaces the pending secret when called again', async () => {
      const account = await registerAccount(t);
      const first = (await setupRequest(account).expect(200)).body.secret as string;
      const second = (await setupRequest(account).expect(200)).body.secret as string;

      expect(second).not.toBe(first);
      await enableRequest(account, await codeNow(first)).expect(422); // the old secret no longer confirms
      await enableRequest(account, await codeNow(second)).expect(200);
    });

    it('refuses to start when MFA is already enabled', async () => {
      const account = await accountWithMfa();
      const response = await setupRequest(account).expect(409);
      expect(response.body.type).toBe(typeOf('mfa-already-enabled'));
    });
  });

  // ----------------------------------------------------------------------- enable

  describe('POST /v1/auth/mfa/enable', () => {
    it('needs a pending setup', async () => {
      const account = await registerAccount(t);
      const response = await enableRequest(account, '123456').expect(409);
      expect(response.body.type).toBe(typeOf('mfa-setup-required'));
    });

    it('rejects a wrong or stale code and leaves MFA off with the setup intact', async () => {
      const account = await registerAccount(t);
      const secret = (await setupRequest(account).expect(200)).body.secret as string;
      const stale = await codeNow(secret);
      clock.advance(90 * SECOND);

      const wrong = await enableRequest(account, '000000').expect(422);
      expect(wrong.body.type).toBe(typeOf('invalid-mfa-code'));
      await enableRequest(account, stale).expect(422);

      const user = await userOf(account.email);
      expect(user.mfaEnabledAt).toBeNull();
      expect(user.mfaPendingSecretEncrypted).not.toBeNull();
      await enableRequest(account, await codeNow(secret)).expect(200);
    });

    it('turns MFA on and issues ten recovery codes, stored only as hashes', async () => {
      const account = await registerAccount(t);
      const secret = (await setupRequest(account).expect(200)).body.secret as string;

      const response = await enableRequest(account, await codeNow(secret)).expect(200);

      expect(response.headers['cache-control']).toBe('no-store');
      const codes = response.body.recoveryCodes as string[];
      expect(codes).toHaveLength(RECOVERY_CODE_COUNT);
      expect(new Set(codes).size).toBe(RECOVERY_CODE_COUNT);

      const user = await userOf(account.email);
      expect(user.mfaEnabledAt).not.toBeNull();
      expect(user.mfaPendingSecretEncrypted).toBeNull();
      const box = t.app.get(SecretBox);
      expect(box.decrypt(user.mfaSecretEncrypted ?? '', user.id)).toBe(secret);

      const rows = await t.prisma.mfaRecoveryCode.findMany({ where: { userId: user.id } });
      expect(rows).toHaveLength(RECOVERY_CODE_COUNT);
      expect(rows.map((row) => row.codeHash).sort()).toEqual(codes.map(hashRecoveryCode).sort());
      for (const row of rows) {
        expect(codes.some((code) => row.codeHash.includes(code.replace('-', '')))).toBe(false);
        expect(row.usedAt).toBeNull();
      }
      expect((await meRequest(t, account.accessToken)).body.user.mfaEnabled).toBe(true);
    });

    it('signs out the other devices, which were opened without the second factor, and audits it', async () => {
      const account = await registerAccount(t);
      const phone = (await loginRequest(t, account.email, account.password).expect(200)).body
        .accessToken as string;
      const secret = (await setupRequest(account).expect(200)).body.secret as string;

      await enableRequest(account, await codeNow(secret)).expect(200);

      await meRequest(t, account.accessToken).expect(200);
      await meRequest(t, phone).expect(401);
      const user = await userOf(account.email);
      const audit = await t.prisma.auditLog.findFirstOrThrow({
        where: { action: 'identity.mfa.enabled', actorUserId: user.id },
      });
      expect(audit.metadata).toMatchObject({ revokedSessions: 1 });
    });

    it('lets exactly one of two confirmations that are in flight together activate it', async () => {
      const account = await registerAccount(t);
      const secret = (await setupRequest(account).expect(200)).body.secret as string;
      const code = await codeNow(secret);

      // Hold both requests inside the window between "setup is pending" and "activate",
      // so the outcome depends on the atomic UPDATE and not on which one read first.
      const totp = t.app.get(TotpService);
      const verify = totp.verify.bind(totp);
      let arrived = 0;
      let release!: () => void;
      const barrier = new Promise<void>((resolve) => {
        release = resolve;
      });
      const spy = vi.spyOn(totp, 'verify').mockImplementation(async (...args) => {
        arrived += 1;
        if (arrived === 2) release();
        await barrier;
        return verify(...args);
      });

      let results;
      try {
        results = await Promise.all([enableRequest(account, code), enableRequest(account, code)]);
      } finally {
        spy.mockRestore();
      }

      expect(arrived).toBe(2);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      const user = await userOf(account.email);
      expect(await t.prisma.mfaRecoveryCode.count({ where: { userId: user.id } })).toBe(
        RECOVERY_CODE_COUNT,
      );
    });
  });

  // ------------------------------------------------------------------------ login

  describe('signing in with MFA', () => {
    it('answers a correct password with a challenge and opens no session', async () => {
      const account = await accountWithMfa();
      const user = await userOf(account.email);
      const sessionsBefore = await t.prisma.session.count({ where: { userId: user.id } });
      const succeededBefore = await t.prisma.auditLog.count({
        where: { action: 'identity.login.succeeded', actorUserId: user.id },
      });

      const response = await loginRequest(t, account.email, account.password).expect(200);

      expect(response.body).toEqual({
        status: 'MFA_REQUIRED',
        mfaToken: expect.any(String),
        expiresIn: 300,
      });
      expect(refreshSetCookie(response)).toBeUndefined();
      expect(response.headers['cache-control']).toBe('no-store');
      expect(await t.prisma.session.count({ where: { userId: user.id } })).toBe(sessionsBefore);
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'identity.login.succeeded', actorUserId: user.id },
        }),
      ).toBe(succeededBefore);
    });

    it('does not reveal that an account has MFA to someone who does not know the password', async () => {
      const account = await accountWithMfa();
      const response = await loginRequest(t, account.email, 'a wrong password').expect(401);
      expect(response.body.type).toBe(typeOf('invalid-credentials'));
      expect(response.body).not.toHaveProperty('mfaToken');
    });

    it('opens the session after a correct code and audits the method', async () => {
      const account = await accountWithMfa();
      const mfaToken = await challengeFor(account);

      const response = await verifyRequest(mfaToken, await codeNow(account.secret)).expect(200);

      expect(response.body).toMatchObject({
        status: 'AUTHENTICATED',
        tokenType: 'Bearer',
        expiresIn: 900,
      });
      expect(refreshSetCookie(response)).toContain('HttpOnly');
      expect(response.headers['cache-control']).toBe('no-store');
      const me = await meRequest(t, response.body.accessToken as string).expect(200);
      expect(me.body.user.mfaEnabled).toBe(true);

      const user = await userOf(account.email);
      const audit = await t.prisma.auditLog.findFirstOrThrow({
        where: { action: 'identity.login.succeeded', actorUserId: user.id },
        orderBy: { id: 'desc' },
      });
      expect(audit.metadata).toMatchObject({ method: 'totp' });
    });

    it('rejects a wrong code, audits the reason and counts it toward the lockout', async () => {
      const account = await accountWithMfa();
      const mfaToken = await challengeFor(account);

      const response = await verifyRequest(mfaToken, '000000').expect(401);

      expect(response.body.type).toBe(typeOf('invalid-mfa-code'));
      expect(refreshSetCookie(response)).toBeUndefined();
      const user = await userOf(account.email);
      expect(user.failedLoginAttempts).toBe(1);
      const failure = await t.prisma.auditLog.findFirstOrThrow({
        where: { action: 'identity.login.failed', targetId: user.id },
        orderBy: { id: 'desc' },
      });
      expect(failure.metadata).toMatchObject({ reason: 'wrong_mfa_code' });
    });

    it('locks the account after five wrong codes, even for the right code and the right password', async () => {
      const account = await accountWithMfa();
      const mfaToken = await challengeFor(account);
      for (let i = 0; i < 5; i++) await verifyRequest(mfaToken, '000000').expect(401);

      const locked = await verifyRequest(mfaToken, await codeNow(account.secret)).expect(429);
      expect(locked.body.type).toBe(typeOf('account-locked'));
      const password = await loginRequest(t, account.email, account.password).expect(401);
      expect(password.body.type).toBe(typeOf('invalid-credentials'));

      clock.advance(MINUTE + SECOND);
      const fresh = await challengeFor(account);
      await verifyRequest(fresh, await codeNow(account.secret)).expect(200);
    });

    it('does not let the password step reset the counter between code guesses', async () => {
      const account = await accountWithMfa();
      for (let i = 0; i < 3; i++) {
        await verifyRequest(await challengeFor(account), '000000').expect(401);
      }
      expect((await userOf(account.email)).failedLoginAttempts).toBe(3);

      await verifyRequest(await challengeFor(account), '111111').expect(401);
      await verifyRequest(await challengeFor(account), '222222').expect(401);

      expect((await userOf(account.email)).lockedUntil).not.toBeNull();
    });

    it('accepts a code only once, so a captured code cannot be replayed', async () => {
      const account = await accountWithMfa();
      const code = await codeNow(account.secret);

      await verifyRequest(await challengeFor(account), code).expect(200);
      const replay = await verifyRequest(await challengeFor(account), code).expect(401);

      expect(replay.body.type).toBe(typeOf('invalid-mfa-code'));
    });

    it('lets exactly one of two simultaneous submissions of the same code win', async () => {
      const account = await accountWithMfa();
      const code = await codeNow(account.secret);
      const [first, second] = [await challengeFor(account), await challengeFor(account)];

      const results = await Promise.all([verifyRequest(first, code), verifyRequest(second, code)]);

      expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
    });

    it('tolerates one step of clock drift but not more', async () => {
      const account = await accountWithMfa();
      const code = await codeNow(account.secret);

      clock.advance(30 * SECOND);
      await verifyRequest(await challengeFor(account), code).expect(200);

      const stale = await codeNow(account.secret);
      clock.advance(90 * SECOND);
      await verifyRequest(await challengeFor(account), stale).expect(401);
    });

    it('rejects a malformed code without counting it as a guess', async () => {
      const account = await accountWithMfa();
      const mfaToken = await challengeFor(account);
      await verifyRequest(mfaToken, 'abcdef').expect(400);
      await verifyRequest(mfaToken, '12345').expect(400);
      expect((await userOf(account.email)).failedLoginAttempts).toBe(0);
    });
  });

  // -------------------------------------------------------------- challenge token

  describe('the challenge token', () => {
    it('expires after five minutes', async () => {
      const account = await accountWithMfa();
      const mfaToken = await challengeFor(account);
      clock.advance(5 * MINUTE - SECOND);
      await verifyRequest(mfaToken, await codeNow(account.secret)).expect(200);

      const late = await challengeFor(account);
      clock.advance(5 * MINUTE + SECOND);
      const expired = await verifyRequest(late, await codeNow(account.secret)).expect(401);
      expect(expired.body.type).toBe(typeOf('mfa-token-expired'));
    });

    it('is not an access token, and an access token is not a challenge', async () => {
      const account = await accountWithMfa();
      const mfaToken = await challengeFor(account);

      const asAccess = await meRequest(t, mfaToken).expect(401);
      expect(asAccess.body.type).toBe(typeOf('invalid-token'));
      const asChallenge = await verifyRequest(
        account.accessToken,
        await codeNow(account.secret),
      ).expect(401);
      expect(asChallenge.body.type).toBe(typeOf('invalid-mfa-token'));
    });

    it('rejects garbage and tampering', async () => {
      const account = await accountWithMfa();
      const mfaToken = await challengeFor(account);
      const [header, payload, signature] = mfaToken.split('.');
      const flipped = signature?.startsWith('A')
        ? `B${signature.slice(1)}`
        : `A${(signature ?? '').slice(1)}`;

      for (const bad of ['garbage', `${header}.${payload}.${flipped}`]) {
        const response = await verifyRequest(bad, '123456').expect(401);
        expect(response.body.type).toBe(typeOf('invalid-mfa-token'));
      }
    });

    it('stops working when the account is disabled or MFA is switched off meanwhile', async () => {
      const disabled = await accountWithMfa();
      const disabledToken = await challengeFor(disabled);
      await t.prisma.user.update({
        where: { email: disabled.email },
        data: { status: 'DISABLED' },
      });
      await verifyRequest(disabledToken, await codeNow(disabled.secret)).expect(401);

      const off = await accountWithMfa();
      const offToken = await challengeFor(off);
      await t.prisma.user.update({ where: { email: off.email }, data: { mfaEnabledAt: null } });
      const response = await verifyRequest(offToken, await codeNow(off.secret)).expect(401);
      expect(response.body.type).toBe(typeOf('invalid-mfa-token'));
    });
  });

  // --------------------------------------------------------------- recovery codes

  describe('signing in with a recovery code', () => {
    it('works, ignoring case and the dash, and audits the remaining count', async () => {
      const account = await accountWithMfa();
      const code = (account.recoveryCodes[0] ?? '').toLowerCase().replace('-', '');

      const response = await recoveryRequest(await challengeFor(account), code).expect(200);

      expect(response.body.status).toBe('AUTHENTICATED');
      expect(refreshSetCookie(response)).toContain('HttpOnly');
      const user = await userOf(account.email);
      const used = await t.prisma.auditLog.findFirstOrThrow({
        where: { action: 'identity.mfa.recovery_code_used', actorUserId: user.id },
      });
      expect(used.metadata).toMatchObject({ remaining: 9 });
      const login = await t.prisma.auditLog.findFirstOrThrow({
        where: { action: 'identity.login.succeeded', actorUserId: user.id },
        orderBy: { id: 'desc' },
      });
      expect(login.metadata).toMatchObject({ method: 'recovery_code' });
    });

    it('works only once', async () => {
      const account = await accountWithMfa();
      const code = account.recoveryCodes[0] ?? '';

      await recoveryRequest(await challengeFor(account), code).expect(200);
      const replay = await recoveryRequest(await challengeFor(account), code).expect(401);

      expect(replay.body.type).toBe(typeOf('invalid-mfa-code'));
    });

    it('lets exactly one of two simultaneous uses of the same code win', async () => {
      const account = await accountWithMfa();
      const code = account.recoveryCodes[1] ?? '';
      const [first, second] = [await challengeFor(account), await challengeFor(account)];

      const results = await Promise.all([
        recoveryRequest(first, code),
        recoveryRequest(second, code),
      ]);

      expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
    });

    it("rejects a wrong code, counting it toward the lockout, and never accepts another account's code", async () => {
      const alice = await accountWithMfa();
      const bob = await accountWithMfa();

      await recoveryRequest(await challengeFor(alice), 'ABCDEF-234567').expect(401);
      await recoveryRequest(await challengeFor(alice), bob.recoveryCodes[0] ?? '').expect(401);

      expect((await userOf(alice.email)).failedLoginAttempts).toBe(2);
      const bobCode = await t.prisma.mfaRecoveryCode.findFirstOrThrow({
        where: { codeHash: hashRecoveryCode(bob.recoveryCodes[0] ?? '') },
      });
      expect(bobCode.usedAt).toBeNull();
    });
  });

  // ------------------------------------------------------------------- management

  describe('POST /v1/auth/mfa/disable', () => {
    it('needs the password AND a current code; either wrong counts toward the lockout', async () => {
      const account = await accountWithMfa();

      const badPassword = await disableRequest(
        account,
        await codeNow(account.secret),
        'nope',
      ).expect(422);
      expect(badPassword.body.type).toBe(typeOf('invalid-current-password'));
      const badCode = await disableRequest(account, '000000').expect(422);
      expect(badCode.body.type).toBe(typeOf('invalid-mfa-code'));

      const user = await userOf(account.email);
      expect(user.failedLoginAttempts).toBe(2);
      expect(user.mfaEnabledAt).not.toBeNull();
    });

    it('turns MFA off, removes the secret and codes, signs out other devices and audits it', async () => {
      const account = await accountWithMfa();
      const phone = await verifyRequest(
        await challengeFor(account),
        await codeNow(account.secret),
      ).expect(200);
      clock.advance(30 * SECOND);

      await disableRequest(account, await codeNow(account.secret)).expect(204);

      const user = await userOf(account.email);
      expect(user).toMatchObject({
        mfaSecretEncrypted: null,
        mfaPendingSecretEncrypted: null,
        mfaEnabledAt: null,
        mfaLastUsedStep: null,
      });
      expect(await t.prisma.mfaRecoveryCode.count({ where: { userId: user.id } })).toBe(0);
      await meRequest(t, account.accessToken).expect(200);
      await meRequest(t, phone.body.accessToken as string).expect(401);
      const audit = await t.prisma.auditLog.findFirstOrThrow({
        where: { action: 'identity.mfa.disabled', actorUserId: user.id },
      });
      expect(audit.metadata).toMatchObject({ revokedSessions: 1 });

      const login = await loginRequest(t, account.email, account.password).expect(200);
      expect(login.body.status).toBe('AUTHENTICATED'); // no challenge any more
    });

    it('answers 409 when MFA is not enabled', async () => {
      const account = await registerAccount(t);
      const response = await disableRequest(account, '123456').expect(409);
      expect(response.body.type).toBe(typeOf('mfa-not-enabled'));
    });

    it('cannot use a code that was just used to sign in (replay protection is shared)', async () => {
      const account = await accountWithMfa();
      const code = await codeNow(account.secret);
      await verifyRequest(await challengeFor(account), code).expect(200);

      await disableRequest(account, code).expect(422);
      expect((await userOf(account.email)).mfaEnabledAt).not.toBeNull();
    });
  });

  describe('POST /v1/auth/mfa/recovery-codes', () => {
    it('replaces all ten codes: the old ones die and the new ones work', async () => {
      const account = await accountWithMfa();
      const oldCode = account.recoveryCodes[0] ?? '';

      const response = await regenerateRequest(account, await codeNow(account.secret)).expect(200);

      const fresh = response.body.recoveryCodes as string[];
      expect(fresh).toHaveLength(RECOVERY_CODE_COUNT);
      expect(fresh.some((code) => account.recoveryCodes.includes(code))).toBe(false);
      await recoveryRequest(await challengeFor(account), oldCode).expect(401);
      await recoveryRequest(await challengeFor(account), fresh[0] ?? '').expect(200);

      const user = await userOf(account.email);
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'identity.mfa.recovery_codes_regenerated', actorUserId: user.id },
        }),
      ).toBe(1);
    });

    it('needs the password and a current code, and MFA to be on', async () => {
      const account = await accountWithMfa();
      await regenerateRequest(account, await codeNow(account.secret), 'nope').expect(422);
      await regenerateRequest(account, '000000').expect(422);
      const user = await userOf(account.email);
      expect(
        await t.prisma.mfaRecoveryCode.count({ where: { userId: user.id, usedAt: null } }),
      ).toBe(RECOVERY_CODE_COUNT);

      const plain = await registerAccount(t);
      await regenerateRequest(plain, '123456').expect(409);
    });
  });

  // ------------------------------------------------------------ interplay + limits

  describe('interaction with other flows', () => {
    it('keeps MFA after a password reset: the next login still needs the second factor', async () => {
      const account = await accountWithMfa();
      const user = await userOf(account.email);
      const { token, hash } = generateOpaqueToken();
      await t.prisma.passwordResetToken.create({
        data: {
          userId: user.id,
          tokenHash: hash,
          expiresAt: new Date(clock.now().getTime() + 30 * MINUTE),
        },
      });

      await t.http
        .post('/v1/auth/reset-password')
        .send({ token, newPassword: 'a brand new passphrase 2026' })
        .expect(204);

      const login = await loginRequest(t, account.email, 'a brand new passphrase 2026').expect(200);
      expect(login.body.status).toBe('MFA_REQUIRED');
    });

    it('keeps MFA after a password change', async () => {
      const account = await accountWithMfa();
      await t.http
        .post('/v1/auth/change-password')
        .set(authed(account))
        .send({ currentPassword: account.password, newPassword: 'another long passphrase 77' })
        .expect(204);

      const login = await loginRequest(t, account.email, 'another long passphrase 77').expect(200);
      expect(login.body.status).toBe('MFA_REQUIRED');
    });

    it('upgrades a weak password hash at the password step without resetting the failure counter', async () => {
      const account = await accountWithMfa();
      await verifyRequest(await challengeFor(account), '000000').expect(401);
      const weak = await weakHash(account.password, { memoryCost: 4096, timeCost: 1 });
      await t.prisma.user.update({ where: { email: account.email }, data: { passwordHash: weak } });

      await challengeFor(account);

      const user = await userOf(account.email);
      expect(user.passwordHash).toContain('$m=19456,t=2,p=1$');
      expect(user.failedLoginAttempts).toBe(1);
    });
  });

  describe('rate limiting', () => {
    it('applies the strict credential budget to the public second-step endpoints', async () => {
      const limited = await createTestApp({ env: { AUTH_RATE_LIMIT_PER_MINUTE: '2' } });
      try {
        const attempt = () =>
          limited.http.post(url('verify')).send({ mfaToken: 'x', code: '123456' });
        await attempt().expect(401);
        await attempt().expect(401);
        await attempt().expect(429);
      } finally {
        await limited.close();
      }
    });
  });
});
