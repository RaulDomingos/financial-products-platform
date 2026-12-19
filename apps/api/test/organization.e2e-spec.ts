import { permissionsForRole } from '@fpp/contracts';
import type { AuditAction } from '@fpp/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AuditService } from '../src/modules/audit/audit.service';
import { authedHeader, meRequest } from './support/auth-helpers';
import { addMember, createOrgWithRoles, type OrgFixture } from './support/org-helpers';
import { createTestApp, type TestApp } from './support/test-app';

type Actor = OrgFixture['byRole']['ORG_ADMIN'];

describe('organization settings, members and audit log', () => {
  let t: TestApp;
  let fx: OrgFixture;
  let other: OrgFixture;

  beforeAll(async () => {
    t = await createTestApp();
    fx = await createOrgWithRoles(t, 'Atlas Fixture');
    other = await createOrgWithRoles(t, 'Helios Fixture');
  });
  afterAll(async () => {
    await t.close();
  });

  const admin = (): Actor => fx.byRole.ORG_ADMIN;
  const notFound = 'https://errors.fpp.dev/not-found';
  const unknownId = '0193f0a1-0000-7000-8000-000000000000';

  const getOrg = (actor: Actor) => t.http.get('/v1/organization').set(authedHeader(actor));
  const patchOrg = (actor: Actor, body: object) =>
    t.http.patch('/v1/organization').set(authedHeader(actor)).send(body);
  const listMembers = (actor: Actor) =>
    t.http.get('/v1/organization/members').set(authedHeader(actor));
  const changeRole = (actor: Actor, userId: string, role: string) =>
    t.http.patch(`/v1/organization/members/${userId}/role`).set(authedHeader(actor)).send({ role });
  const removeMember = (actor: Actor, userId: string) =>
    t.http.delete(`/v1/organization/members/${userId}`).set(authedHeader(actor));
  const auditLogs = (actor: Actor, query = '') =>
    t.http.get(`/v1/organization/audit-logs${query}`).set(authedHeader(actor));

  const adminCount = (organizationId: string) =>
    t.prisma.membership.count({ where: { organizationId, role: 'ORG_ADMIN' } });
  const core = (body: Record<string, unknown>) => ({
    type: body.type,
    title: body.title,
    status: body.status,
    detail: body.detail,
  });

  // ---------------------------------------------------------------- organization

  describe('GET and PATCH /v1/organization', () => {
    it('returns the active organization, readable by every role', async () => {
      const response = await getOrg(fx.byRole.VIEWER).expect(200);

      expect(response.body).toEqual({
        id: fx.organizationId,
        name: 'Atlas Fixture',
        slug: expect.stringMatching(/^atlas-fixture-[0-9a-f]{8}$/),
        status: 'ACTIVE',
        settings: { baseCurrency: 'USD', timezone: 'UTC' },
        createdAt: expect.any(String),
      });
    });

    it('renames the organization without touching its slug', async () => {
      const group = await createOrgWithRoles(t, 'Rename Me');
      const before = (await getOrg(group.byRole.ORG_ADMIN).expect(200)).body;

      const response = await patchOrg(group.byRole.ORG_ADMIN, { name: 'Renamed Capital' }).expect(
        200,
      );

      expect(response.body).toMatchObject({ name: 'Renamed Capital', slug: before.slug });
      expect((await getOrg(group.byRole.VIEWER).expect(200)).body.name).toBe('Renamed Capital');
    });

    it('merges partial settings instead of replacing them', async () => {
      const group = await createOrgWithRoles(t, 'Merge Settings');
      const owner = group.byRole.ORG_ADMIN;

      await patchOrg(owner, { settings: { baseCurrency: 'EUR' } }).expect(200);
      const second = await patchOrg(owner, { settings: { timezone: 'Europe/Lisbon' } }).expect(200);

      expect(second.body.settings).toEqual({ baseCurrency: 'EUR', timezone: 'Europe/Lisbon' });
    });

    it('audits what changed, with the previous and new values', async () => {
      const group = await createOrgWithRoles(t, 'Audited Update');
      const owner = group.byRole.ORG_ADMIN;

      await patchOrg(owner, {
        name: 'Audited Update Ltd',
        settings: { baseCurrency: 'GBP', timezone: 'Europe/London' },
      }).expect(200);

      const entry = await t.prisma.auditLog.findFirstOrThrow({
        where: {
          action: 'organizations.organization.updated',
          organizationId: group.organizationId,
        },
      });
      expect(entry.actorUserId).toBe(owner.userId);
      expect(entry.metadata).toEqual({
        changes: {
          name: { from: 'Audited Update', to: 'Audited Update Ltd' },
          'settings.baseCurrency': { from: 'USD', to: 'GBP' },
          'settings.timezone': { from: 'UTC', to: 'Europe/London' },
        },
      });
    });

    it('writes nothing when the request changes nothing', async () => {
      const group = await createOrgWithRoles(t, 'No Op Update');
      const owner = group.byRole.ORG_ADMIN;
      const count = () =>
        t.prisma.auditLog.count({
          where: {
            action: 'organizations.organization.updated',
            organizationId: group.organizationId,
          },
        });

      await patchOrg(owner, { name: 'No Op Update', settings: { baseCurrency: 'USD' } }).expect(
        200,
      );

      expect(await count()).toBe(0);
    });

    it('rejects an empty body, a blank name, an unsupported currency and a made-up time zone', async () => {
      const owner = admin();
      await patchOrg(owner, {}).expect(400);
      await patchOrg(owner, { name: '  ' }).expect(400);
      const currency = await patchOrg(owner, { settings: { baseCurrency: 'XYZ' } }).expect(400);
      expect((currency.body.errors as { path: string }[]).map((e) => e.path)).toContain(
        'settings.baseCurrency',
      );
      await patchOrg(owner, { settings: { timezone: 'Mars/Olympus' } }).expect(400);
    });

    it('cannot be used to change the status, slug or id', async () => {
      const group = await createOrgWithRoles(t, 'Locked Fields');
      const before = (await getOrg(group.byRole.ORG_ADMIN).expect(200)).body;

      const response = await patchOrg(group.byRole.ORG_ADMIN, {
        name: 'Locked Fields 2',
        status: 'SUSPENDED',
        slug: 'hijacked',
        id: unknownId,
      }).expect(200);

      expect(response.body).toMatchObject({ id: before.id, slug: before.slug, status: 'ACTIVE' });
      await meRequest(t, group.byRole.ORG_ADMIN.accessToken).expect(200);
    });

    it("changing one organization leaves another organization's settings alone", async () => {
      const before = (await getOrg(other.byRole.ORG_ADMIN).expect(200)).body;

      await patchOrg(admin(), {
        name: 'Atlas Fixture Renamed',
        settings: { baseCurrency: 'CHF' },
      }).expect(200);

      expect((await getOrg(other.byRole.ORG_ADMIN).expect(200)).body).toEqual(before);
      await patchOrg(admin(), { name: 'Atlas Fixture', settings: { baseCurrency: 'USD' } }).expect(
        200,
      );
    });
  });

  // --------------------------------------------------------------------- members

  describe('GET /v1/organization/members', () => {
    it('lists every member with their role and no credential material', async () => {
      const response = await listMembers(fx.byRole.VIEWER).expect(200);

      expect(response.headers['cache-control']).toBe('no-store');
      const members = response.body as { userId: string; role: string; email: string }[];
      expect(members).toHaveLength(5);
      expect(members.map((member) => member.role).sort()).toEqual([
        'FINANCIAL_ANALYST',
        'ORG_ADMIN',
        'PORTFOLIO_MANAGER',
        'PRODUCT_MANAGER',
        'VIEWER',
      ]);
      expect(members[0]?.userId).toBe(admin().userId); // the founder joined first
      expect(JSON.stringify(members)).not.toMatch(/argon2|passwordHash|mfaSecret/i);
      for (const member of members) {
        expect(member).toEqual({
          userId: expect.any(String),
          email: expect.any(String),
          displayName: 'Test User',
          role: expect.any(String),
          joinedAt: expect.any(String),
        });
      }
    });

    it("never includes another organization's members", async () => {
      const mine = (await listMembers(admin()).expect(200)).body as { userId: string }[];
      const theirs = (await listMembers(other.byRole.ORG_ADMIN).expect(200)).body as {
        userId: string;
      }[];

      const mineIds = new Set(mine.map((member) => member.userId));
      expect(theirs.some((member) => mineIds.has(member.userId))).toBe(false);
    });
  });

  describe('PATCH /v1/organization/members/:userId/role', () => {
    it('applies the new role on the very next request and audits it', async () => {
      const group = await createOrgWithRoles(t, 'Promotion');
      const target = group.byRole.VIEWER;
      const before = await meRequest(t, target.accessToken).expect(200);
      expect(before.body.permissions).toEqual(permissionsForRole('VIEWER'));

      const response = await changeRole(
        group.byRole.ORG_ADMIN,
        target.userId,
        'PRODUCT_MANAGER',
      ).expect(200);

      expect(response.body).toMatchObject({ userId: target.userId, role: 'PRODUCT_MANAGER' });
      const after = await meRequest(t, target.accessToken).expect(200);
      expect(after.body.activeOrganization.role).toBe('PRODUCT_MANAGER');
      expect(after.body.permissions).toEqual(permissionsForRole('PRODUCT_MANAGER'));

      const entry = await t.prisma.auditLog.findFirstOrThrow({
        where: { action: 'organizations.member.role_changed', targetId: target.userId },
      });
      expect(entry).toMatchObject({
        actorUserId: group.byRole.ORG_ADMIN.userId,
        organizationId: group.organizationId,
      });
      expect(entry.metadata).toEqual({ from: 'VIEWER', to: 'PRODUCT_MANAGER' });
    });

    it('treats a change to the role someone already has as a no-op, with no audit entry', async () => {
      const group = await createOrgWithRoles(t, 'Same Role');
      const target = group.byRole.FINANCIAL_ANALYST;

      const response = await changeRole(
        group.byRole.ORG_ADMIN,
        target.userId,
        'FINANCIAL_ANALYST',
      ).expect(200);

      expect(response.body.role).toBe('FINANCIAL_ANALYST');
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'organizations.member.role_changed', targetId: target.userId },
        }),
      ).toBe(0);
    });

    it('answers the same 404 for an unknown user and for a user of another organization', async () => {
      const foreign = other.byRole.VIEWER;

      const unknown = await changeRole(admin(), unknownId, 'VIEWER').expect(404);
      const outsider = await changeRole(admin(), foreign.userId, 'ORG_ADMIN').expect(404);

      expect(unknown.body.type).toBe(notFound);
      expect(core(outsider.body as Record<string, unknown>)).toEqual(
        core(unknown.body as Record<string, unknown>),
      );
      const untouched = await t.prisma.membership.findFirstOrThrow({
        where: { userId: foreign.userId, organizationId: other.organizationId },
      });
      expect(untouched.role).toBe('VIEWER');
      expect(
        await t.prisma.membership.count({
          where: { userId: foreign.userId, organizationId: fx.organizationId },
        }),
      ).toBe(0);
    });

    it('rejects an invalid role or user id', async () => {
      await changeRole(admin(), fx.byRole.VIEWER.userId, 'SUPERUSER').expect(400);
      await changeRole(admin(), fx.byRole.VIEWER.userId, 'PLATFORM_ADMIN').expect(400);
      await changeRole(admin(), 'not-a-uuid', 'VIEWER').expect(400);
    });

    it('lets an administrator step down when another administrator remains', async () => {
      const group = await createOrgWithRoles(t, 'Step Down');
      const second = await addMember(t, group.organizationId, 'ORG_ADMIN');
      const owner = group.byRole.ORG_ADMIN;

      await changeRole(owner, owner.userId, 'VIEWER').expect(200);

      const me = await meRequest(t, owner.accessToken).expect(200);
      expect(me.body.activeOrganization.role).toBe('VIEWER');
      await patchOrg(owner, { name: 'Should Not Work' }).expect(403);
      await patchOrg(second, { name: 'Step Down Org' }).expect(200);
    });
  });

  describe('DELETE /v1/organization/members/:userId', () => {
    it('removes the member, detaches their session and keeps their other organizations', async () => {
      const group = await createOrgWithRoles(t, 'Removal');
      const target = group.byRole.PORTFOLIO_MANAGER;

      await removeMember(group.byRole.ORG_ADMIN, target.userId).expect(204);

      const members = (await listMembers(group.byRole.ORG_ADMIN).expect(200)).body as {
        userId: string;
      }[];
      expect(members.map((member) => member.userId)).not.toContain(target.userId);

      const me = await meRequest(t, target.accessToken).expect(200);
      expect(me.body.activeOrganization).toBeNull();
      expect(me.body.permissions).toEqual([]);
      expect(me.body.memberships).toHaveLength(1); // their own home organization is untouched
      await getOrg(target).expect(403);

      const session = await t.prisma.session.findFirstOrThrow({ where: { userId: target.userId } });
      expect(session.activeOrganizationId).toBeNull();
      const entry = await t.prisma.auditLog.findFirstOrThrow({
        where: { action: 'organizations.member.removed', targetId: target.userId },
      });
      expect(entry.metadata).toEqual({ role: 'PORTFOLIO_MANAGER', self: false });
    });

    it('answers the same 404 for an unknown user and for a user of another organization', async () => {
      const unknown = await removeMember(admin(), unknownId).expect(404);
      const outsider = await removeMember(admin(), other.byRole.VIEWER.userId).expect(404);

      expect(core(outsider.body as Record<string, unknown>)).toEqual(
        core(unknown.body as Record<string, unknown>),
      );
      expect(
        await t.prisma.membership.count({
          where: { userId: other.byRole.VIEWER.userId, organizationId: other.organizationId },
        }),
      ).toBe(1);
    });

    it('lets an administrator leave when another administrator remains, and records it as self-removal', async () => {
      const group = await createOrgWithRoles(t, 'Leaving');
      await addMember(t, group.organizationId, 'ORG_ADMIN');
      const leaver = group.byRole.ORG_ADMIN;

      await removeMember(leaver, leaver.userId).expect(204);

      const entry = await t.prisma.auditLog.findFirstOrThrow({
        where: { action: 'organizations.member.removed', targetId: leaver.userId },
      });
      expect(entry.metadata).toMatchObject({ self: true });
    });
  });

  // -------------------------------------------------------------- last administrator

  describe('protecting the last administrator', () => {
    it('refuses to demote or remove the only administrator', async () => {
      const group = await createOrgWithRoles(t, 'Sole Admin');
      const owner = group.byRole.ORG_ADMIN;

      const demote = await changeRole(owner, owner.userId, 'VIEWER').expect(422);
      const remove = await removeMember(owner, owner.userId).expect(422);

      expect(demote.body.type).toBe('https://errors.fpp.dev/last-administrator');
      expect(remove.body.type).toBe('https://errors.fpp.dev/last-administrator');
      expect(await adminCount(group.organizationId)).toBe(1);
      await patchOrg(owner, { name: 'Still Admin' }).expect(200);
    });

    it('allows demoting one of two administrators but not the one that remains', async () => {
      const group = await createOrgWithRoles(t, 'Two Admins');
      const second = await addMember(t, group.organizationId, 'ORG_ADMIN');
      const owner = group.byRole.ORG_ADMIN;

      await changeRole(owner, second.userId, 'VIEWER').expect(200);
      const refused = await changeRole(owner, owner.userId, 'VIEWER').expect(422);

      expect(refused.body.type).toBe('https://errors.fpp.dev/last-administrator');
      expect(await adminCount(group.organizationId)).toBe(1);
    });

    /**
     * Holds each transaction inside the window between "I counted the administrators"
     * and "I commit", until both are there (or a short timeout passes). With the row
     * lock the second transaction never gets in, so the first simply waits out the
     * timeout and the second is refused. Without the lock both get in together and
     * both commit, leaving no administrator.
     */
    function holdInsideTransaction(action: AuditAction): () => void {
      const audit = t.app.get(AuditService);
      const record = audit.record.bind(audit);
      let arrived = 0;
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const spy = vi.spyOn(audit, 'record').mockImplementation(async (event, tx) => {
        if (event.action === action) {
          arrived += 1;
          if (arrived === 2) release();
          await Promise.race([gate, new Promise((resolve) => setTimeout(resolve, 750))]);
        }
        return record(event, tx);
      });
      return () => spy.mockRestore();
    }

    it('lets exactly one of two administrators demote each other, even when both are in flight together', async () => {
      const restore = holdInsideTransaction('organizations.member.role_changed');
      try {
        for (let round = 0; round < 2; round++) {
          const group = await createOrgWithRoles(t, `Race ${round}`);
          const first = group.byRole.ORG_ADMIN;
          const second = await addMember(t, group.organizationId, 'ORG_ADMIN');

          const results = await Promise.all([
            changeRole(first, second.userId, 'VIEWER'),
            changeRole(second, first.userId, 'VIEWER'),
          ]);

          expect(results.map((r) => r.status).sort(), `round ${round}`).toEqual([200, 422]);
          expect(await adminCount(group.organizationId), `round ${round}`).toBe(1);
        }
      } finally {
        restore();
      }
    });

    it('lets exactly one of two administrators remove each other, even when both are in flight together', async () => {
      const restore = holdInsideTransaction('organizations.member.removed');
      try {
        const group = await createOrgWithRoles(t, 'Race remove');
        const first = group.byRole.ORG_ADMIN;
        const second = await addMember(t, group.organizationId, 'ORG_ADMIN');

        const results = await Promise.all([
          removeMember(first, second.userId),
          removeMember(second, first.userId),
        ]);

        expect(results.map((r) => r.status).sort()).toEqual([204, 422]);
        expect(await adminCount(group.organizationId)).toBe(1);
      } finally {
        restore();
      }
    });

    it('never leaves an organization without an administrator under unsynchronised concurrent demotions', async () => {
      for (let round = 0; round < 5; round++) {
        const group = await createOrgWithRoles(t, `Loose race ${round}`);
        const first = group.byRole.ORG_ADMIN;
        const second = await addMember(t, group.organizationId, 'ORG_ADMIN');

        const results = await Promise.all([
          changeRole(first, second.userId, 'VIEWER'),
          changeRole(second, first.userId, 'VIEWER'),
        ]);

        // The loser is refused either by the permissions guard (the winner had already committed)
        // or by the last-administrator rule (both were in flight); never accepted.
        const statuses = results.map((r) => r.status).sort();
        expect(statuses[0], `round ${round}`).toBe(200);
        expect([403, 422], `round ${round}`).toContain(statuses[1]);
        expect(await adminCount(group.organizationId), `round ${round}`).toBe(1);
      }
    });
  });

  // ------------------------------------------------------------------- audit log

  describe('GET /v1/organization/audit-logs', () => {
    it('lists the organization events newest first, with the actor resolved', async () => {
      const group = await createOrgWithRoles(t, 'Audit Reader');
      await changeRole(
        group.byRole.ORG_ADMIN,
        group.byRole.VIEWER.userId,
        'FINANCIAL_ANALYST',
      ).expect(200);

      const response = await auditLogs(group.byRole.ORG_ADMIN).expect(200);

      expect(response.headers['cache-control']).toBe('no-store');
      const page = response.body as {
        data: { id: string; action: string; actor: unknown }[];
        nextCursor: string | null;
      };
      const ids = page.data.map((entry) => entry.id);
      expect(ids).toEqual([...ids].sort().reverse());
      expect(page.data[0]).toMatchObject({
        action: 'organizations.member.role_changed',
        actor: { userId: group.byRole.ORG_ADMIN.userId, displayName: 'Test User' },
        targetId: group.byRole.VIEWER.userId,
        metadata: { from: 'VIEWER', to: 'FINANCIAL_ANALYST' },
      });
      expect(page.nextCursor).toBeNull();
    });

    it('filters by action prefix', async () => {
      const group = await createOrgWithRoles(t, 'Audit Filter');
      await changeRole(
        group.byRole.ORG_ADMIN,
        group.byRole.VIEWER.userId,
        'PRODUCT_MANAGER',
      ).expect(200);

      const response = await auditLogs(
        group.byRole.ORG_ADMIN,
        '?actionPrefix=organizations.member.',
      ).expect(200);

      const actions = (response.body.data as { action: string }[]).map((entry) => entry.action);
      expect(actions).toEqual(['organizations.member.role_changed']);
    });

    it('pages through every entry exactly once with the cursor', async () => {
      const group = await createOrgWithRoles(t, 'Audit Paging');
      const target = group.byRole.FINANCIAL_ANALYST.userId;
      for (let i = 0; i < 7; i++) {
        await changeRole(
          group.byRole.ORG_ADMIN,
          target,
          i % 2 === 0 ? 'VIEWER' : 'FINANCIAL_ANALYST',
        ).expect(200);
      }

      const seen: string[] = [];
      let cursor: string | null = null;
      let pages = 0;
      do {
        const query: string = `?limit=4${cursor ? `&cursor=${cursor}` : ''}`;
        const response = await auditLogs(group.byRole.ORG_ADMIN, query).expect(200);
        const page = response.body as { data: { id: string }[]; nextCursor: string | null };
        expect(page.data.length).toBeLessThanOrEqual(4);
        seen.push(...page.data.map((entry) => entry.id));
        cursor = page.nextCursor;
        pages += 1;
      } while (cursor && pages < 20);

      const stored = await t.prisma.auditLog.findMany({
        where: { organizationId: group.organizationId },
        select: { id: true },
        orderBy: { id: 'desc' },
      });
      expect(seen).toEqual(stored.map((row) => row.id));
      expect(new Set(seen).size).toBe(seen.length);
      expect(pages).toBeGreaterThan(2);
    });

    it("never shows another organization's events", async () => {
      await changeRole(
        other.byRole.ORG_ADMIN,
        other.byRole.VIEWER.userId,
        'PRODUCT_MANAGER',
      ).expect(200);

      const mine = (await auditLogs(admin(), '?limit=100').expect(200)).body as {
        data: { id: string; targetId: string | null }[];
      };

      const foreignIds = new Set(
        (await t.prisma.auditLog.findMany({ where: { organizationId: other.organizationId } })).map(
          (row) => row.id,
        ),
      );
      expect(foreignIds.size).toBeGreaterThan(0);
      expect(mine.data.some((entry) => foreignIds.has(entry.id))).toBe(false);
      expect(mine.data.some((entry) => entry.targetId === other.byRole.VIEWER.userId)).toBe(false);
    });

    it('does not expose credential material in entries', async () => {
      const response = await auditLogs(admin(), '?limit=100').expect(200);
      expect(JSON.stringify(response.body)).not.toMatch(/argon2|passwordHash|mfaSecret|tokenHash/i);
    });

    it('rejects an out-of-range limit, a malformed cursor and an unsafe prefix', async () => {
      await auditLogs(admin(), '?limit=0').expect(400);
      await auditLogs(admin(), '?limit=101').expect(400);
      await auditLogs(admin(), '?cursor=not-a-uuid').expect(400);
      await auditLogs(admin(), "?actionPrefix=x'%3B%20DROP%20TABLE").expect(400);
    });
  });
});
