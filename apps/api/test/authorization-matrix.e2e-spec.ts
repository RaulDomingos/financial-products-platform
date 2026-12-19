import {
  ORGANIZATION_ROLES,
  roleHasPermission,
  type OrganizationRole,
  type Permission,
} from '@fpp/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Test } from 'supertest';
import { authedHeader, meRequest, registerAccount } from './support/auth-helpers';
import { addMember, createOrgWithRoles, type OrgFixture } from './support/org-helpers';
import { createTestApp, type TestApp } from './support/test-app';

type Actor = OrgFixture['byRole']['ORG_ADMIN'];

interface Endpoint {
  name: string;
  permission: Permission;
  /** Status a permitted caller gets. Mutating endpoints are aimed at a nonexistent member or a no-op, so the matrix is repeatable. */
  allowed: number;
  call: (actor: Actor) => Test;
}

const unknownId = '0193f0a1-0000-7000-8000-000000000000';

/**
 * Written by hand, NOT derived from the contract, so a mistake in the shared
 * permission matrix cannot silently make this test agree with it.
 */
const EXPECTED_ALLOWED: Record<OrganizationRole, string[]> = {
  ORG_ADMIN: [
    'GET /organization',
    'PATCH /organization',
    'GET /organization/members',
    'PATCH /organization/members/:id/role',
    'DELETE /organization/members/:id',
    'GET /organization/audit-logs',
    'POST /organization/invitations',
    'GET /organization/invitations',
    'DELETE /organization/invitations/:id',
  ],
  PRODUCT_MANAGER: ['GET /organization', 'GET /organization/members'],
  FINANCIAL_ANALYST: ['GET /organization', 'GET /organization/members'],
  PORTFOLIO_MANAGER: ['GET /organization', 'GET /organization/members'],
  VIEWER: ['GET /organization', 'GET /organization/members'],
};

