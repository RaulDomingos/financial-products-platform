import type { OrganizationRole } from '@fpp/contracts';
import { ORGANIZATION_ROLES } from '@fpp/contracts';
import { authedHeader, meRequest, registerAccount, type Account } from './auth-helpers';
import type { TestApp } from './test-app';

export interface OrgFixture {
  organizationId: string;
  /** One signed-in account per role, all acting on `organizationId`. ORG_ADMIN is the owner. */
  byRole: Record<OrganizationRole, Account & { userId: string }>;
}

export async function userIdOf(t: TestApp, email: string): Promise<string> {
  return (await t.prisma.user.findUniqueOrThrow({ where: { email } })).id;
}

/**
 * Builds one organization with a member in every role using only real
 * endpoints: the owner registers it, the others register their own accounts
 * (and organizations), are added as members, and then switch their session to
 * the shared organization. Each account therefore holds a genuine access token
 * whose requests are authorized as that role.
 */
export async function createOrgWithRoles(
  t: TestApp,
  name = 'Role Fixture Org',
): Promise<OrgFixture> {
  const owner = await registerAccount(t, { organizationName: name });
  const organizationId = (await meRequest(t, owner.accessToken)).body.activeOrganization
    .organizationId as string;

  const byRole = {
    ORG_ADMIN: { ...owner, userId: await userIdOf(t, owner.email) },
  } as OrgFixture['byRole'];

  for (const role of ORGANIZATION_ROLES) {
    if (role === 'ORG_ADMIN') continue;
    const account = await registerAccount(t, { organizationName: `${name} (${role} home)` });
    const userId = await userIdOf(t, account.email);
    await t.prisma.membership.create({ data: { organizationId, userId, role } });
    await t.http
      .post('/v1/auth/switch-organization')
      .set(authedHeader(account))
      .send({ organizationId })
      .expect(200);
    byRole[role] = { ...account, userId };
  }
  return { organizationId, byRole };
}

/** Adds another account to an existing organization in the given role and switches it there. */
export async function addMember(
  t: TestApp,
  organizationId: string,
  role: OrganizationRole,
): Promise<Account & { userId: string }> {
  const account = await registerAccount(t);
  const userId = await userIdOf(t, account.email);
  await t.prisma.membership.create({ data: { organizationId, userId, role } });
  await t.http
    .post('/v1/auth/switch-organization')
    .set(authedHeader(account))
    .send({ organizationId })
    .expect(200);
  return { ...account, userId };
}
