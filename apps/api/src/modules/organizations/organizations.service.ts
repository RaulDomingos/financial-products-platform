import { Injectable } from '@nestjs/common';
import {
  type Member,
  type Organization,
  type OrganizationRole,
  type UpdateOrganizationRequest,
  organizationSettingsSchema,
} from '@fpp/contracts';
import { Prisma, PrismaClient } from '@fpp/database';
import type { AuthContext } from '../../common/auth/auth-context';
import { Problems } from '../../common/http/problem.exception';
import type { RequestMeta } from '../../common/http/request-meta';
import { AuditService } from '../audit/audit.service';

const lastAdmin = () =>
  Problems.unprocessable(
    'last-administrator',
    'An organization must keep at least one administrator. Promote someone else first.',
  );

/** The organization the caller is acting on. Controllers only reach here after the permission guard. */
function tenantOf(auth: AuthContext): NonNullable<AuthContext['organization']> {
  if (!auth.organization) throw Problems.forbidden();
  return auth.organization;
}

/**
 * Organization settings and membership for the CALLER'S active organization.
 * The tenant always comes from the authenticated context, never from the
 * request, and every lookup combines the id with that tenant (ADR-005), so a
 * member of another organization is indistinguishable from one that does not exist.
 */
@Injectable()
export class OrganizationsService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly audit: AuditService,
  ) {}

  async getCurrent(auth: AuthContext): Promise<Organization> {
    const { id } = tenantOf(auth);
    const organization = await this.prisma.organization.findUniqueOrThrow({ where: { id } });
    return toOrganization(organization);
  }

  async update(
    auth: AuthContext,
    input: UpdateOrganizationRequest,
    meta: RequestMeta,
  ): Promise<Organization> {
    const { id } = tenantOf(auth);

    return this.prisma.$transaction(async (tx) => {
      const current = await tx.organization.findUniqueOrThrow({ where: { id } });
      const currentSettings = organizationSettingsSchema.parse(current.settings);
      // Partial settings are merged, then validated as a whole, so a stored value can never end up invalid.
      const nextSettings = organizationSettingsSchema.parse({
        ...currentSettings,
        ...input.settings,
      });
      const nextName = input.name ?? current.name;

      const changes: Record<string, { from: string; to: string }> = {};
      if (nextName !== current.name) changes.name = { from: current.name, to: nextName };
      for (const key of ['baseCurrency', 'timezone'] as const) {
        if (nextSettings[key] !== currentSettings[key]) {
          changes[`settings.${key}`] = { from: currentSettings[key], to: nextSettings[key] };
        }
      }
      if (Object.keys(changes).length === 0) return toOrganization(current);

      const updated = await tx.organization.update({
        where: { id },
        data: { name: nextName, settings: nextSettings },
      });
      await this.audit.record(
        {
          action: 'organizations.organization.updated',
          actorUserId: auth.userId,
          organizationId: id,
          targetType: 'organization',
          targetId: id,
          metadata: { changes },
          meta,
        },
        tx,
      );
      return toOrganization(updated);
    });
  }

  async listMembers(auth: AuthContext): Promise<Member[]> {
    const { id } = tenantOf(auth);
    const memberships = await this.prisma.membership.findMany({
      where: { organizationId: id },
      include: { user: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return memberships.map(toMember);
  }

  async changeRole(
    auth: AuthContext,
    userId: string,
    role: OrganizationRole,
    meta: RequestMeta,
  ): Promise<Member> {
    const { id: organizationId } = tenantOf(auth);

    return this.prisma.$transaction(async (tx) => {
      await this.lockAdministrators(tx, organizationId);
      const membership = await tx.membership.findUnique({
        where: { organizationId_userId: { organizationId, userId } },
        include: { user: true },
      });
      if (!membership) throw Problems.notFound('Member');
      if (membership.role === role) return toMember(membership);

      if (
        membership.role === 'ORG_ADMIN' &&
        (await this.administratorCount(tx, organizationId)) <= 1
      ) {
        throw lastAdmin();
      }

      const updated = await tx.membership.update({
        where: { id: membership.id },
        data: { role },
        include: { user: true },
      });
      await this.audit.record(
        {
          action: 'organizations.member.role_changed',
          actorUserId: auth.userId,
          organizationId,
          targetType: 'user',
          targetId: userId,
          metadata: { from: membership.role, to: role },
          meta,
        },
        tx,
      );
      return toMember(updated);
    });
  }

  async removeMember(auth: AuthContext, userId: string, meta: RequestMeta): Promise<void> {
    const { id: organizationId } = tenantOf(auth);

    await this.prisma.$transaction(async (tx) => {
      await this.lockAdministrators(tx, organizationId);
      const membership = await tx.membership.findUnique({
        where: { organizationId_userId: { organizationId, userId } },
      });
      if (!membership) throw Problems.notFound('Member');

      if (
        membership.role === 'ORG_ADMIN' &&
        (await this.administratorCount(tx, organizationId)) <= 1
      ) {
        throw lastAdmin();
      }

      await tx.membership.delete({ where: { id: membership.id } });
      // The removed user's sessions stop pointing at an organization they no longer belong to.
      await tx.session.updateMany({
        where: { userId, activeOrganizationId: organizationId },
        data: { activeOrganizationId: null },
      });
      await this.audit.record(
        {
          action: 'organizations.member.removed',
          actorUserId: auth.userId,
          organizationId,
          targetType: 'user',
          targetId: userId,
          metadata: { role: membership.role, self: userId === auth.userId },
          meta,
        },
        tx,
      );
    });
  }

  /**
   * Serializes anything that could reduce the number of administrators. Without
   * the lock, two administrators demoting each other at the same moment would
   * each see two administrators and both succeed, leaving none.
   */
  private async lockAdministrators(
    tx: Prisma.TransactionClient,
    organizationId: string,
  ): Promise<void> {
    await tx.$queryRaw`
      SELECT id FROM memberships
      WHERE organization_id = ${organizationId}::uuid AND role = 'ORG_ADMIN'
      FOR UPDATE`;
  }

  private administratorCount(
    tx: Prisma.TransactionClient,
    organizationId: string,
  ): Promise<number> {
    return tx.membership.count({ where: { organizationId, role: 'ORG_ADMIN' } });
  }
}

function toOrganization(organization: {
  id: string;
  name: string;
  slug: string;
  status: 'ACTIVE' | 'SUSPENDED';
  settings: Prisma.JsonValue;
  createdAt: Date;
}): Organization {
  return {
    id: organization.id,
    name: organization.name,
    slug: organization.slug,
    status: organization.status,
    settings: organizationSettingsSchema.parse(organization.settings),
    createdAt: organization.createdAt.toISOString(),
  };
}

function toMember(membership: {
  role: OrganizationRole;
  createdAt: Date;
  user: { id: string; email: string; displayName: string };
}): Member {
  return {
    userId: membership.user.id,
    email: membership.user.email,
    displayName: membership.user.displayName,
    role: membership.role,
    joinedAt: membership.createdAt.toISOString(),
  };
}