describe('authorization: role by endpoint matrix and tenant isolation', () => {
  let t: TestApp;
  let fx: OrgFixture;
  let other: OrgFixture;
  let endpoints: Endpoint[];

  beforeAll(async () => {
    t = await createTestApp();
    fx = await createOrgWithRoles(t, 'Matrix Org');
    other = await createOrgWithRoles(t, 'Other Org');

    const as = (actor: Actor) => authedHeader(actor);
    endpoints = [
      {
        name: 'GET /organization',
        permission: 'organization:read',
        allowed: 200,
        call: (a) => t.http.get('/v1/organization').set(as(a)),
      },
      {
        name: 'PATCH /organization',
        permission: 'organization:update',
        allowed: 200,
        call: (a) => t.http.patch('/v1/organization').set(as(a)).send({ name: 'Matrix Org' }),
      },
      {
        name: 'GET /organization/members',
        permission: 'members:read',
        allowed: 200,
        call: (a) => t.http.get('/v1/organization/members').set(as(a)),
      },
      {
        name: 'PATCH /organization/members/:id/role',
        permission: 'members:manage',
        allowed: 404,
        call: (a) =>
          t.http
            .patch(`/v1/organization/members/${unknownId}/role`)
            .set(as(a))
            .send({ role: 'VIEWER' }),
      },
      {
        name: 'DELETE /organization/members/:id',
        permission: 'members:manage',
        allowed: 404,
        call: (a) => t.http.delete(`/v1/organization/members/${unknownId}`).set(as(a)),
      },
      {
        name: 'GET /organization/audit-logs',
        permission: 'audit:read',
        allowed: 200,
        call: (a) => t.http.get('/v1/organization/audit-logs').set(as(a)),
      },
      {
        name: 'POST /organization/invitations',
        permission: 'members:manage',
        // Inviting an existing member is refused with 409 and changes nothing, so the matrix stays repeatable.
        allowed: 409,
        call: (a) =>
          t.http
            .post('/v1/organization/invitations')
            .set(as(a))
            .send({ email: fx.byRole.ORG_ADMIN.email, role: 'VIEWER' }),
      },
      {
        name: 'GET /organization/invitations',
        permission: 'members:manage',
        allowed: 200,
        call: (a) => t.http.get('/v1/organization/invitations').set(as(a)),
      },
      {
        name: 'DELETE /organization/invitations/:id',
        permission: 'members:manage',
        allowed: 404,
        call: (a) => t.http.delete(`/v1/organization/invitations/${unknownId}`).set(as(a)),
      },
    ];
  });
  afterAll(async () => {
    await t.close();
  });

  describe('every role against every organization endpoint', () => {
    it.each(ORGANIZATION_ROLES)('%s gets exactly the access it should', async (role) => {
      const actor = fx.byRole[role];
      const observed: Record<string, number> = {};
      for (const endpoint of endpoints) {
        observed[endpoint.name] = (await endpoint.call(actor)).status;
      }

      const allowedNow = endpoints.filter((e) => observed[e.name] === e.allowed).map((e) => e.name);
      expect(allowedNow.sort(), `${role}: ${JSON.stringify(observed)}`).toEqual(
        [...EXPECTED_ALLOWED[role]].sort(),
      );
      for (const endpoint of endpoints) {
        if (!EXPECTED_ALLOWED[role].includes(endpoint.name)) {
          expect(observed[endpoint.name], `${role} ${endpoint.name}`).toBe(403);
        }
      }
    });

    it('agrees with the permission matrix published in the contracts', async () => {
      for (const role of ORGANIZATION_ROLES) {
        for (const endpoint of endpoints) {
          const status = (await endpoint.call(fx.byRole[role])).status;
          const expected = roleHasPermission(role, endpoint.permission) ? endpoint.allowed : 403;
          expect(status, `${role} ${endpoint.name}`).toBe(expected);
        }
      }
    });

    it('answers a denied caller with a generic 403 that reveals nothing about the organization', async () => {
      const response = await t.http
        .get('/v1/organization/audit-logs')
        .set(authedHeader(fx.byRole.VIEWER))
        .expect(403);

      expect(response.body.type).toBe('https://errors.fpp.dev/forbidden');
      expect(JSON.stringify(response.body)).not.toMatch(/audit:read|Matrix Org|ORG_ADMIN/);
    });
  });

  describe('callers with no active organization', () => {
    it('are refused every organization endpoint with a distinct error but keep their own account', async () => {
      const group = await createOrgWithRoles(t, 'Orphaned');
      const member = group.byRole.FINANCIAL_ANALYST;
      await t.http
        .delete(`/v1/organization/members/${member.userId}`)
        .set(authedHeader(group.byRole.ORG_ADMIN))
        .expect(204);

      for (const endpoint of endpoints) {
        const response = await endpoint.call(member);
        expect(response.status, endpoint.name).toBe(403);
        expect(response.body.type, endpoint.name).toBe(
          'https://errors.fpp.dev/no-active-organization',
        );
      }
      await meRequest(t, member.accessToken).expect(200);
      await t.http.get('/v1/auth/sessions').set(authedHeader(member)).expect(200);
    });

    it('include members of a suspended organization', async () => {
      const group = await createOrgWithRoles(t, 'Suspended Soon');
      await t.prisma.organization.update({
        where: { id: group.organizationId },
        data: { status: 'SUSPENDED' },
      });

      const response = await t.http
        .get('/v1/organization')
        .set(authedHeader(group.byRole.ORG_ADMIN))
        .expect(403);
      expect(response.body.type).toBe('https://errors.fpp.dev/no-active-organization');
    });
  });

  describe('platform administrators', () => {
    it('hold no tenant access of their own: in an organization they act with the role they have there', async () => {
      const group = await createOrgWithRoles(t, 'Operator Visits');
      const operator = group.byRole.VIEWER;
      await t.prisma.user.update({
        where: { id: operator.userId },
        data: { isPlatformAdmin: true },
      });

      await t.http.get('/v1/organization').set(authedHeader(operator)).expect(200);
      const denied = await t.http
        .patch('/v1/organization')
        .set(authedHeader(operator))
        .send({ name: 'Operator Rename' })
        .expect(403);
      expect(denied.body.type).toBe('https://errors.fpp.dev/forbidden');
      await t.http.get('/v1/organization/audit-logs').set(authedHeader(operator)).expect(403);
    });

    it('with no membership at all, see no tenant data', async () => {
      const operator = await registerAccount(t, { organizationName: 'Operator Home' });
      const user = await t.prisma.user.findUniqueOrThrow({ where: { email: operator.email } });
      await t.prisma.user.update({ where: { id: user.id }, data: { isPlatformAdmin: true } });
      await t.prisma.membership.deleteMany({ where: { userId: user.id } });

      const response = await t.http
        .get('/v1/organization/members')
        .set(authedHeader(operator))
        .expect(403);
      expect(response.body.type).toBe('https://errors.fpp.dev/no-active-organization');
    });
  });

  describe('tenant isolation', () => {
    it('ignores an organization id supplied in the query, body or headers', async () => {
      const mine = fx.byRole.ORG_ADMIN;
      const foreignId = other.organizationId;

      const org = await t.http
        .get(`/v1/organization?organizationId=${foreignId}`)
        .set(authedHeader(mine))
        .set('X-Organization-Id', foreignId)
        .expect(200);
      expect(org.body.id).toBe(fx.organizationId);

      const members = await t.http
        .get(`/v1/organization/members?organizationId=${foreignId}`)
        .set(authedHeader(mine))
        .set('X-Organization-Id', foreignId)
        .expect(200);
      const ids = (members.body as { userId: string }[]).map((m) => m.userId);
      expect(ids).toContain(mine.userId);
      expect(ids).not.toContain(other.byRole.ORG_ADMIN.userId);

      await t.http
        .patch('/v1/organization')
        .set(authedHeader(mine))
        .send({ name: 'Matrix Org', organizationId: foreignId, id: foreignId })
        .expect(200);
      const foreign = await t.prisma.organization.findUniqueOrThrow({ where: { id: foreignId } });
      expect(foreign.name).toBe('Other Org');
    });

    it('applies the role of the ACTIVE organization, not the highest role the user holds anywhere', async () => {
      const group = await createOrgWithRoles(t, 'Dual Membership');
      const dual = await addMember(t, group.organizationId, 'VIEWER');
      // dual is also ORG_ADMIN of their own home organization.
      const memberships = (await meRequest(t, dual.accessToken)).body.memberships as {
        organizationId: string;
        role: string;
      }[];
      const home = memberships.find((m) => m.role === 'ORG_ADMIN');
      if (!home) throw new Error('expected a home organization where the user is administrator');

      await t.http
        .patch('/v1/organization')
        .set(authedHeader(dual))
        .send({ name: 'Nope' })
        .expect(403);

      await t.http
        .post('/v1/auth/switch-organization')
        .set(authedHeader(dual))
        .send({ organizationId: home.organizationId })
        .expect(200);
      await t.http
        .patch('/v1/organization')
        .set(authedHeader(dual))
        .send({ name: 'My Own Org' })
        .expect(200);

      const shared = await t.prisma.organization.findUniqueOrThrow({
        where: { id: group.organizationId },
      });
      expect(shared.name).toBe('Dual Membership');
    });

    it('cannot reach a member of another organization by guessing their id, in any operation', async () => {
      const victim = other.byRole.PRODUCT_MANAGER;

      const attempts = await Promise.all([
        t.http
          .patch(`/v1/organization/members/${victim.userId}/role`)
          .set(authedHeader(fx.byRole.ORG_ADMIN))
          .send({ role: 'ORG_ADMIN' }),
        t.http
          .delete(`/v1/organization/members/${victim.userId}`)
          .set(authedHeader(fx.byRole.ORG_ADMIN)),
      ]);

      expect(attempts.map((r) => r.status)).toEqual([404, 404]);
      const membership = await t.prisma.membership.findFirstOrThrow({
        where: { userId: victim.userId, organizationId: other.organizationId },
      });
      expect(membership.role).toBe('PRODUCT_MANAGER');
      await meRequest(t, victim.accessToken).expect(200);
    });

    it('keeps each organization audit log to its own events even when both are busy', async () => {
      await t.http
        .patch(`/v1/organization/members/${fx.byRole.VIEWER.userId}/role`)
        .set(authedHeader(fx.byRole.ORG_ADMIN))
        .send({ role: 'PRODUCT_MANAGER' })
        .expect(200);
      await t.http
        .patch(`/v1/organization/members/${other.byRole.VIEWER.userId}/role`)
        .set(authedHeader(other.byRole.ORG_ADMIN))
        .send({ role: 'FINANCIAL_ANALYST' })
        .expect(200);

      for (const [group, foreignGroup] of [
        [fx, other],
        [other, fx],
      ] as const) {
        const page = (
          await t.http
            .get('/v1/organization/audit-logs?limit=100')
            .set(authedHeader(group.byRole.ORG_ADMIN))
            .expect(200)
        ).body as { data: { id: string }[] };
        const foreignIds = new Set(
          (
            await t.prisma.auditLog.findMany({
              where: { organizationId: foreignGroup.organizationId },
            })
          ).map((row) => row.id),
        );
        expect(page.data.length).toBeGreaterThan(0);
        expect(page.data.some((entry) => foreignIds.has(entry.id))).toBe(false);
      }
    });
  });
});
