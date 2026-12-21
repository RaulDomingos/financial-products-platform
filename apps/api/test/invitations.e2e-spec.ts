import { ORGANIZATION_ROLES } from '@fpp/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PasswordHasher } from '../src/common/crypto/password-hasher';
import { hashToken } from '../src/common/crypto/tokens';
import { Clock, DAY, FixedClock, HOUR, MINUTE, SECOND } from '../src/common/time/clock';
import { Mailer, type MailMessage } from '../src/infrastructure/mail/mailer';
import {
  PASSWORD,
  authedHeader,
  invitationEmailsTo,
  loginRequest,
  meRequest,
  refreshSetCookie,
  registerAccount,
  settle,
  tokenFromLink,
  uniqueEmail,
} from './support/auth-helpers';
import { createOrgWithRoles, type OrgFixture } from './support/org-helpers';
import { createTestApp, type TestApp } from './support/test-app';

type Actor = OrgFixture['byRole']['ORG_ADMIN'];
type Bearer = { accessToken: string };

const NEW_PASSWORD = 'a brand new invitation passphrase 42';
const INVALID = 'https://errors.fpp.dev/invalid-invitation';

describe('organization invitations', () => {
  let t: TestApp;
  let fx: OrgFixture;
  let other: OrgFixture;
  const clock = new FixedClock(new Date());

  beforeAll(async () => {
    // A high cap, so the many invitations this suite sends are not throttled; the cap has its own tests.
    t = await createTestApp({
      env: { INVITATION_RATE_LIMIT_PER_HOUR: '1000' },
      override: (builder) => builder.overrideProvider(Clock).useValue(clock),
    });
    fx = await createOrgWithRoles(t, 'Invitation Fixture');
    other = await createOrgWithRoles(t, 'Other Inviter');
  });
  afterAll(async () => {
    await t.close();
  });

  const admin = (): Actor => fx.byRole.ORG_ADMIN;

  const invite = (app: TestApp, actor: Bearer, email: string, role = 'VIEWER') =>
    app.http.post('/v1/organization/invitations').set(authedHeader(actor)).send({ email, role });
  const listInvitations = (actor: Bearer) =>
    t.http.get('/v1/organization/invitations').set(authedHeader(actor));
  const revokeInvitation = (actor: Bearer, id: string) =>
    t.http.delete(`/v1/organization/invitations/${id}`).set(authedHeader(actor));
  const preview = (token: string) => t.http.get(`/v1/invitations/preview?token=${token}`);
  const accept = (body: object) => t.http.post('/v1/invitations/accept').send(body);
  const problemCore = (body: Record<string, unknown>) => ({
    type: body.type,
    title: body.title,
    status: body.status,
    detail: body.detail,
  });

  /** Invites an address as `actor` and returns the invitation and the token from the email. */
  async function inviteWithToken(email = uniqueEmail('invitee'), role = 'VIEWER', actor = admin()) {
    const response = await invite(t, actor, email, role).expect(201);
    await settle(t);
    const token = tokenFromLink(invitationEmailsTo(t, email).at(-1));
    return { email, token, invitation: response.body as { id: string; status: string } };
  }

  const acceptNew = (token: string, overrides: object = {}) =>
    accept({ token, displayName: 'Nina Newcomer', password: NEW_PASSWORD, ...overrides });

  // ------------------------------------------------------------------- creating

  describe('POST /v1/organization/invitations', () => {
    it('creates a pending invitation, emails the link and never returns the token', async () => {
      const email = uniqueEmail('Mixed.Case').toUpperCase();
      const response = await invite(t, admin(), email, 'FINANCIAL_ANALYST').expect(201);
      await settle(t);

      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body).toEqual({
        id: expect.any(String),
        email: email.toLowerCase(),
        role: 'FINANCIAL_ANALYST',
        status: 'PENDING',
        invitedBy: { userId: admin().userId, displayName: 'Test User' },
        expiresAt: new Date(clock.now().getTime() + 7 * DAY).toISOString(),
        createdAt: clock.now().toISOString(),
      });

      const mails = invitationEmailsTo(t, email.toLowerCase());
      expect(mails).toHaveLength(1);
      const token = tokenFromLink(mails[0]);
      expect(mails[0]?.text).toContain(`http://localhost:3000/invitations/accept?token=${token}`);
      expect(mails[0]?.subject).toBe('Test User invited you to Invitation Fixture');
      expect(mails[0]?.text).toContain('Financial Analyst');
      expect(JSON.stringify(response.body)).not.toContain(token);

      const stored = await t.prisma.invitation.findUniqueOrThrow({
        where: { id: (response.body as { id: string }).id },
      });
      expect(stored.tokenHash).toBe(hashToken(token));
      expect(stored.tokenHash).not.toBe(token);
      expect(stored).toMatchObject({
        acceptedAt: null,
        revokedAt: null,
        invitedById: admin().userId,
      });
    });

    it('audits the creation with the invited address and role', async () => {
      const email = uniqueEmail('audited');
      const { invitation } = await inviteWithToken(email, 'PORTFOLIO_MANAGER');

      const entry = await t.prisma.auditLog.findFirstOrThrow({
        where: { action: 'organizations.invitation.created', targetId: invitation.id },
      });
      expect(entry).toMatchObject({
        actorUserId: admin().userId,
        organizationId: fx.organizationId,
      });
      expect(entry.metadata).toEqual({
        invitedEmail: email,
        role: 'PORTFOLIO_MANAGER',
        supersededInvitations: 0,
      });
    });

    it.each(ORGANIZATION_ROLES.filter((role) => role !== 'ORG_ADMIN'))(
      'is refused to a %s, for every invitation endpoint',
      async (role) => {
        const actor = fx.byRole[role];
        await invite(t, actor, uniqueEmail('nope')).expect(403);
        await listInvitations(actor).expect(403);
        await revokeInvitation(actor, '0193f0a1-0000-7000-8000-000000000000').expect(403);
      },
    );

    it('refuses to invite someone who is already a member, whatever the case', async () => {
      const response = await invite(t, admin(), fx.byRole.VIEWER.email.toUpperCase()).expect(409);
      expect(response.body.type).toBe('https://errors.fpp.dev/already-a-member');
    });

    it('rejects a malformed email and an unknown role', async () => {
      await invite(t, admin(), 'not-an-email').expect(400);
      await invite(t, admin(), uniqueEmail('role'), 'PLATFORM_ADMIN').expect(400);
      await invite(t, admin(), uniqueEmail('role'), 'SUPERUSER').expect(400);
    });

    it('replaces a pending invitation to the same address, so only the newest link works', async () => {
      const email = uniqueEmail('resend');
      const first = await inviteWithToken(email, 'VIEWER');
      const second = await inviteWithToken(email, 'PRODUCT_MANAGER');

      await preview(first.token).expect(404);
      const live = await preview(second.token).expect(200);
      expect(live.body.role).toBe('PRODUCT_MANAGER');

      const rows = await t.prisma.invitation.findMany({
        where: { organizationId: fx.organizationId, email },
      });
      expect(rows.filter((row) => row.revokedAt === null && row.acceptedAt === null)).toHaveLength(
        1,
      );
      const entry = await t.prisma.auditLog.findFirstOrThrow({
        where: { action: 'organizations.invitation.created', targetId: second.invitation.id },
      });
      expect(entry.metadata).toMatchObject({ supersededInvitations: 1 });
    });

    it('lets an invitation to an address whose previous invitation expired be sent again', async () => {
      const email = uniqueEmail('expired-then-again');
      const first = await inviteWithToken(email);
      await t.prisma.invitation.update({
        where: { id: first.invitation.id },
        data: { expiresAt: new Date(clock.now().getTime() - SECOND) },
      });

      const second = await inviteWithToken(email);

      await preview(first.token).expect(404);
      await preview(second.token).expect(200);
    });

    it('answers before the email is delivered and survives a mail outage', async () => {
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
        const owner = await registerAccount(slow, { organizationName: 'Slow Mail Org' });
        const response = await slow.http
          .post('/v1/organization/invitations')
          .set(authedHeader(owner))
          .send({ email: uniqueEmail('slow'), role: 'VIEWER' });
        expect(response.status).toBe(201);
        expect(delivered).toHaveLength(0); // the request finished while delivery was still blocked
        release();
        await settle(slow);
        expect(delivered).toHaveLength(1);
      } finally {
        release();
        await slow.close();
      }

      const broken = await createTestApp({
        override: (builder) =>
          builder.overrideProvider(Mailer).useValue({
            send: () => Promise.reject(new Error('smtp down')),
          }),
      });
      try {
        const owner = await registerAccount(broken, { organizationName: 'Broken Mail Org' });
        const response = await broken.http
          .post('/v1/organization/invitations')
          .set(authedHeader(owner))
          .send({ email: uniqueEmail('outage'), role: 'VIEWER' });
        await settle(broken);
        expect(response.status).toBe(201);
        expect(await broken.prisma.invitation.count()).toBe(1);
      } finally {
        await broken.close();
      }
    });
  });

  describe('the hourly cap', () => {
    it('allows only the configured number per organization per hour, counting re-sends', async () => {
      const capClock = new FixedClock(new Date());
      const capped = await createTestApp({
        env: { INVITATION_RATE_LIMIT_PER_HOUR: '3' },
        override: (builder) => builder.overrideProvider(Clock).useValue(capClock),
      });
      try {
        const owner = await registerAccount(capped, { organizationName: 'Capped Org' });
        const same = uniqueEmail('same');
        await invite(capped, owner, uniqueEmail('a')).expect(201);
        await invite(capped, owner, same).expect(201);
        await invite(capped, owner, same).expect(201); // a re-send is an email too

        const limited = await invite(capped, owner, uniqueEmail('b')).expect(429);
        expect(limited.body.type).toBe('https://errors.fpp.dev/invitation-limit');

        capClock.advance(HOUR + SECOND);
        const fresh = await loginRequest(capped, owner.email, owner.password).expect(200);
        await invite(
          capped,
          { ...owner, accessToken: fresh.body.accessToken as string },
          uniqueEmail('c'),
        ).expect(201);
      } finally {
        await capped.close();
      }
    });

    it('is counted per organization, not globally', async () => {
      const capped = await createTestApp({ env: { INVITATION_RATE_LIMIT_PER_HOUR: '1' } });
      try {
        const first = await registerAccount(capped, { organizationName: 'Cap One' });
        const second = await registerAccount(capped, { organizationName: 'Cap Two' });
        await invite(capped, first, uniqueEmail('x')).expect(201);
        await invite(capped, first, uniqueEmail('y')).expect(429);
        await invite(capped, second, uniqueEmail('z')).expect(201);
      } finally {
        await capped.close();
      }
    });
  });

  // ------------------------------------------------------------ listing, revoking

  describe('GET and DELETE /v1/organization/invitations', () => {
    it('lists the organization invitations with their current status, and no other organization', async () => {
      const group = await createOrgWithRoles(t, 'Status Org');
      const owner = group.byRole.ORG_ADMIN;
      const pending = await inviteWithToken(uniqueEmail('p'), 'VIEWER', owner);
      const revoked = await inviteWithToken(uniqueEmail('r'), 'VIEWER', owner);
      const accepted = await inviteWithToken(uniqueEmail('a'), 'VIEWER', owner);
      const expired = await inviteWithToken(uniqueEmail('e'), 'VIEWER', owner);
      await revokeInvitation(owner, revoked.invitation.id).expect(204);
      await acceptNew(accepted.token).expect(204);
      await t.prisma.invitation.update({
        where: { id: expired.invitation.id },
        data: { expiresAt: new Date(clock.now().getTime() - SECOND) },
      });
      await inviteWithToken(uniqueEmail('elsewhere'), 'VIEWER', other.byRole.ORG_ADMIN);

      const response = await listInvitations(owner).expect(200);

      const rows = response.body as { id: string; status: string }[];
      expect(Object.fromEntries(rows.map((row) => [row.id, row.status]))).toEqual({
        [pending.invitation.id]: 'PENDING',
        [revoked.invitation.id]: 'REVOKED',
        [accepted.invitation.id]: 'ACCEPTED',
        [expired.invitation.id]: 'EXPIRED',
      });
      expect(JSON.stringify(rows)).not.toMatch(/tokenHash|token=/);
    });

    it('revokes a pending invitation: the link stops working and the revocation is audited', async () => {
      const { token, invitation } = await inviteWithToken();

      await revokeInvitation(admin(), invitation.id).expect(204);

      await preview(token).expect(404);
      await acceptNew(token).expect(404);
      const entry = await t.prisma.auditLog.findFirstOrThrow({
        where: { action: 'organizations.invitation.revoked', targetId: invitation.id },
      });
      expect(entry.actorUserId).toBe(admin().userId);
    });

    it("answers the same 404 for another organization's invitation and for one that does not exist", async () => {
      const foreign = await inviteWithToken(
        uniqueEmail('foreign'),
        'VIEWER',
        other.byRole.ORG_ADMIN,
      );

      const outsider = await revokeInvitation(admin(), foreign.invitation.id).expect(404);
      const unknown = await revokeInvitation(
        admin(),
        '0193f0a1-0000-7000-8000-000000000000',
      ).expect(404);

      expect(problemCore(outsider.body as Record<string, unknown>)).toEqual(
        problemCore(unknown.body as Record<string, unknown>),
      );
      await preview(foreign.token).expect(200); // untouched
    });

    it('refuses to revoke an invitation that was already accepted or revoked, but cleans up an expired one', async () => {
      const accepted = await inviteWithToken();
      await acceptNew(accepted.token).expect(204);
      const revoked = await inviteWithToken();
      await revokeInvitation(admin(), revoked.invitation.id).expect(204);
      const expired = await inviteWithToken();
      await t.prisma.invitation.update({
        where: { id: expired.invitation.id },
        data: { expiresAt: new Date(clock.now().getTime() - SECOND) },
      });

      const first = await revokeInvitation(admin(), accepted.invitation.id).expect(409);
      expect(first.body.type).toBe('https://errors.fpp.dev/invitation-not-pending');
      await revokeInvitation(admin(), revoked.invitation.id).expect(409);
      await revokeInvitation(admin(), expired.invitation.id).expect(204);
    });

    it('rejects a malformed invitation id', async () => {
      await revokeInvitation(admin(), 'not-a-uuid').expect(400);
    });
  });

  // ----------------------------------------------------------------------- preview

  describe('GET /v1/invitations/preview', () => {
    it('tells the invitee what is on offer and whether they already have an account', async () => {
      const fresh = await inviteWithToken(uniqueEmail('fresh'), 'PRODUCT_MANAGER');
      const known = await registerAccount(t);
      const existing = await inviteWithToken(known.email, 'VIEWER');

      const first = await preview(fresh.token).expect(200);
      expect(first.headers['cache-control']).toBe('no-store');
      expect(first.body).toEqual({
        organizationName: 'Invitation Fixture',
        email: fresh.email,
        role: 'PRODUCT_MANAGER',
        expiresAt: new Date(clock.now().getTime() + 7 * DAY).toISOString(),
        accountExists: false,
      });
      expect((await preview(existing.token).expect(200)).body.accountExists).toBe(true);
    });

    it('answers every unusable link identically: unknown, revoked, expired, accepted, suspended', async () => {
      const revoked = await inviteWithToken();
      await revokeInvitation(admin(), revoked.invitation.id).expect(204);
      const expired = await inviteWithToken();
      await t.prisma.invitation.update({
        where: { id: expired.invitation.id },
        data: { expiresAt: new Date(clock.now().getTime() - SECOND) },
      });
      const accepted = await inviteWithToken();
      await acceptNew(accepted.token).expect(204);
      const group = await createOrgWithRoles(t, 'Frozen Org');
      const suspended = await inviteWithToken(
        uniqueEmail('frozen'),
        'VIEWER',
        group.byRole.ORG_ADMIN,
      );
      await t.prisma.organization.update({
        where: { id: group.organizationId },
        data: { status: 'SUSPENDED' },
      });

      const tokens = [
        'A'.repeat(43),
        revoked.token,
        expired.token,
        accepted.token,
        suspended.token,
      ];
      const answers = await Promise.all(
        tokens.map(async (token) =>
          problemCore((await preview(token).expect(404)).body as Record<string, unknown>),
        ),
      );

      for (const answer of answers) expect(answer).toEqual(answers[0]);
      expect(answers[0]?.type).toBe(INVALID);
    });

    it('rejects a malformed token before touching the database', async () => {
      await preview("x'; DROP TABLE invitations;--").expect(400);
      await preview('short').expect(400);
    });
  });

  // ----------------------------------------------------------------- new accounts

  describe('POST /v1/invitations/accept: a new account', () => {
    it('creates the account and the membership, consumes the invitation and signs nobody in', async () => {
      const { email, token, invitation } = await inviteWithToken(
        uniqueEmail('newbie'),
        'PORTFOLIO_MANAGER',
      );
      const sessionsBefore = await t.prisma.session.count();

      const response = await acceptNew(token).expect(204);

      expect(response.text).toBe('');
      expect(refreshSetCookie(response)).toBeUndefined();
      expect(await t.prisma.session.count()).toBe(sessionsBefore);

      const user = await t.prisma.user.findUniqueOrThrow({ where: { email } });
      expect(user).toMatchObject({ displayName: 'Nina Newcomer', status: 'ACTIVE' });
      expect(user.passwordHash).toMatch(/^\$argon2id\$/);
      const membership = await t.prisma.membership.findFirstOrThrow({
        where: { userId: user.id, organizationId: fx.organizationId },
      });
      expect(membership.role).toBe('PORTFOLIO_MANAGER');
      const stored = await t.prisma.invitation.findUniqueOrThrow({ where: { id: invitation.id } });
      expect(stored).toMatchObject({ acceptedById: user.id });
      expect(stored.acceptedAt).not.toBeNull();

      const audits = await t.prisma.auditLog.findMany({
        where: { actorUserId: user.id },
        select: { action: true, metadata: true },
      });
      expect(audits.map((entry) => entry.action).sort()).toEqual([
        'identity.user.registered',
        'organizations.invitation.accepted',
      ]);

      const login = await loginRequest(t, email, NEW_PASSWORD).expect(200);
      const me = await meRequest(t, login.body.accessToken as string).expect(200);
      expect(me.body.activeOrganization).toMatchObject({
        organizationName: 'Invitation Fixture',
        role: 'PORTFOLIO_MANAGER',
      });
    });

    it('cannot be used to pick a different email or a higher role than the invitation carries', async () => {
      const { email, token } = await inviteWithToken(uniqueEmail('fixed'), 'VIEWER');
      const wanted = uniqueEmail('wanted');

      await acceptNew(token, { email: wanted, role: 'ORG_ADMIN' }).expect(204);

      expect(await t.prisma.user.findUnique({ where: { email: wanted } })).toBeNull();
      const user = await t.prisma.user.findUniqueOrThrow({ where: { email } });
      const membership = await t.prisma.membership.findFirstOrThrow({
        where: { userId: user.id, organizationId: fx.organizationId },
      });
      expect(membership.role).toBe('VIEWER');
    });

    it('needs a display name and a password that meets the policy, without consuming the link', async () => {
      const { token } = await inviteWithToken();

      const noName = await accept({ token, password: NEW_PASSWORD }).expect(400);
      expect((noName.body.errors as { path: string }[]).map((e) => e.path)).toContain(
        'displayName',
      );
      const weak = await acceptNew(token, { password: 'short' }).expect(400);
      expect((weak.body.errors as { path: string }[]).map((e) => e.path)).toContain('password');
      await preview(token).expect(200);

      await acceptNew(token).expect(204);
    });

    it('works only once', async () => {
      const { token } = await inviteWithToken();
      await acceptNew(token).expect(204);

      const replay = await acceptNew(token, { displayName: 'Someone Else' }).expect(404);

      expect(replay.body.type).toBe(INVALID);
    });

    it('expires exactly at the expiry instant', async () => {
      const early = await inviteWithToken();
      const late = await inviteWithToken();
      for (const entry of [early, late]) {
        await t.prisma.invitation.update({
          where: { id: entry.invitation.id },
          data: { expiresAt: new Date(clock.now().getTime() + MINUTE) },
        });
      }

      clock.advance(MINUTE - SECOND);
      await acceptNew(early.token).expect(204);
      clock.advance(SECOND);
      await acceptNew(late.token).expect(404);
    });

    it('is refused for a suspended organization and after a revocation made since the preview', async () => {
      const group = await createOrgWithRoles(t, 'Suspended Later');
      const open = await inviteWithToken(uniqueEmail('open'), 'VIEWER', group.byRole.ORG_ADMIN);
      await preview(open.token).expect(200);
      await t.prisma.organization.update({
        where: { id: group.organizationId },
        data: { status: 'SUSPENDED' },
      });
      await acceptNew(open.token).expect(404);

      const late = await inviteWithToken();
      await preview(late.token).expect(200);
      await revokeInvitation(admin(), late.invitation.id).expect(204);
      await acceptNew(late.token).expect(404);
    });

    it('lets exactly one of two acceptances that are in flight together create the account', async () => {
      const { email, token } = await inviteWithToken(uniqueEmail('race-new'));
      const restore = holdBoth(t.app.get(PasswordHasher), 'hash');
      let results;
      try {
        results = await Promise.all([acceptNew(token), acceptNew(token)]);
      } finally {
        restore();
      }

      expect(results.map((r) => r.status).sort()).toEqual([204, 404]);
      expect(await t.prisma.user.count({ where: { email } })).toBe(1);
      const user = await t.prisma.user.findUniqueOrThrow({ where: { email } });
      expect(
        await t.prisma.membership.count({
          where: { userId: user.id, organizationId: fx.organizationId },
        }),
      ).toBe(1);
    });
  });

  // -------------------------------------------------------------- existing accounts

  describe('POST /v1/invitations/accept: an existing account', () => {
    async function inviteExisting(role = 'PRODUCT_MANAGER') {
      const account = await registerAccount(t, { organizationName: `Home of ${uniqueEmail('h')}` });
      const { token, invitation } = await inviteWithToken(account.email, role);
      const user = await t.prisma.user.findUniqueOrThrow({ where: { email: account.email } });
      return { account, token, invitation, user };
    }

    it('confirms the password, adds the membership and signs nobody in', async () => {
      const { account, token, user } = await inviteExisting('PRODUCT_MANAGER');
      const sessionsBefore = await t.prisma.session.count({ where: { userId: user.id } });

      const response = await accept({ token, password: account.password }).expect(204);

      expect(refreshSetCookie(response)).toBeUndefined();
      expect(await t.prisma.session.count({ where: { userId: user.id } })).toBe(sessionsBefore);
      const membership = await t.prisma.membership.findFirstOrThrow({
        where: { userId: user.id, organizationId: fx.organizationId },
      });
      expect(membership.role).toBe('PRODUCT_MANAGER');

      const switched = await t.http
        .post('/v1/auth/switch-organization')
        .set(authedHeader(account))
        .send({ organizationId: fx.organizationId })
        .expect(200);
      expect(switched.body.activeOrganization.role).toBe('PRODUCT_MANAGER');
    });

    it('rejects a wrong password, counting it toward the same lockout as login', async () => {
      const { account, token, invitation, user } = await inviteExisting();

      const wrong = await accept({ token, password: 'not the password' }).expect(401);

      expect(wrong.body.type).toBe('https://errors.fpp.dev/invalid-credentials');
      expect(
        (await t.prisma.user.findUniqueOrThrow({ where: { id: user.id } })).failedLoginAttempts,
      ).toBe(1);
      expect(
        await t.prisma.membership.count({
          where: { userId: user.id, organizationId: fx.organizationId },
        }),
      ).toBe(0);
      const stored = await t.prisma.invitation.findUniqueOrThrow({ where: { id: invitation.id } });
      expect(stored.acceptedAt).toBeNull();
      const audit = await t.prisma.auditLog.findFirstOrThrow({
        where: { action: 'identity.reauth.failed', actorUserId: user.id },
      });
      expect(audit.metadata).toMatchObject({ purpose: 'invitation_accept', factor: 'password' });

      for (let i = 0; i < 4; i++) await accept({ token, password: `wrong-guess-${i}` }).expect(401);
      const locked = await accept({ token, password: account.password }).expect(429);
      expect(locked.body.type).toBe('https://errors.fpp.dev/account-locked');
    });

    it('refuses when the account joined the organization after the invitation was sent, keeping the link', async () => {
      const { account, token, invitation, user } = await inviteExisting();
      await t.prisma.membership.create({
        data: { organizationId: fx.organizationId, userId: user.id, role: 'VIEWER' },
      });

      const response = await accept({ token, password: account.password }).expect(409);

      expect(response.body.type).toBe('https://errors.fpp.dev/already-a-member');
      expect(
        (await t.prisma.invitation.findUniqueOrThrow({ where: { id: invitation.id } })).acceptedAt,
      ).toBeNull();
    });

    it('treats a disabled account like any other unusable invitation', async () => {
      const { account, token, user } = await inviteExisting();
      await t.prisma.user.update({ where: { id: user.id }, data: { status: 'DISABLED' } });

      const response = await accept({ token, password: account.password }).expect(404);

      expect(response.body.type).toBe(INVALID);
    });

    it('never bypasses the second factor of an existing account', async () => {
      const { account, token, user } = await inviteExisting();
      await t.prisma.user.update({ where: { id: user.id }, data: { mfaEnabledAt: clock.now() } });

      await accept({ token, password: account.password }).expect(204);

      const login = await loginRequest(t, account.email, account.password).expect(200);
      expect(login.body.status).toBe('MFA_REQUIRED');
    });

    it('lets exactly one of two acceptances that are in flight together add the membership', async () => {
      const { account, token, user } = await inviteExisting();
      const restore = holdBoth(t.app.get(PasswordHasher), 'verify');
      let results;
      try {
        results = await Promise.all([
          accept({ token, password: account.password }),
          accept({ token, password: account.password }),
        ]);
      } finally {
        restore();
      }

      // One winner. The barrier holds both requests only until the password is checked; after
      // that their timing is free. A loser that reaches the claim first is told the invitation
      // was consumed (404); one that looks for the membership after the winner committed is told
      // the user is already a member (409). Both are correct, and either way exactly one
      // membership exists.
      const statuses = results.map((r) => r.status).sort();
      expect(statuses[0]).toBe(204);
      expect([404, 409]).toContain(statuses[1]);
      expect(
        await t.prisma.membership.count({
          where: { userId: user.id, organizationId: fx.organizationId },
        }),
      ).toBe(1);
    });
  });

  // -------------------------------------------------------------- public rate limit

  describe('rate limiting', () => {
    it('applies the strict credential budget to the public invitation endpoints', async () => {
      const limited = await createTestApp({ env: { AUTH_RATE_LIMIT_PER_MINUTE: '2' } });
      try {
        const token = 'A'.repeat(43);
        await limited.http.get(`/v1/invitations/preview?token=${token}`).expect(404);
        await limited.http
          .post('/v1/invitations/accept')
          .send({ token, password: PASSWORD })
          .expect(404);
        await limited.http.get(`/v1/invitations/preview?token=${token}`).expect(429);
      } finally {
        await limited.close();
      }
    });
  });
});

/**
 * Holds every call to `method` until two have arrived (or a short timeout passes), so both
 * simultaneous requests are inside the window before the transaction that must serialize them.
 */
function holdBoth<T extends object>(target: T, method: 'hash' | 'verify'): () => void {
  const original = (target as Record<string, (...args: unknown[]) => unknown>)[method] as (
    ...args: unknown[]
  ) => unknown;
  let arrived = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const spy = vi
    .spyOn(target as Record<string, (...args: unknown[]) => unknown>, method)
    .mockImplementation(async (...args: unknown[]) => {
      arrived += 1;
      if (arrived === 2) release();
      await Promise.race([gate, new Promise((resolve) => setTimeout(resolve, 750))]);
      return original.apply(target, args);
    });
  return () => spy.mockRestore();
}
