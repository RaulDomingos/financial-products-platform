import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Test } from 'supertest';
import { authedHeader, meRequest, registerAccount, type Account } from './support/auth-helpers';
import { createOrgWithRoles, type OrgFixture } from './support/org-helpers';
import { listRoutes } from './support/routes';
import { createTestApp, type TestApp } from './support/test-app';

/**
 * Tenant isolation (ADR-005, criterion 1.11), driven by the route list.
 *
 * Every route that works on an organization's data (policy kind "permission")
 * MUST have a case below. A coverage test fails when the application has a
 * tenant route without one, so a module added later cannot ship without proving
 * that another organization's administrator cannot reach its data.
 *
 * Two shapes of attack, matching the two ways a tenant route can leak:
 *  - "scoped": the route takes no resource id, so the tenant comes from the
 *    caller. The attacker also supplies the victim's organization id in the
 *    query, body and a header, and must still only ever see or change their own.
 *  - "by-id": the route takes a resource id. Using the victim's real id must be
 *    indistinguishable from using an id that does not exist anywhere.
 *
 * In both shapes the victim's data must be byte-for-byte unchanged afterwards.
 */

interface Context {
  attacker: Account;
  attackerOrganizationId: string;
  victim: OrgFixture;
  victimInvitationId: string;
  victimInvitationEmail: string;
  victimAuditEntryId: string;
}

interface ScopedCase {
  kind: 'scoped';
  attack: (ctx: Context) => Test;
  /** Extra assertions about where the effect landed (always the attacker's own organization). */
  verify?: (ctx: Context, body: Record<string, unknown>) => Promise<void> | void;
}

interface ByIdCase {
  kind: 'by-id';
  /** The victim's real resource id. */
  target: (ctx: Context) => string;
  attack: (ctx: Context, id: string) => Test;
}

const UNKNOWN_ID = '0193f0a1-0000-7000-8000-000000000000';

