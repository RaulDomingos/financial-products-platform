import { Injectable } from '@nestjs/common';
import type { MfaReauthRequest, MfaSetupResponse, RecoveryCodesResponse } from '@fpp/contracts';
import { PrismaClient, type User } from '@fpp/database';
import type { AuthContext } from '../../../common/auth/auth-context';
import { PasswordHasher } from '../../../common/crypto/password-hasher';
import { SecretBox } from '../../../common/crypto/secret-box';
import { Problems } from '../../../common/http/problem.exception';
import type { RequestMeta } from '../../../common/http/request-meta';
import { Clock } from '../../../common/time/clock';
import { AuditService } from '../../audit/audit.service';
import { AuthService, type AuthTokens } from '../auth.service';
import { LockoutService } from '../lockout.service';
import { MfaChallengeError, MfaChallengeService } from './mfa-challenge.service';
import { generateRecoveryCodes, hashRecoveryCode } from './recovery-codes';
import { TotpService } from './totp.service';

type ReauthPurpose = 'mfa_setup' | 'mfa_disable' | 'mfa_recovery_codes';

const accountLocked = () =>
  Problems.tooManyRequests('Too many failed attempts. Try again later.', 'account-locked');
const invalidMfaCode = () =>
  Problems.unauthorized('The verification code is incorrect.', 'invalid-mfa-code');
const invalidChallenge = (reason: 'expired' | 'invalid') =>
  reason === 'expired'
    ? Problems.unauthorized('The sign-in step expired. Sign in again.', 'mfa-token-expired')
    : Problems.unauthorized('The sign-in step is invalid. Sign in again.', 'invalid-mfa-token');

/**
 * Second-factor enrollment, management and login completion (ADR-008).
 *
 * Nothing here trusts an access token alone: starting enrollment needs the
 * password, switching MFA off or replacing recovery codes needs password and a
 * current code, and every wrong secret counts toward the account lockout.
 */
