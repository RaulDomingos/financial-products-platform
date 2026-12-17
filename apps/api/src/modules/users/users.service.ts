import { Injectable } from '@nestjs/common';
import { type MeResponse, permissionsForRole } from '@fpp/contracts';
import { PrismaClient } from '@fpp/database';
import type { AuthContext } from '../../common/auth/auth-context';
import { Problems } from '../../common/http/problem.exception';

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaClient) {}

  async getMe(auth: AuthContext): Promise<MeResponse> {
    const user = await this.prisma.user.findUnique({
      where: { id: auth.userId },
      include: {
        memberships: {
          where: { organization: { status: 'ACTIVE' } },
          include: { organization: true },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    if (!user) throw Problems.unauthorized();

    const memberships = user.memberships.map((membership) => ({
      organizationId: membership.organizationId,
      organizationName: membership.organization.name,
      organizationSlug: membership.organization.slug,
      role: membership.role,
    }));

    return {
      user: {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        isPlatformAdmin: user.isPlatformAdmin,
        mfaEnabled: user.mfaEnabledAt !== null,
        createdAt: user.createdAt.toISOString(),
      },
      activeOrganization: auth.organization
        ? {
            organizationId: auth.organization.id,
            organizationName: auth.organization.name,
            organizationSlug: auth.organization.slug,
            role: auth.organization.role,
          }
        : null,
      permissions: auth.organization ? permissionsForRole(auth.organization.role) : [],
      memberships,
    };
  }
}
