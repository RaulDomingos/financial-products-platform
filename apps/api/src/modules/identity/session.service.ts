import { Injectable } from '@nestjs/common';
import { Prisma, PrismaClient } from '@fpp/database';
import { generateOpaqueToken, hashToken } from '../../common/crypto/tokens';
import { Problems } from '../../common/http/problem.exception';
import type { RequestMeta } from '../../common/http/request-meta';
import { addMilliseconds, Clock, DAY } from '../../common/time/clock';
import { AppConfig } from '../../config/app-config';
import { AuditService } from '../audit/audit.service';

export interface IssuedRefreshToken {
  token: string;
  expiresAt: Date;
}

export interface OpenedSession {
  sessionId: string;
  refresh: IssuedRefreshToken;
}

/**
 * A presented refresh token that was already rotated can be a harmless race
 * (two browser tabs refreshing at once) or theft. Inside this window it is
 * treated as the race: rejected, but the session survives. Later reuse revokes
 * the whole session.
 */
export const REFRESH_REUSE_GRACE_MS = 10_000;

const invalidRefreshToken = () =>
  Problems.unauthorized('The refresh token is invalid or has expired.', 'invalid-refresh-token');

/**
 * Owns the lifecycle of sessions and their rotating refresh tokens (ADR-006).
 *
 * A session has an absolute lifetime (SESSION_MAX_AGE_DAYS): rotation issues a
 * new refresh token each time, but no token can outlive its session, so an
 * active attacker cannot extend access forever.
 */
@Injectable()
export class SessionService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly clock: Clock,
    private readonly config: AppConfig,
    private readonly audit: AuditService,
  ) {}

  async open(
    tx: Prisma.TransactionClient,
    input: { userId: string; organizationId: string | null; meta: RequestMeta },
  ): Promise<OpenedSession> {
    const now = this.clock.now();
    const session = await tx.session.create({
      data: {
        userId: input.userId,
        activeOrganizationId: input.organizationId,
        userAgent: input.meta.userAgent,
        ipAddress: input.meta.ipAddress,
        createdAt: now,
        lastUsedAt: now,
        expiresAt: addMilliseconds(now, this.config.env.SESSION_MAX_AGE_DAYS * DAY),
      },
    });
    return {
      sessionId: session.id,
      refresh: await this.issueRefreshToken(tx, session.id, session.expiresAt),
    };
  }

  async rotate(
    rawToken: string,
    meta: RequestMeta,
  ): Promise<{ userId: string; sessionId: string; refresh: IssuedRefreshToken }> {
    const now = this.clock.now();
    const stored = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: hashToken(rawToken) },
      include: { session: { include: { user: true } } },
    });
    if (!stored) throw invalidRefreshToken();

    const { session } = stored;
    if (session.revokedAt || session.expiresAt <= now) throw invalidRefreshToken();
    if (session.user.status !== 'ACTIVE') {
      await this.revoke(session.id, 'user_disabled');
      throw invalidRefreshToken();
    }

    if (stored.usedAt) {
      if (now.getTime() - stored.usedAt.getTime() > REFRESH_REUSE_GRACE_MS) {
        await this.revokeAfterReuse(session, meta);
      }
      throw invalidRefreshToken();
    }
    if (stored.expiresAt <= now) throw invalidRefreshToken();

    const refresh = await this.prisma.$transaction(async (tx) => {
      // Atomic claim: of two concurrent requests with the same token, exactly one wins.
      const claimed = await tx.refreshToken.updateMany({
        where: { id: stored.id, usedAt: null },
        data: { usedAt: now },
      });
      if (claimed.count === 0) return null;

      await tx.session.update({
        where: { id: session.id },
        data: { lastUsedAt: now, ipAddress: meta.ipAddress, userAgent: meta.userAgent },
      });
      return this.issueRefreshToken(tx, session.id, session.expiresAt);
    });
    // The loser of a concurrent rotation is the benign race: reject without revoking.
    if (!refresh) throw invalidRefreshToken();

    return { userId: session.userId, sessionId: session.id, refresh };
  }

  /** Logout: revokes the session behind a refresh token. Idempotent and silent for unknown tokens. */
  async revokeByRefreshToken(rawToken: string, meta: RequestMeta): Promise<void> {
    const stored = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: hashToken(rawToken) },
      include: { session: true },
    });
    if (!stored || stored.session.revokedAt) return;

    const { session } = stored;
    await this.prisma.$transaction(async (tx) => {
      const revoked = await this.revoke(session.id, 'logout', tx);
      if (!revoked) return;
      await this.audit.record(
        {
          action: 'identity.session.revoked',
          actorUserId: session.userId,
          organizationId: session.activeOrganizationId,
          targetType: 'session',
          targetId: session.id,
          metadata: { reason: 'logout' },
          meta,
        },
        tx,
      );
    });
  }

  /** Revokes a session if it is still active. Returns whether this call revoked it. */
  async revoke(
    sessionId: string,
    reason: string,
    tx: Prisma.TransactionClient | PrismaClient = this.prisma,
  ): Promise<boolean> {
    const result = await tx.session.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { revokedAt: this.clock.now(), revokedReason: reason },
    });
    return result.count > 0;
  }

  private async revokeAfterReuse(
    session: { id: string; userId: string; activeOrganizationId: string | null },
    meta: RequestMeta,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const revoked = await this.revoke(session.id, 'refresh_reuse_detected', tx);
      if (!revoked) return;
      await this.audit.record(
        {
          action: 'identity.session.reuse_detected',
          actorUserId: session.userId,
          organizationId: session.activeOrganizationId,
          targetType: 'session',
          targetId: session.id,
          metadata: { reason: 'rotated refresh token presented again' },
          meta,
        },
        tx,
      );
    });
  }

  private async issueRefreshToken(
    tx: Prisma.TransactionClient,
    sessionId: string,
    sessionExpiresAt: Date,
  ): Promise<IssuedRefreshToken> {
    const now = this.clock.now();
    const { token, hash } = generateOpaqueToken();
    // A refresh token can never outlive its session.
    const expiresAt = new Date(
      Math.min(
        addMilliseconds(now, this.config.env.REFRESH_TOKEN_TTL_DAYS * DAY).getTime(),
        sessionExpiresAt.getTime(),
      ),
    );
    await tx.refreshToken.create({
      data: { sessionId, tokenHash: hash, expiresAt, createdAt: now },
    });
    return { token, expiresAt };
  }
}
