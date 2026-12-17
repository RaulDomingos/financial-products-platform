import { Injectable } from '@nestjs/common';
import type { OrganizationRole, SessionSummary } from '@fpp/contracts';
import { PrismaClient } from '@fpp/database';
import { Problems } from '../../common/http/problem.exception';
import type { RequestMeta } from '../../common/http/request-meta';
import { Clock } from '../../common/time/clock';
import { AuditService } from '../audit/audit.service';
import { SessionService } from './session.service';

export interface SwitchedOrganization {
  id: string;
  name: string;
  slug: string;
  role: OrganizationRole;
}

/**
 * What a signed-in user can do with their own sessions (devices) and with the
 * organization their current session acts on.
 *
 * Every lookup combines the session id with the caller's user id. A session
 * that belongs to someone else is therefore indistinguishable from one that
 * does not exist: both are a 404, so ids cannot be probed.
 */
@Injectable()
export class SessionManagementService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
    private readonly clock: Clock,
  ) {}

  async listActive(userId: string, currentSessionId: string): Promise<SessionSummary[]> {
    const rows = await this.prisma.session.findMany({
      where: { userId, revokedAt: null, expiresAt: { gt: this.clock.now() } },
      orderBy: [{ lastUsedAt: 'desc' }, { id: 'desc' }],
    });
    return rows.map((session) => ({
      id: session.id,
      userAgent: session.userAgent,
      ipAddress: session.ipAddress,
      createdAt: session.createdAt.toISOString(),
      lastUsedAt: session.lastUsedAt.toISOString(),
      expiresAt: session.expiresAt.toISOString(),
      current: session.id === currentSessionId,
    }));
  }

  /** Revokes one of the caller's own sessions. 404 if it is not theirs, unknown, or already inactive. */
  async revokeOwn(userId: string, sessionId: string, meta: RequestMeta): Promise<void> {
    const session = await this.prisma.session.findFirst({
      where: { id: sessionId, userId, revokedAt: null, expiresAt: { gt: this.clock.now() } },
    });
    if (!session) throw Problems.notFound('Session');

    await this.prisma.$transaction(async (tx) => {
      // Lost a race with another revocation: nothing to do, and nothing to audit.
      if (!(await this.sessions.revoke(session.id, 'user_revoked', tx))) return;
      await this.audit.record(
        {
          action: 'identity.session.revoked',
          actorUserId: userId,
          organizationId: session.activeOrganizationId,
          targetType: 'session',
          targetId: session.id,
          metadata: { reason: 'user_revoked' },
          meta,
        },
        tx,
      );
    });
  }

  /** "Sign out other devices": revokes every active session except the current one. */
  async revokeOthers(userId: string, currentSessionId: string, meta: RequestMeta): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      const result = await tx.session.updateMany({
        where: {
          userId,
          id: { not: currentSessionId },
          revokedAt: null,
          expiresAt: { gt: this.clock.now() },
        },
        data: { revokedAt: this.clock.now(), revokedReason: 'revoke_others' },
      });
      if (result.count > 0) {
        await this.audit.record(
          {
            action: 'identity.session.revoked',
            actorUserId: userId,
            targetType: 'user',
            targetId: userId,
            metadata: { reason: 'revoke_others', revokedSessions: result.count },
            meta,
          },
          tx,
        );
      }
      return result.count;
    });
  }

  /**
   * Points the caller's session at another organization they belong to.
   * The tenant is session state, not token state, so the access token stays
   * valid and the user's other devices are unaffected (ADR-005).
   */
  async switchOrganization(
    userId: string,
    sessionId: string,
    organizationId: string,
    meta: RequestMeta,
  ): Promise<SwitchedOrganization> {
    const membership = await this.prisma.membership.findFirst({
      where: { userId, organizationId, organization: { status: 'ACTIVE' } },
      include: { organization: true },
    });
    // Not a member, unknown, and suspended organizations all look the same.
    if (!membership) throw Problems.notFound('Organization');

    await this.prisma.$transaction(async (tx) => {
      const previous = await tx.session.findUniqueOrThrow({
        where: { id: sessionId },
        select: { activeOrganizationId: true },
      });
      await tx.session.update({
        where: { id: sessionId },
        data: { activeOrganizationId: organizationId },
      });
      await this.audit.record(
        {
          action: 'identity.session.organization_switched',
          actorUserId: userId,
          organizationId,
          targetType: 'session',
          targetId: sessionId,
          metadata: { from: previous.activeOrganizationId, to: organizationId },
          meta,
        },
        tx,
      );
    });

    return {
      id: membership.organization.id,
      name: membership.organization.name,
      slug: membership.organization.slug,
      role: membership.role,
    };
  }
}