@Injectable()
export class MfaService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly clock: Clock,
    private readonly hasher: PasswordHasher,
    private readonly secrets: SecretBox,
    private readonly totp: TotpService,
    private readonly challenges: MfaChallengeService,
    private readonly lockout: LockoutService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
  ) {}

  // ------------------------------------------------------------------ enrollment

  /** Starts (or restarts) enrollment: stores a pending secret that is not active until confirmed. */
  async setup(
    auth: AuthContext,
    currentPassword: string,
    meta: RequestMeta,
  ): Promise<MfaSetupResponse> {
    const user = await this.reauthenticate(auth, currentPassword, 'mfa_setup', meta);
    if (user.mfaEnabledAt) throw alreadyEnabled();

    const secret = this.totp.generateSecret();
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { mfaPendingSecretEncrypted: this.secrets.encrypt(secret, user.id) },
      });
      await this.audit.record(
        {
          action: 'identity.mfa.setup_started',
          actorUserId: user.id,
          organizationId: auth.organization?.id ?? null,
          targetType: 'user',
          targetId: user.id,
          meta,
        },
        tx,
      );
    });

    return { secret, otpauthUrl: this.totp.otpauthUrl(user.email, secret) };
  }

  /**
   * Confirms enrollment with a code from the authenticator. Activates MFA,
   * issues the recovery codes and signs out the other sessions, which were
   * opened without the second factor.
   */
  async enable(auth: AuthContext, code: string, meta: RequestMeta): Promise<RecoveryCodesResponse> {
    const now = this.clock.now();
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: auth.userId } });
    if (user.mfaEnabledAt) throw alreadyEnabled();
    const pending = user.mfaPendingSecretEncrypted;
    if (!pending) {
      throw Problems.conflict(
        'mfa-setup-required',
        'Start the setup first to get a secret to scan.',
      );
    }

    const result = await this.totp.verify(this.secrets.decrypt(pending, user.id), code);
    if (!result.valid) {
      throw Problems.unprocessable('invalid-mfa-code', 'The verification code is incorrect.');
    }

    const issued = generateRecoveryCodes();
    await this.prisma.$transaction(async (tx) => {
      // Of two simultaneous confirmations, exactly one activates.
      const activated = await tx.user.updateMany({
        where: { id: user.id, mfaEnabledAt: null, mfaPendingSecretEncrypted: pending },
        data: {
          mfaSecretEncrypted: pending,
          mfaPendingSecretEncrypted: null,
          mfaEnabledAt: now,
          mfaLastUsedStep: BigInt(result.timeStep),
        },
      });
      if (activated.count === 0) throw alreadyEnabled();

      await tx.mfaRecoveryCode.deleteMany({ where: { userId: user.id } });
      await tx.mfaRecoveryCode.createMany({
        data: issued.map(({ hash }) => ({ userId: user.id, codeHash: hash, createdAt: now })),
      });
      const revoked = await tx.session.updateMany({
        where: { userId: user.id, revokedAt: null, id: { not: auth.sessionId } },
        data: { revokedAt: now, revokedReason: 'mfa_enabled' },
      });
      await this.audit.record(
        {
          action: 'identity.mfa.enabled',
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

    return { recoveryCodes: issued.map(({ code: recoveryCode }) => recoveryCode) };
  }

  async disable(auth: AuthContext, input: MfaReauthRequest, meta: RequestMeta): Promise<void> {
    const now = this.clock.now();
    const user = await this.requireFactor(auth, input, 'mfa_disable', meta);

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: {
          mfaSecretEncrypted: null,
          mfaPendingSecretEncrypted: null,
          mfaEnabledAt: null,
          mfaLastUsedStep: null,
        },
      });
      await tx.mfaRecoveryCode.deleteMany({ where: { userId: user.id } });
      const revoked = await tx.session.updateMany({
        where: { userId: user.id, revokedAt: null, id: { not: auth.sessionId } },
        data: { revokedAt: now, revokedReason: 'mfa_disabled' },
      });
      await this.audit.record(
        {
          action: 'identity.mfa.disabled',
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
  }

  /** Replaces all recovery codes. The old ones stop working immediately. */
  async regenerateRecoveryCodes(
    auth: AuthContext,
    input: MfaReauthRequest,
    meta: RequestMeta,
  ): Promise<RecoveryCodesResponse> {
    const now = this.clock.now();
    const user = await this.requireFactor(auth, input, 'mfa_recovery_codes', meta);
    const issued = generateRecoveryCodes();

    await this.prisma.$transaction(async (tx) => {
      await tx.mfaRecoveryCode.deleteMany({ where: { userId: user.id } });
      await tx.mfaRecoveryCode.createMany({
        data: issued.map(({ hash }) => ({ userId: user.id, codeHash: hash, createdAt: now })),
      });
      await this.audit.record(
        {
          action: 'identity.mfa.recovery_codes_regenerated',
          actorUserId: user.id,
          organizationId: auth.organization?.id ?? null,
          targetType: 'user',
          targetId: user.id,
          meta,
        },
        tx,
      );
    });

    return { recoveryCodes: issued.map(({ code }) => code) };
  }

  // ----------------------------------------------------------------------- login

  /** Second step of login with an authenticator code. */
  async verifyLogin(mfaToken: string, code: string, meta: RequestMeta): Promise<AuthTokens> {
    const user = await this.userForChallenge(mfaToken);
    if (!(await this.consumeTotp(user, code))) {
      await this.failLogin(user, 'wrong_mfa_code', meta);
    }
    return this.auth.completeLogin(user.id, meta, { method: 'totp' });
  }

  /** Second step of login with a single-use recovery code. */
  async recoveryLogin(
    mfaToken: string,
    recoveryCode: string,
    meta: RequestMeta,
  ): Promise<AuthTokens> {
    const now = this.clock.now();
    const user = await this.userForChallenge(mfaToken);

    // Atomic claim: a code works once, even if submitted twice at the same instant.
    const claimed = await this.prisma.mfaRecoveryCode.updateMany({
      where: { userId: user.id, codeHash: hashRecoveryCode(recoveryCode), usedAt: null },
      data: { usedAt: now },
    });
    if (claimed.count !== 1) await this.failLogin(user, 'wrong_recovery_code', meta);

    const remaining = await this.prisma.mfaRecoveryCode.count({
      where: { userId: user.id, usedAt: null },
    });
    await this.audit.record({
      action: 'identity.mfa.recovery_code_used',
      actorUserId: user.id,
      targetType: 'user',
      targetId: user.id,
      metadata: { remaining },
      meta,
    });
    return this.auth.completeLogin(user.id, meta, { method: 'recovery_code' });
  }

  // --------------------------------------------------------------------- helpers

  /** Password check for sensitive steps. Wrong passwords share the login lockout counter. */
  private async reauthenticate(
    auth: AuthContext,
    currentPassword: string,
    purpose: ReauthPurpose,
    meta: RequestMeta,
  ): Promise<User> {
    const now = this.clock.now();
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: auth.userId } });
    if (this.lockout.isLocked(user, now)) throw accountLocked();

    if (!(await this.hasher.verify(user.passwordHash, currentPassword))) {
      await this.rejectReauth(user, auth, purpose, 'password', meta);
      throw Problems.unprocessable(
        'invalid-current-password',
        'The current password is incorrect.',
      );
    }
    return user;
  }

  /** Password AND a current authenticator code, for switching MFA off or replacing recovery codes. */
  private async requireFactor(
    auth: AuthContext,
    input: MfaReauthRequest,
    purpose: ReauthPurpose,
    meta: RequestMeta,
  ): Promise<User> {
    const user = await this.reauthenticate(auth, input.currentPassword, purpose, meta);
    if (!user.mfaEnabledAt) {
      throw Problems.conflict('mfa-not-enabled', 'Multi-factor authentication is not enabled.');
    }
    if (!(await this.consumeTotp(user, input.code))) {
      await this.rejectReauth(user, auth, purpose, 'totp', meta);
      throw Problems.unprocessable('invalid-mfa-code', 'The verification code is incorrect.');
    }
    return user;
  }

  private async rejectReauth(
    user: User,
    auth: AuthContext,
    purpose: ReauthPurpose,
    factor: 'password' | 'totp',
    meta: RequestMeta,
  ): Promise<void> {
    await this.lockout.registerFailure(user.id, this.clock.now(), meta);
    await this.audit.record({
      action: 'identity.reauth.failed',
      actorUserId: user.id,
      organizationId: auth.organization?.id ?? null,
      targetType: 'user',
      targetId: user.id,
      metadata: { purpose, factor },
      meta,
    });
  }

  /**
   * Verifies an authenticator code and burns its time step. The step is claimed
   * with a conditional UPDATE, so the same code cannot succeed twice even when
   * submitted concurrently.
   */
  private async consumeTotp(user: User, code: string): Promise<boolean> {
    if (!user.mfaSecretEncrypted) return false;
    const secret = this.secrets.decrypt(user.mfaSecretEncrypted, user.id);
    const watermark = user.mfaLastUsedStep === null ? undefined : Number(user.mfaLastUsedStep);

    const result = await this.totp.verify(secret, code, watermark);
    if (!result.valid) return false;

    const step = BigInt(result.timeStep);
    const claimed = await this.prisma.user.updateMany({
      where: { id: user.id, OR: [{ mfaLastUsedStep: null }, { mfaLastUsedStep: { lt: step } }] },
      data: { mfaLastUsedStep: step },
    });
    return claimed.count === 1;
  }

  /** Resolves the account behind a challenge token, refusing anything that is not a live MFA login. */
  private async userForChallenge(mfaToken: string): Promise<User> {
    let userId: string;
    try {
      userId = this.challenges.verify(mfaToken);
    } catch (error) {
      throw invalidChallenge(error instanceof MfaChallengeError ? error.reason : 'invalid');
    }

    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || user.status !== 'ACTIVE' || !user.mfaEnabledAt) throw invalidChallenge('invalid');
    // The caller already proved the password, so naming the lock reveals nothing new.
    if (this.lockout.isLocked(user, this.clock.now())) throw accountLocked();
    return user;
  }

  private async failLogin(user: User, reason: string, meta: RequestMeta): Promise<never> {
    await this.lockout.registerFailure(user.id, this.clock.now(), meta);
    await this.audit.record({
      action: 'identity.login.failed',
      targetType: 'user',
      targetId: user.id,
      metadata: { reason },
      meta,
    });
    throw invalidMfaCode();
  }
}

const alreadyEnabled = () =>
  Problems.conflict('mfa-already-enabled', 'Multi-factor authentication is already enabled.');
