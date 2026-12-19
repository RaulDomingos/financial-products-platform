import { Injectable } from '@nestjs/common';
import { PrismaClient } from '@fpp/database';
import type { AuthContext } from '../../common/auth/auth-context';
import { Problems } from '../../common/http/problem.exception';
import type { RequestMeta } from '../../common/http/request-meta';
import { BackgroundTasks } from '../../common/tasks/background-tasks';
import { Clock } from '../../common/time/clock';
import { AppConfig } from '../../config/app-config';
import { Mailer } from '../../infrastructure/mail/mailer';
import { mfaResetByAdminEmail } from '../../infrastructure/mail/mail-templates';
import { AuditService } from '../audit/audit.service';

/**
 * Account recovery for the platform operator (ADR-010): the one way back in
 * for a user who lost both their authenticator and their recovery codes.
 * Because that is also what a social-engineering attacker asks for, the reset
 * is justified in writing, audited, revokes every session and tells the user.
 */
@Injectable()
export class AdminUsersService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly config: AppConfig,
    private readonly mailer: Mailer,
    private readonly background: BackgroundTasks,
  ) {}

  async resetMfa(
    auth: AuthContext,
    targetUserId: string,
    reason: string,
    meta: RequestMeta,
  ): Promise<void> {
    // Self-service exists and needs the factors. An operator must not be able to
    // weaken their own account through the operator path.
    if (targetUserId === auth.userId) {
      throw Problems.unprocessable(
        'cannot-reset-own-mfa',
        'You cannot reset your own two-step verification here. Use your security settings.',
      );
    }

    const now = this.clock.now();
    const email = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({ where: { id: targetUserId } });
      if (!user) throw Problems.notFound('User');

      // Conditional, so two simultaneous resets cannot both claim to have removed the factor.
      const cleared = await tx.user.updateMany({
        where: { id: user.id, mfaEnabledAt: { not: null } },
        data: {
          mfaSecretEncrypted: null,
          mfaPendingSecretEncrypted: null,
          mfaEnabledAt: null,
          mfaLastUsedStep: null,
        },
      });
      if (cleared.count === 0) {
        throw Problems.conflict(
          'mfa-not-enabled',
          'This user does not have two-step verification enabled.',
        );
      }

      await tx.mfaRecoveryCode.deleteMany({ where: { userId: user.id } });
      // A reset must never leave a live (possibly attacker-held) session behind.
      const revoked = await tx.session.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: now, revokedReason: 'mfa_reset_by_admin' },
      });
      await this.audit.record(
        {
          action: 'identity.mfa.reset_by_admin',
          actorUserId: auth.userId,
          organizationId: null,
          targetType: 'user',
          targetId: user.id,
          metadata: { reason, revokedSessions: revoked.count },
          meta,
        },
        tx,
      );
      return user.email;
    });

    this.background.run('mfa-reset-notice', () =>
      this.mailer.send(
        mfaResetByAdminEmail({
          to: email,
          resetAt: now,
          secureAccountLink: new URL('/forgot-password', this.config.env.WEB_APP_URL).toString(),
        }),
      ),
    );
  }
}
