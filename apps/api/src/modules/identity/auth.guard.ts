import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PrismaClient } from '@fpp/database';
import { IS_PUBLIC_KEY } from '../../common/auth/public.decorator';
import type { AuthContext, AuthenticatedRequest } from '../../common/auth/auth-context';
import { Problems } from '../../common/http/problem.exception';
import { Clock } from '../../common/time/clock';
import { AccessTokenError, AccessTokenService } from './access-token.service';

/** Session activity is persisted at most this often, to avoid a write on every request. */
const LAST_USED_RESOLUTION_MS = 60_000;

/**
 * Global authentication guard. After verifying the token signature it rebuilds
 * the caller from the database on EVERY request: session still active, user
 * still enabled, membership and role as they are right now. Logout, "sign out
 * other devices", disabling a user and role changes therefore take effect on
 * the very next request instead of when a token expires.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: AccessTokenService,
    private readonly prisma: PrismaClient,
    private readonly clock: Clock,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const token = bearerToken(request.headers.authorization);
    if (!token) throw Problems.unauthorized('A bearer access token is required.');

    let claims;
    try {
      claims = this.tokens.verify(token);
    } catch (error) {
      if (error instanceof AccessTokenError && error.reason === 'expired') {
        throw Problems.unauthorized('The access token has expired.', 'token-expired');
      }
      throw Problems.unauthorized('The access token is invalid.', 'invalid-token');
    }

    request.auth = await this.resolve(claims.userId, claims.sessionId);
    return true;
  }

  private async resolve(userId: string, sessionId: string): Promise<AuthContext> {
    const now = this.clock.now();
    const session = await this.prisma.session.findUnique({
      where: { id: sessionId },
      include: { user: true },
    });
    if (
      !session ||
      session.userId !== userId ||
      session.revokedAt ||
      session.expiresAt <= now ||
      session.user.status !== 'ACTIVE'
    ) {
      throw Problems.unauthorized('The session is no longer active.', 'session-inactive');
    }

    const membership = session.activeOrganizationId
      ? await this.prisma.membership.findUnique({
          where: {
            organizationId_userId: { organizationId: session.activeOrganizationId, userId },
          },
          include: { organization: true },
        })
      : null;

    if (now.getTime() - session.lastUsedAt.getTime() > LAST_USED_RESOLUTION_MS) {
      await this.prisma.session.update({ where: { id: session.id }, data: { lastUsedAt: now } });
    }

    // A removed membership or a suspended organization leaves the caller authenticated but with no tenant.
    const organization =
      membership && membership.organization.status === 'ACTIVE'
        ? {
            id: membership.organization.id,
            name: membership.organization.name,
            slug: membership.organization.slug,
            role: membership.role,
          }
        : null;

    return {
      userId,
      sessionId,
      isPlatformAdmin: session.user.isPlatformAdmin,
      organization,
    };
  }
}

function bearerToken(header: string | undefined): string | null {
  const [scheme, token, ...rest] = header?.split(' ') ?? [];
  return scheme?.toLowerCase() === 'bearer' && token && rest.length === 0 ? token : null;
}
