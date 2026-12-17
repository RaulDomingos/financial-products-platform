import { Injectable } from '@nestjs/common';
import type { ChangePasswordRequest, ResetPasswordRequest } from '@fpp/contracts';
import { PrismaClient } from '@fpp/database';
import type { AuthContext } from '../../common/auth/auth-context';
import { PasswordHasher } from '../../common/crypto/password-hasher';
import { generateOpaqueToken, hashToken } from '../../common/crypto/tokens';
import { Problems } from '../../common/http/problem.exception';
import type { RequestMeta } from '../../common/http/request-meta';
import { BackgroundTasks } from '../../common/tasks/background-tasks';
import { addMilliseconds, Clock, HOUR, MINUTE } from '../../common/time/clock';
import { AppConfig } from '../../config/app-config';
import { Mailer } from '../../infrastructure/mail/mailer';
import { passwordChangedEmail, passwordResetEmail } from '../../infrastructure/mail/mail-templates';
import { AuditService } from '../audit/audit.service';
import { LockoutService } from './lockout.service';

export const RESET_TOKEN_TTL_MS = 30 * MINUTE;
/** Per account. Stops the endpoint from being used to flood someone's inbox. */
export const RESET_REQUESTS_PER_HOUR = 3;

const invalidResetToken = () =>
  Problems.badRequest('invalid-reset-token', 'The password reset link is invalid or has expired.');

/**
 * Password recovery and change.
 *
 * Every password change ends the sessions that could belong to an attacker:
 * a reset signs out all devices (the requester proved only email access, so
 * nothing is trusted), a change keeps only the device that made it.
 */
