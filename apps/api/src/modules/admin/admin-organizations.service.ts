import { Injectable } from '@nestjs/common';
import type {
  AdminOrganization,
  AdminOrganizationsPage,
  AdminOrganizationsQuery,
  OrganizationStatus,
} from '@fpp/contracts';
import { PrismaClient } from '@fpp/database';
import type { AuthContext } from '../../common/auth/auth-context';
import { Problems } from '../../common/http/problem.exception';
import type { RequestMeta } from '../../common/http/request-meta';
import { AuditService } from '../audit/audit.service';
import { toOrganization } from '../organizations/organizations.service';

/**
 * Organization lifecycle for the platform operator (ADR-010). It reads and
 * changes the organization record itself and never touches tenant data: the
 * only figure derived from a tenant is how many members it has.
 */
@Injectable()
export class AdminOrganizationsService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly audit: AuditService,
  ) {}

  /** Oldest first. The UUIDv7 id is time-ordered, so it doubles as the pagination cursor. */
  async list(query: AdminOrganizationsQuery): Promise<AdminOrganizationsPage> {
    const rows = await this.prisma.organization.findMany({
      where: {
        ...(query.status && { status: query.status }),
        ...(query.cursor && { id: { gt: query.cursor } }),
      },
      include: { _count: { select: { memberships: true } } },
      orderBy: { id: 'asc' },
      take: query.limit + 1,
    });

    const page = rows.slice(0, query.limit);
    return {
      data: page.map(toAdminOrganization),
      nextCursor: rows.length > query.limit ? (page.at(-1)?.id ?? null) : null,
    };
  }

  /**
   * Suspends or reactivates an organization. Members are not touched: the
   * authentication guard treats a suspended organization as "no active
   * organization" on the next request, and reactivation restores it.
   *
   * The change is a conditional update, so two operators asking for the same
   * status at once produce exactly one write and one audit entry. Asking for
   * the status it already has writes nothing.
   */
  async setStatus(
    auth: AuthContext,
    organizationId: string,
    status: OrganizationStatus,
    meta: RequestMeta,
  ): Promise<AdminOrganization> {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.organization.findUnique({ where: { id: organizationId } });
      if (!current) throw Problems.notFound('Organization');

      const changed = await tx.organization.updateMany({
        where: { id: organizationId, status: { not: status } },
        data: { status },
      });
      if (changed.count === 1) {
        await this.audit.record(
          {
            action: 'organizations.organization.status_changed',
            actorUserId: auth.userId,
            organizationId,
            targetType: 'organization',
            targetId: organizationId,
            metadata: { from: current.status, to: status, byPlatformAdministrator: true },
            meta,
          },
          tx,
        );
      }

      const updated = await tx.organization.findUniqueOrThrow({
        where: { id: organizationId },
        include: { _count: { select: { memberships: true } } },
      });
      return toAdminOrganization(updated);
    });
  }
}

function toAdminOrganization(
  organization: Parameters<typeof toOrganization>[0] & { _count: { memberships: number } },
): AdminOrganization {
  return { ...toOrganization(organization), memberCount: organization._count.memberships };
}
