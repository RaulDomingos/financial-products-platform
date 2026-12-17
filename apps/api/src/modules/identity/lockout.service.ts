import { Injectable } from '@nestjs/common';
import { PrismaClient } from '@fpp/database';
import type { RequestMeta } from '../../common/http/request-meta';
import { addMilliseconds } from '../../common/time/clock';
import { AuditService } from '../audit/audit.service';
import { lockoutDurationMs } from './lockout-policy';

/**
 * Failed-password bookkeeping shared by every place a password is checked
 * (login and change-password). One counter per account means an attacker
 * cannot get a separate guessing budget by switching endpoints.
 */
@Injectable()
export class LockoutService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly audit: AuditService,
  ) {}

  isLocked(user: { lockedUntil: Date | null }, now: Date): boolean {
    return user.lockedUntil !== null && user.lockedUntil > now;
  }

  /** Counts a failed attempt, locks the account when the policy says so, and audits the lock. */
  async registerFailure(userId: string, now: Date, meta: RequestMeta): Promise<void> {
    const { failedLoginAttempts } = await this.prisma.user.update({
      where: { id: userId },
      data: { failedLoginAttempts: { increment: 1 } },
      select: { failedLoginAttempts: true },
    });

    const lockMs = lockoutDurationMs(failedLoginAttempts);
    if (lockMs === 0) return;

    await this.prisma.user.update({
      where: { id: userId },
      data: { lockedUntil: addMilliseconds(now, lockMs) },
    });
    await this.audit.record({
      action: 'identity.login.locked',
      targetType: 'user',
      targetId: userId,
      metadata: { failedAttempts: failedLoginAttempts, lockedForSeconds: lockMs / 1000 },
      meta,
    });
  }
}
