import { ORGANIZATION_ROLES } from '@fpp/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Clock, FixedClock, SECOND } from '../src/common/time/clock';
import { TotpService } from '../src/modules/identity/mfa/totp.service';
import {
  authedHeader,
  loginRequest,
  meRequest,
  outbox,
  refreshRequest,
  registerAccount,
  settle,
  type Account,
} from './support/auth-helpers';
import { addMember, createOrgWithRoles, userIdOf } from './support/org-helpers';
import { createTestApp, type TestApp } from './support/test-app';

const unknownId = '0193f0a1-0000-7000-8000-000000000000';
const typeOf = (slug: string) => `https://errors.fpp.dev/${slug}`;
const REASON =
  'Caller verified through the support desk after losing the phone and recovery codes.';
const RESET_SUBJECT = 'Two-step verification was reset on your account';

describe('platform administration (ADR-010)', () => {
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

  // --------------------------------------------------------------------- fixtures

  async function operator(): Promise<Account & { userId: string }> {
    const account = await registerAccount(t, { organizationName: 'Operator Home' });
    const userId = await userIdOf(t, account.email);
    await t.prisma.user.update({ where: { id: userId }, data: { isPlatformAdmin: true } });
    return { ...account, userId };
  }

  async function organizationOf(account: Account): Promise<string> {
    return (
      (await meRequest(t, account.accessToken)).body as {
        activeOrganization: { organizationId: string };
      }
    ).activeOrganization.organizationId;
  }

  const list = (op: Account, query = '') =>
    t.http.get(`/v1/admin/organizations${query}`).set(authedHeader(op));
  const setStatus = (op: Account, id: string, status: string) =>
    t.http.patch(`/v1/admin/organizations/${id}/status`).set(authedHeader(op)).send({ status });
  const resetMfa = (op: Account, userId: string, body: object = { reason: REASON }) =>
    t.http.post(`/v1/admin/users/${userId}/mfa/reset`).set(authedHeader(op)).send(body);

  const codeNow = (secret: string) => t.app.get(TotpService).codeAt(secret, clock.now());

  interface MfaAccount extends Account {
    userId: string;
    secret: string;
    recoveryCodes: string[];
  }

  /** Registers an account and completes MFA enrollment through the real endpoints. */
  async function accountWithMfa(): Promise<MfaAccount> {
    const account = await registerAccount(t);
    const setup = await t.http
      .post('/v1/auth/mfa/setup')
      .set(authedHeader(account))
      .send({ currentPassword: account.password })
      .expect(200);
    const secret = setup.body.secret as string;
    const enabled = await t.http
      .post('/v1/auth/mfa/enable')
      .set(authedHeader(account))
      .send({ code: await codeNow(secret) })
      .expect(200);
    clock.advance(30 * SECOND);
    return {
      ...account,
      userId: await userIdOf(t, account.email),
      secret,
      recoveryCodes: enabled.body.recoveryCodes as string[],
    };
  }

  const mfaState = (userId: string) =>
    t.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        mfaEnabledAt: true,
        mfaSecretEncrypted: true,
        mfaPendingSecretEncrypted: true,
        mfaLastUsedStep: true,
      },
    });

  // ----------------------------------------------------------------------- access

  describe('who may call the operator endpoints', () => {
    const calls: [string, (token: Account) => ReturnType<typeof list>][] = [
      ['GET /admin/organizations', (a) => list(a)],
      ['PATCH /admin/organizations/:id/status', (a) => setStatus(a, unknownId, 'SUSPENDED')],
      ['POST /admin/users/:id/mfa/reset', (a) => resetMfa(a, unknownId)],
    ];

    it('requires authentication', async () => {
      await t.http.get('/v1/admin/organizations').expect(401);
      await t.http
        .patch(`/v1/admin/organizations/${unknownId}/status`)
        .send({ status: 'SUSPENDED' })
        .expect(401);
      await t.http
        .post(`/v1/admin/users/${unknownId}/mfa/reset`)
        .send({ reason: REASON })
        .expect(401);
    });

    it('refuses every organization role, including ORG_ADMIN, before validating anything', async () => {
      const group = await createOrgWithRoles(t, 'Not Operators');
      const victim = await accountWithMfa();

      for (const role of ORGANIZATION_ROLES) {
        for (const [name, call] of calls) {
          // An empty body would be a 400 if validation ran first: the 403 proves authorization comes first.
          const response = await call(group.byRole[role]);
          expect(response.status, `${role} ${name}`).toBe(403);
          expect(response.body.type, `${role} ${name}`).toBe(typeOf('forbidden'));
        }
        const bare = await t.http
          .post(`/v1/admin/users/${victim.userId}/mfa/reset`)
          .set(authedHeader(group.byRole[role]))
          .send({});
        expect(bare.status, `${role} bare reset`).toBe(403);
      }

      const organization = await t.prisma.organization.findUniqueOrThrow({
        where: { id: group.organizationId },
      });
      expect(organization.status).toBe('ACTIVE');
      expect((await mfaState(victim.userId)).mfaEnabledAt).not.toBeNull();
    });

    it('lets an operator in, and stops the moment the flag is removed', async () => {
      const op = await operator();
      await list(op).expect(200);

      await t.prisma.user.update({ where: { id: op.userId }, data: { isPlatformAdmin: false } });
      const response = await list(op).expect(403);
      expect(response.body.type).toBe(typeOf('forbidden'));
    });

    it('is not tenant access: an operator holds no role in organizations they are not members of', async () => {
      const op = await operator();
      const stranger = await createOrgWithRoles(t, 'Stranger Org');

      // The operator has an organization of their own, not the stranger's.
      const response = await t.http
        .get('/v1/organization/members')
        .set(authedHeader(op))
        .set('X-Organization-Id', stranger.organizationId)
        .expect(200);
      const ids = (response.body as { userId: string }[]).map((member) => member.userId);
      expect(ids).toEqual([op.userId]);
    });
  });

  // ------------------------------------------------------------------------- list

  describe('GET /v1/admin/organizations', () => {
    it('exposes only the organization record and its member count, never tenant data', async () => {
      const op = await operator();
      const owner = await registerAccount(t, { organizationName: 'Shape Check Org' });
      const organizationId = await organizationOf(owner);

      const response = await list(op, '?limit=100').expect(200);
      const item = (response.body.data as Record<string, unknown>[]).find(
        (row) => row.id === organizationId,
      );
      if (!item) {
        // More than one page of organizations: fetch the filtered view instead.
        throw new Error('the new organization was not on the first page');
      }
      expect(Object.keys(item).sort()).toEqual(
        ['createdAt', 'id', 'memberCount', 'name', 'settings', 'slug', 'status'].sort(),
      );
      expect(JSON.stringify(response.body)).not.toContain(owner.email);
      expect(response.headers['cache-control']).toBe('no-store');
    });

    it('counts members', async () => {
      const op = await operator();
      const group = await createOrgWithRoles(t, 'Counted Org');
      await addMember(t, group.organizationId, 'VIEWER');

      const response = await list(op, '?limit=100').expect(200);
      const item = (response.body.data as { id: string; memberCount: number }[]).find(
        (row) => row.id === group.organizationId,
      );
      // ORG_ADMIN + four other roles + one more viewer.
      expect(item?.memberCount).toBe(ORGANIZATION_ROLES.length + 1);
    });

    it('pages oldest first without gaps or repeats, and ends with a null cursor', async () => {
      const op = await operator();
      await registerAccount(t, { organizationName: 'Page A' });
      await registerAccount(t, { organizationName: 'Page B' });
      await registerAccount(t, { organizationName: 'Page C' });

      const seen: string[] = [];
      let cursor: string | null = null;
      let pages = 0;
      do {
        const query: string = `?limit=2${cursor ? `&cursor=${cursor}` : ''}`;
        const response = await list(op, query).expect(200);
        const data = response.body.data as { id: string }[];
        expect(data.length).toBeLessThanOrEqual(2);
        seen.push(...data.map((row) => row.id));
        cursor = response.body.nextCursor as string | null;
        pages += 1;
      } while (cursor && pages < 100);

      expect(cursor).toBeNull();
      expect(pages).toBeGreaterThan(1);
      expect(new Set(seen).size).toBe(seen.length);
      expect([...seen].sort()).toEqual(seen);
      expect(seen.length).toBe(await t.prisma.organization.count());
    });

    it('filters by status', async () => {
      const op = await operator();
      const owner = await registerAccount(t, { organizationName: 'Filter Me' });
      const organizationId = await organizationOf(owner);
      await t.prisma.organization.update({
        where: { id: organizationId },
        data: { status: 'SUSPENDED' },
      });

      const suspended = (await list(op, '?status=SUSPENDED&limit=100').expect(200)).body.data as {
        id: string;
        status: string;
      }[];
      expect(suspended.map((row) => row.id)).toContain(organizationId);
      expect(new Set(suspended.map((row) => row.status))).toEqual(new Set(['SUSPENDED']));

      const active = (await list(op, '?status=ACTIVE&limit=100').expect(200)).body.data as {
        id: string;
        status: string;
      }[];
      expect(active.map((row) => row.id)).not.toContain(organizationId);
      expect(new Set(active.map((row) => row.status))).toEqual(new Set(['ACTIVE']));
    });

    it('rejects a bad page size, status or cursor', async () => {
      const op = await operator();
      for (const query of ['?limit=0', '?limit=101', '?status=DELETED', '?cursor=not-a-uuid']) {
        const response = await list(op, query);
        expect(response.status, query).toBe(400);
      }
    });
  });

  // ----------------------------------------------------------------------- status

  describe('PATCH /v1/admin/organizations/:id/status', () => {
    it('suspends: members lose the organization on their next request but keep their account', async () => {
      const op = await operator();
      const owner = await registerAccount(t, { organizationName: 'To Suspend' });
      const organizationId = await organizationOf(owner);
      await t.http.get('/v1/organization').set(authedHeader(owner)).expect(200);

      const response = await setStatus(op, organizationId, 'SUSPENDED').expect(200);
      expect(response.body).toMatchObject({
        id: organizationId,
        status: 'SUSPENDED',
        memberCount: 1,
      });

      const blocked = await t.http.get('/v1/organization').set(authedHeader(owner)).expect(403);
      expect(blocked.body.type).toBe(typeOf('no-active-organization'));
      await meRequest(t, owner.accessToken).expect(200);
      await loginRequest(t, owner.email, owner.password).expect(200);
    });

    it('reactivates: the same session works again without signing in', async () => {
      const op = await operator();
      const owner = await registerAccount(t, { organizationName: 'Suspend Then Restore' });
      const organizationId = await organizationOf(owner);

      await setStatus(op, organizationId, 'SUSPENDED').expect(200);
      await t.http.get('/v1/organization').set(authedHeader(owner)).expect(403);

      const response = await setStatus(op, organizationId, 'ACTIVE').expect(200);
      expect(response.body.status).toBe('ACTIVE');
      await t.http.get('/v1/organization').set(authedHeader(owner)).expect(200);
    });

    it('audits the change in the organization own log, with who and the before and after', async () => {
      const op = await operator();
      const owner = await registerAccount(t, { organizationName: 'Audited Lifecycle' });
      const organizationId = await organizationOf(owner);

      await setStatus(op, organizationId, 'SUSPENDED').expect(200);
      await setStatus(op, organizationId, 'ACTIVE').expect(200);

      // Its own administrators can see what happened once access is back.
      const log = await t.http
        .get('/v1/organization/audit-logs?actionPrefix=organizations.organization.status_changed')
        .set(authedHeader(owner))
        .expect(200);
      const entries = log.body.data as {
        action: string;
        actor: { userId: string } | null;
        targetId: string;
        metadata: Record<string, unknown>;
      }[];
      expect(entries).toHaveLength(2);
      expect(entries[0]).toMatchObject({
        action: 'organizations.organization.status_changed',
        actor: { userId: op.userId },
        targetId: organizationId,
        metadata: { from: 'SUSPENDED', to: 'ACTIVE', byPlatformAdministrator: true },
      });
      expect(entries[1]?.metadata).toMatchObject({ from: 'ACTIVE', to: 'SUSPENDED' });
    });

    it('is idempotent: asking for the current status writes and audits nothing', async () => {
      const op = await operator();
      const owner = await registerAccount(t, { organizationName: 'Idempotent Org' });
      const organizationId = await organizationOf(owner);

      await setStatus(op, organizationId, 'ACTIVE').expect(200);
      await setStatus(op, organizationId, 'SUSPENDED').expect(200);
      await setStatus(op, organizationId, 'SUSPENDED').expect(200);

      const entries = await t.prisma.auditLog.count({
        where: { action: 'organizations.organization.status_changed', targetId: organizationId },
      });
      expect(entries).toBe(1);
    });

    it('produces one write and one audit entry when operators race for the same status', async () => {
      const op = await operator();
      const owner = await registerAccount(t, { organizationName: 'Raced Org' });
      const organizationId = await organizationOf(owner);

      const results = await Promise.all(
        Array.from({ length: 8 }, () => setStatus(op, organizationId, 'SUSPENDED')),
      );
      expect(results.map((r) => r.status)).toEqual(Array(8).fill(200));

      const entries = await t.prisma.auditLog.count({
        where: { action: 'organizations.organization.status_changed', targetId: organizationId },
      });
      expect(entries).toBe(1);
    });

    it('answers 404 for an unknown organization and 400 for malformed input', async () => {
      const op = await operator();
      const missing = await setStatus(op, unknownId, 'SUSPENDED').expect(404);
      expect(missing.body.type).toBe(typeOf('not-found'));

      await t.http
        .patch('/v1/admin/organizations/not-a-uuid/status')
        .set(authedHeader(op))
        .send({ status: 'SUSPENDED' })
        .expect(400);
      await setStatus(op, unknownId, 'DELETED').expect(400);
      await t.http
        .patch(`/v1/admin/organizations/${unknownId}/status`)
        .set(authedHeader(op))
        .send({})
        .expect(400);
    });

    it('closes the organization management endpoints to its own administrator while suspended', async () => {
      const op = await operator();
      const owner = await registerAccount(t, { organizationName: 'Invites Closed' });
      const organizationId = await organizationOf(owner);
      await t.http.get('/v1/organization/invitations').set(authedHeader(owner)).expect(200);

      await setStatus(op, organizationId, 'SUSPENDED').expect(200);
      for (const path of ['/v1/organization/invitations', '/v1/organization/members']) {
        const response = await t.http.get(path).set(authedHeader(owner));
        expect(response.status, path).toBe(403);
      }
    });
  });

  // -------------------------------------------------------------------- MFA reset

  describe('POST /v1/admin/users/:id/mfa/reset', () => {
    it('removes the second factor completely and lets the user sign in with the password alone', async () => {
      const op = await operator();
      const user = await accountWithMfa();
      // Before: login is a challenge.
      const before = await loginRequest(t, user.email, user.password).expect(200);
      expect(before.body.status).toBe('MFA_REQUIRED');
      // Defense in depth: a leftover pending secret must not survive either.
      await t.prisma.user.update({
        where: { id: user.userId },
        data: { mfaPendingSecretEncrypted: 'v1.leftover.pending.secret' },
      });

      await resetMfa(op, user.userId).expect(204);

      expect(await mfaState(user.userId)).toEqual({
        mfaEnabledAt: null,
        mfaSecretEncrypted: null,
        mfaPendingSecretEncrypted: null,
        mfaLastUsedStep: null,
      });
      expect(await t.prisma.mfaRecoveryCode.count({ where: { userId: user.userId } })).toBe(0);

      const after = await loginRequest(t, user.email, user.password).expect(200);
      expect(after.body).toHaveProperty('accessToken');
      expect(after.body.status).not.toBe('MFA_REQUIRED');
    });

    it('revokes every session of the user, access and refresh', async () => {
      const op = await operator();
      const user = await accountWithMfa();
      // A second device, signed in through the full two-step flow.
      const challenge = await loginRequest(t, user.email, user.password).expect(200);
      const second = await t.http
        .post('/v1/auth/mfa/verify')
        .send({ mfaToken: challenge.body.mfaToken, code: await codeNow(user.secret) })
        .expect(200);
      const secondToken = second.body.accessToken as string;
      await meRequest(t, secondToken).expect(200);

      await resetMfa(op, user.userId).expect(204);

      for (const token of [user.accessToken, secondToken]) {
        const stale = await meRequest(t, token).expect(401);
        expect(stale.body.type).toBe(typeOf('session-inactive'));
      }
      await refreshRequest(t, user.refreshToken).expect(401);

      const sessions = await t.prisma.session.findMany({ where: { userId: user.userId } });
      expect(sessions.length).toBeGreaterThan(0);
      for (const session of sessions) {
        expect(session.revokedAt).not.toBeNull();
        expect(session.revokedReason).toBe('mfa_reset_by_admin');
      }
    });

    it('invalidates a sign-in that was halfway through its second step', async () => {
      const op = await operator();
      const user = await accountWithMfa();
      const challenge = await loginRequest(t, user.email, user.password).expect(200);

      await resetMfa(op, user.userId).expect(204);

      const response = await t.http
        .post('/v1/auth/mfa/verify')
        .send({ mfaToken: challenge.body.mfaToken, code: await codeNow(user.secret) })
        .expect(401);
      expect(response.body.type).toBe(typeOf('invalid-mfa-token'));
    });

    it('does not leave a usable recovery code behind', async () => {
      const op = await operator();
      const user = await accountWithMfa();
      const challenge = await loginRequest(t, user.email, user.password).expect(200);

      await resetMfa(op, user.userId).expect(204);

      const response = await t.http
        .post('/v1/auth/mfa/recovery')
        .send({ mfaToken: challenge.body.mfaToken, recoveryCode: user.recoveryCodes[0] })
        .expect(401);
      expect(response.body.type).toBe(typeOf('invalid-mfa-token'));
    });

    it('lets the user enroll again afterwards', async () => {
      const op = await operator();
      const user = await accountWithMfa();
      await resetMfa(op, user.userId).expect(204);

      const login = await loginRequest(t, user.email, user.password).expect(200);
      const fresh = { ...user, accessToken: login.body.accessToken as string };
      const setup = await t.http
        .post('/v1/auth/mfa/setup')
        .set(authedHeader(fresh))
        .send({ currentPassword: user.password })
        .expect(200);
      expect(setup.body.secret).not.toBe(user.secret);
      await t.http
        .post('/v1/auth/mfa/enable')
        .set(authedHeader(fresh))
        .send({ code: await codeNow(setup.body.secret as string) })
        .expect(200);
      expect((await mfaState(user.userId)).mfaEnabledAt).not.toBeNull();
    });

    it('records who did it and why in the audit log, outside the tenant logs', async () => {
      const op = await operator();
      const user = await accountWithMfa();
      await resetMfa(op, user.userId).expect(204);

      const entry = await t.prisma.auditLog.findFirstOrThrow({
        where: { action: 'identity.mfa.reset_by_admin', targetId: user.userId },
      });
      expect(entry).toMatchObject({
        actorUserId: op.userId,
        organizationId: null,
        targetType: 'user',
      });
      expect(entry.metadata).toMatchObject({ reason: REASON });
      expect((entry.metadata as { revokedSessions: number }).revokedSessions).toBeGreaterThan(0);

      // The user's own organization log does not carry operator notes about them.
      const relogin = await loginRequest(t, user.email, user.password).expect(200);
      const log = await t.http
        .get('/v1/organization/audit-logs?actionPrefix=identity.mfa')
        .set(authedHeader({ accessToken: relogin.body.accessToken as string }))
        .expect(200);
      const actions = (log.body.data as { action: string }[]).map((row) => row.action);
      expect(actions).not.toContain('identity.mfa.reset_by_admin');
    });

    it('emails the user once, without the operator reason or any token', async () => {
      const op = await operator();
      const user = await accountWithMfa();
      await resetMfa(op, user.userId).expect(204);
      await settle(t);

      const mails = outbox(t)
        .to(user.email)
        .filter((mail) => mail.subject === RESET_SUBJECT);
      expect(mails).toHaveLength(1);
      expect(mails[0]?.text).toContain('platform administrator');
      expect((mails[0]?.text ?? '') + (mails[0]?.html ?? '')).not.toContain(REASON);
      expect(mails[0]?.text).not.toMatch(/token=/);
    });

    it('refuses to let an operator reset their own MFA, changing nothing', async () => {
      const op = await accountWithMfa();
      await t.prisma.user.update({ where: { id: op.userId }, data: { isPlatformAdmin: true } });

      const response = await resetMfa(op, op.userId).expect(422);
      expect(response.body.type).toBe(typeOf('cannot-reset-own-mfa'));

      expect((await mfaState(op.userId)).mfaEnabledAt).not.toBeNull();
      expect(
        await t.prisma.mfaRecoveryCode.count({ where: { userId: op.userId } }),
      ).toBeGreaterThan(0);
      await meRequest(t, op.accessToken).expect(200);
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'identity.mfa.reset_by_admin', targetId: op.userId },
        }),
      ).toBe(0);
    });

    it('requires a real reason and changes nothing without one', async () => {
      const op = await operator();
      const user = await accountWithMfa();

      for (const body of [{}, { reason: '' }, { reason: 'short' }, { reason: 'a'.repeat(501) }]) {
        const response = await resetMfa(op, user.userId, body);
        expect(response.status, JSON.stringify(body).slice(0, 40)).toBe(400);
      }
      expect((await mfaState(user.userId)).mfaEnabledAt).not.toBeNull();
      await meRequest(t, user.accessToken).expect(200);
    });

    it('answers 404 for an unknown user and 409 for a user without MFA', async () => {
      const op = await operator();
      const missing = await resetMfa(op, unknownId).expect(404);
      expect(missing.body.type).toBe(typeOf('not-found'));

      const plain = await registerAccount(t);
      const plainId = await userIdOf(t, plain.email);
      const conflict = await resetMfa(op, plainId).expect(409);
      expect(conflict.body.type).toBe(typeOf('mfa-not-enabled'));
      // Nothing was revoked or audited for a user who had nothing to reset.
      await meRequest(t, plain.accessToken).expect(200);
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'identity.mfa.reset_by_admin', targetId: plainId },
        }),
      ).toBe(0);
    });

    it('lets exactly one of several simultaneous resets succeed', async () => {
      const op = await operator();
      const user = await accountWithMfa();

      const results = await Promise.all(Array.from({ length: 6 }, () => resetMfa(op, user.userId)));
      const statuses = results.map((r) => r.status).sort();
      expect(statuses).toEqual([204, 409, 409, 409, 409, 409]);

      expect(
        await t.prisma.auditLog.count({
          where: { action: 'identity.mfa.reset_by_admin', targetId: user.userId },
        }),
      ).toBe(1);
      await settle(t);
      expect(
        outbox(t)
          .to(user.email)
          .filter((mail) => mail.subject === RESET_SUBJECT),
      ).toHaveLength(1);
    });

    it('does not touch anyone else: other users keep their MFA and sessions', async () => {
      const op = await operator();
      const target = await accountWithMfa();
      const bystander = await accountWithMfa();

      await resetMfa(op, target.userId).expect(204);

      expect((await mfaState(bystander.userId)).mfaEnabledAt).not.toBeNull();
      await meRequest(t, bystander.accessToken).expect(200);
      await meRequest(t, op.accessToken).expect(200);
    });
  });
});