describe('tenant isolation, driven by the route list', () => {
  let t: TestApp;
  let ctx: Context;

  beforeAll(async () => {
    t = await createTestApp();

    const victim = await createOrgWithRoles(t, 'Victim Org');
    const victimInvitationEmail = 'victim.invitee@tests.example';
    const invitation = await t.http
      .post('/v1/organization/invitations')
      .set(authedHeader(victim.byRole.ORG_ADMIN))
      .send({ email: victimInvitationEmail, role: 'VIEWER' })
      .expect(201);
    const log = await t.http
      .get('/v1/organization/audit-logs?limit=1')
      .set(authedHeader(victim.byRole.ORG_ADMIN))
      .expect(200);

    const attacker = await registerAccount(t, { organizationName: 'Attacker Org' });
    const attackerOrganizationId = (await meRequest(t, attacker.accessToken)).body
      .activeOrganization.organizationId as string;

    ctx = {
      attacker,
      attackerOrganizationId,
      victim,
      victimInvitationId: invitation.body.id as string,
      victimInvitationEmail,
      victimAuditEntryId: (log.body.data as { id: string }[])[0]?.id ?? '',
    };
    expect(ctx.victimAuditEntryId).not.toBe('');
  });
  afterAll(async () => {
    await t.close();
  });

  const victimId = () => ctx.victim.organizationId;
  const as = (c: Context) => authedHeader(c.attacker);

  /** Everything the attacker could try to smuggle in to retarget a request at the victim. */
  const foreign = (c: Context) => ({ organizationId: c.victim.organizationId });

  const CASES: Record<string, ScopedCase | ByIdCase> = {
    'GET /v1/organization': {
      kind: 'scoped',
      attack: (c) =>
        t.http
          .get(`/v1/organization?organizationId=${victimId()}`)
          .set(as(c))
          .set('X-Organization-Id', victimId()),
      verify: (c, body) => {
        expect(body.id).toBe(c.attackerOrganizationId);
      },
    },
    'PATCH /v1/organization': {
      kind: 'scoped',
      attack: (c) =>
        t.http
          .patch(`/v1/organization?organizationId=${victimId()}`)
          .set(as(c))
          .set('X-Organization-Id', victimId())
          .send({ name: 'Hijacked Name', id: victimId(), ...foreign(c) }),
      verify: async (c, body) => {
        expect(body.id).toBe(c.attackerOrganizationId);
        const own = await t.prisma.organization.findUniqueOrThrow({
          where: { id: c.attackerOrganizationId },
        });
        expect(own.name).toBe('Hijacked Name');
      },
    },
    'GET /v1/organization/members': {
      kind: 'scoped',
      attack: (c) =>
        t.http
          .get(`/v1/organization/members?organizationId=${victimId()}`)
          .set(as(c))
          .set('X-Organization-Id', victimId()),
    },
    'GET /v1/organization/audit-logs': {
      kind: 'scoped',
      // The cursor is an id from the victim's log: it must not become a window into it.
      attack: (c) =>
        t.http
          .get(
            `/v1/organization/audit-logs?cursor=${c.victimAuditEntryId}&organizationId=${victimId()}`,
          )
          .set(as(c))
          .set('X-Organization-Id', victimId()),
    },
    'GET /v1/organization/invitations': {
      kind: 'scoped',
      attack: (c) =>
        t.http
          .get(`/v1/organization/invitations?organizationId=${victimId()}`)
          .set(as(c))
          .set('X-Organization-Id', victimId()),
    },
    'POST /v1/organization/invitations': {
      kind: 'scoped',
      attack: (c) =>
        t.http
          .post(`/v1/organization/invitations?organizationId=${victimId()}`)
          .set(as(c))
          .set('X-Organization-Id', victimId())
          .send({ email: 'planted.by.attacker@tests.example', role: 'ORG_ADMIN', ...foreign(c) }),
      verify: async (c, body) => {
        const created = await t.prisma.invitation.findUniqueOrThrow({
          where: { id: body.id as string },
        });
        expect(created.organizationId).toBe(c.attackerOrganizationId);
      },
    },
    'PATCH /v1/organization/members/:userId/role': {
      kind: 'by-id',
      target: (c) => c.victim.byRole.FINANCIAL_ANALYST.userId,
      attack: (c, id) =>
        t.http
          .patch(`/v1/organization/members/${id}/role`)
          .set(as(c))
          .send({ role: 'VIEWER', ...foreign(c) }),
    },
    'DELETE /v1/organization/members/:userId': {
      kind: 'by-id',
      target: (c) => c.victim.byRole.PORTFOLIO_MANAGER.userId,
      attack: (c, id) =>
        t.http.delete(`/v1/organization/members/${id}?organizationId=${victimId()}`).set(as(c)),
    },
    'DELETE /v1/organization/invitations/:id': {
      kind: 'by-id',
      target: (c) => c.victimInvitationId,
      attack: (c, id) =>
        t.http.delete(`/v1/organization/invitations/${id}?organizationId=${victimId()}`).set(as(c)),
    },
  };

  /** An error response minus the two fields that are unique per request (the URL carries the id, plus the request id). */
  function comparable(response: { status: number; body: unknown }): unknown {
    const {
      instance: _instance,
      requestId: _requestId,
      ...rest
    } = response.body as Record<string, unknown>;
    return { status: response.status, body: rest };
  }

  /** Everything stored for an organization that an attack could change. */
  async function snapshot(organizationId: string): Promise<string> {
    const [organization, memberships, invitations, auditEntries, sessions] = await Promise.all([
      t.prisma.organization.findUniqueOrThrow({ where: { id: organizationId } }),
      t.prisma.membership.findMany({ where: { organizationId }, orderBy: { id: 'asc' } }),
      t.prisma.invitation.findMany({ where: { organizationId }, orderBy: { id: 'asc' } }),
      t.prisma.auditLog.count({ where: { organizationId } }),
      t.prisma.session.findMany({
        where: { activeOrganizationId: organizationId },
        orderBy: { id: 'asc' },
        select: { id: true, activeOrganizationId: true, revokedAt: true },
      }),
    ]);
    return JSON.stringify({ organization, memberships, invitations, auditEntries, sessions });
  }

  /** Strings that would prove the attacker saw the victim's data. */
  function victimMarkers(c: Context): string[] {
    return [
      c.victim.organizationId,
      'Victim Org',
      c.victimInvitationId,
      c.victimInvitationEmail,
      ...Object.values(c.victim.byRole).flatMap((member) => [member.userId, member.email]),
    ];
  }

  // -------------------------------------------------------------------- coverage

  describe('coverage', () => {
    it('has a case for every tenant route, and none for routes that no longer exist', () => {
      const tenantRoutes = listRoutes(t.app)
        .filter((route) => route.policy?.kind === 'permission')
        .map((route) => route.signature);
      expect(tenantRoutes.length).toBeGreaterThanOrEqual(9);

      const covered = Object.keys(CASES);
      expect(
        tenantRoutes.filter((signature) => !covered.includes(signature)),
        'tenant routes with no isolation case: add one to CASES',
      ).toEqual([]);
      expect(
        covered.filter((signature) => !tenantRoutes.includes(signature)),
        'isolation cases for routes that do not exist or are not tenant routes',
      ).toEqual([]);
    });

    it('detects a change to the victim and stays stable when nothing changes, so the assertions below mean something', async () => {
      const before = await snapshot(ctx.victim.organizationId);
      expect(await snapshot(ctx.victim.organizationId)).toBe(before);

      const where = {
        organizationId_userId: {
          organizationId: ctx.victim.organizationId,
          userId: ctx.victim.byRole.VIEWER.userId,
        },
      };
      await t.prisma.membership.update({ where, data: { role: 'PORTFOLIO_MANAGER' } });
      expect(await snapshot(ctx.victim.organizationId)).not.toBe(before);
      await t.prisma.membership.update({ where, data: { role: 'VIEWER' } });
    });
  });

  // --------------------------------------------------------------------- attacks

  describe.each(Object.entries(CASES))('%s', (signature, testCase) => {
    it('never reads or changes the other organization', async () => {
      const before = await snapshot(ctx.victim.organizationId);

      if (testCase.kind === 'scoped') {
        const response = await testCase.attack(ctx);
        expect(response.status, signature).toBeLessThan(300);
        // The attacker is an ORG_ADMIN of their own organization, so success is expected:
        // the point is WHICH organization it acted on.
        const text = JSON.stringify(response.body);
        for (const marker of victimMarkers(ctx)) {
          expect(text, `${signature} leaked ${marker}`).not.toContain(marker);
        }
        await testCase.verify?.(ctx, response.body as Record<string, unknown>);
      } else {
        const real = await testCase.attack(ctx, testCase.target(ctx));
        const missing = await testCase.attack(ctx, UNKNOWN_ID);

        expect(real.status, signature).toBe(404);
        // Existing in another organization must look exactly like not existing.
        expect(comparable(real)).toEqual(comparable(missing));
      }

      expect(await snapshot(ctx.victim.organizationId), `${signature} changed the victim`).toBe(
        before,
      );
    });
  });

  // ------------------------------------------------------------- the other way round

  describe('the victim side is protected symmetrically', () => {
    it('does not let the victim administrator touch the attacker organization either', async () => {
      const admin = ctx.victim.byRole.ORG_ADMIN;
      const before = await snapshot(ctx.attackerOrganizationId);

      const attackerUser = await t.prisma.user.findUniqueOrThrow({
        where: { email: ctx.attacker.email },
      });
      const role = await t.http
        .patch(`/v1/organization/members/${attackerUser.id}/role`)
        .set(authedHeader(admin))
        .send({ role: 'VIEWER' })
        .expect(404);
      const removal = await t.http
        .delete(`/v1/organization/members/${attackerUser.id}`)
        .set(authedHeader(admin))
        .expect(404);
      expect(role.body.type).toBe('https://errors.fpp.dev/not-found');
      expect(removal.body.type).toBe('https://errors.fpp.dev/not-found');

      expect(await snapshot(ctx.attackerOrganizationId)).toBe(before);
    });
  });
});