@Injectable()
export class PasswordRecoveryService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly hasher: PasswordHasher,
    private readonly mailer: Mailer,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly config: AppConfig,
    private readonly lockout: LockoutService,
    private readonly background: BackgroundTasks,
  ) {}

  /**
   * Schedules a reset email and returns immediately. ALL of the work happens in
   * the background, so response time is the same for registered and unknown
   * emails: neither a database write nor a slow SMTP call can reveal which
   * accounts exist.
   */
  requestReset(email: string, meta: RequestMeta): void {
    this.background.run('password-reset-request', () => this.processResetRequest(email, meta));
  }

  async resetPassword(input: ResetPasswordRequest, meta: RequestMeta): Promise<void> {
    const now = this.clock.now();
    const stored = await this.prisma.passwordResetToken.findUnique({
      where: { tokenHash: hashToken(input.token) },
      include: { user: true },
    });
    if (!stored || stored.usedAt || stored.expiresAt <= now || stored.user.status !== 'ACTIVE') {
      throw invalidResetToken();
    }
    const { user } = stored;

    // Hash outside the transaction: it is slow and must not hold a connection.
    const passwordHash = await this.hasher.hash(input.newPassword);

    await this.prisma.$transaction(async (tx) => {
      // Atomic claim: of two simultaneous submissions of one link, exactly one wins.
      const claim = await tx.passwordResetToken.updateMany({
        where: { id: stored.id, usedAt: null },
        data: { usedAt: now },
      });
      if (claim.count === 0) throw invalidResetToken();

      // Any other outstanding link for this account dies with this one.
      await tx.passwordResetToken.updateMany({
        where: { userId: user.id, usedAt: null },
        data: { usedAt: now },
      });
      await tx.user.update({
        where: { id: user.id },
        data: { passwordHash, passwordChangedAt: now, failedLoginAttempts: 0, lockedUntil: null },
      });
      const revoked = await tx.session.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: now, revokedReason: 'password_reset' },
      });
      await this.audit.record(
        {
          action: 'identity.password.reset',
          actorUserId: user.id,
          targetType: 'user',
          targetId: user.id,
          metadata: { revokedSessions: revoked.count },
          meta,
        },
        tx,
      );
    });

    this.notifyPasswordChanged(user.email, 'reset', now);
  }

  async changePassword(
    auth: AuthContext,
    input: ChangePasswordRequest,
    meta: RequestMeta,
  ): Promise<void> {
    const now = this.clock.now();
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: auth.userId } });

    // The caller is authenticated, so being explicit about a lock reveals nothing.
    if (this.lockout.isLocked(user, now)) {
      throw Problems.tooManyRequests(
        'Too many failed attempts. Try again later.',
        'account-locked',
      );
    }

    if (!(await this.hasher.verify(user.passwordHash, input.currentPassword))) {
      // Shares the login counter: a stolen access token must not buy extra guesses.
      await this.lockout.registerFailure(user.id, now, meta);
      await this.audit.record({
        action: 'identity.password.change_rejected',
        actorUserId: user.id,
        organizationId: auth.organization?.id ?? null,
        targetType: 'user',
        targetId: user.id,
        meta,
      });
      throw Problems.unprocessable(
        'invalid-current-password',
        'The current password is incorrect.',
      );
    }
    if (input.currentPassword === input.newPassword) {
      throw Problems.unprocessable(
        'password-unchanged',
        'The new password must be different from the current one.',
      );
    }

    const passwordHash = await this.hasher.hash(input.newPassword);

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { passwordHash, passwordChangedAt: now, failedLoginAttempts: 0, lockedUntil: null },
      });
      // A pending reset link is stale once the password changed through the front door.
      await tx.passwordResetToken.updateMany({
        where: { userId: user.id, usedAt: null },
        data: { usedAt: now },
      });
      const revoked = await tx.session.updateMany({
        where: { userId: user.id, revokedAt: null, id: { not: auth.sessionId } },
        data: { revokedAt: now, revokedReason: 'password_changed' },
      });
      await this.audit.record(
        {
          action: 'identity.password.changed',
          actorUserId: user.id,
          organizationId: auth.organization?.id ?? null,
          targetType: 'user',
          targetId: user.id,
          metadata: { revokedSessions: revoked.count },
          meta,
        },
        tx,
      );
    });

    this.notifyPasswordChanged(user.email, 'change', now);
  }

  private async processResetRequest(email: string, meta: RequestMeta): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user || user.status !== 'ACTIVE') return;

    const now = this.clock.now();
    const recentRequests = await this.prisma.passwordResetToken.count({
      where: { userId: user.id, createdAt: { gt: new Date(now.getTime() - HOUR) } },
    });
    if (recentRequests >= RESET_REQUESTS_PER_HOUR) {
      await this.audit.record({
        action: 'identity.password.reset_requested',
        targetType: 'user',
        targetId: user.id,
        metadata: { outcome: 'throttled' },
        meta,
      });
      return;
    }

    const { token, hash } = generateOpaqueToken();
    await this.prisma.$transaction(async (tx) => {
      // Only the newest link works.
      await tx.passwordResetToken.updateMany({
        where: { userId: user.id, usedAt: null },
        data: { usedAt: now },
      });
      await tx.passwordResetToken.create({
        data: {
          userId: user.id,
          tokenHash: hash,
          expiresAt: addMilliseconds(now, RESET_TOKEN_TTL_MS),
          createdAt: now,
        },
      });
      await this.audit.record(
        {
          action: 'identity.password.reset_requested',
          targetType: 'user',
          targetId: user.id,
          metadata: { outcome: 'sent' },
          meta,
        },
        tx,
      );
    });

    await this.mailer.send(
      passwordResetEmail({
        to: user.email,
        link: this.webLink('/reset-password', { token }),
        expiresInMinutes: RESET_TOKEN_TTL_MS / MINUTE,
      }),
    );
  }

  private notifyPasswordChanged(to: string, cause: 'reset' | 'change', changedAt: Date): void {
    this.background.run('password-changed-notice', () =>
      this.mailer.send(
        passwordChangedEmail({
          to,
          cause,
          changedAt,
          secureAccountLink: this.webLink('/forgot-password'),
        }),
      ),
    );
  }

  private webLink(path: string, params: Record<string, string> = {}): string {
    const url = new URL(path, this.config.env.WEB_APP_URL);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    return url.toString();
  }
}
