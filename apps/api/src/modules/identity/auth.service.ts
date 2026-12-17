import { Injectable } from '@nestjs/common';
import type { LoginRequest, RegisterRequest } from '@fpp/contracts';
import { Prisma, PrismaClient, type User } from '@fpp/database';
import { PasswordHasher } from '../../common/crypto/password-hasher';
import { Problems } from '../../common/http/problem.exception';
import type { RequestMeta } from '../../common/http/request-meta';
import { addMilliseconds, Clock } from '../../common/time/clock';
import { AuditService } from '../audit/audit.service';
import { AccessTokenService } from './access-token.service';
import { lockoutDurationMs } from './lockout-policy';
import { SessionService, type IssuedRefreshToken } from './session.service';
import { createSlug } from './slug';

/** What a successful authentication hands to the HTTP layer. */
export interface AuthTokens {
  accessToken: string;
  expiresIn: number;
  refresh: IssuedRefreshToken;
}

const DEFAULT_ORGANIZATION_SETTINGS = { baseCurrency: 'USD', timezone: 'UTC' };

/** One message for every login failure: unknown email, wrong password, locked or disabled account. */
const invalidCredentials = () =>
  Problems.unauthorized('The email or password is incorrect.', 'invalid-credentials');

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly hasher: PasswordHasher,
    private readonly sessions: SessionService,
    private readonly accessTokens: AccessTokenService,
    private readonly audit: AuditService,
    private readonly clock: Clock,
  ) {}

  /**
   * Self-service sign-up: the user, their organization, the ORG_ADMIN membership
   * and the first session are created in ONE transaction. A failure at any step
   * (including the audit write) leaves nothing behind.
   */
  async register(input: RegisterRequest, meta: RequestMeta): Promise<AuthTokens> {
    if (await this.emailExists(input.email)) throw emailTaken();

    // Hash outside the transaction: it is slow and must not hold a connection open.
    const passwordHash = await this.hasher.hash(input.password);

    try {
      return await this.prisma.$transaction(async (tx) => {
        const now = this.clock.now();
        const user = await tx.user.create({
          data: {
            email: input.email,
            passwordHash,
            displayName: input.displayName,
            passwordChangedAt: now,
            createdAt: now,
          },
        });
        const organization = await tx.organization.create({
          data: {
            name: input.organizationName,
            slug: createSlug(input.organizationName),
            settings: DEFAULT_ORGANIZATION_SETTINGS,
            createdAt: now,
          },
        });
        await tx.membership.create({
          data: {
            organizationId: organization.id,
            userId: user.id,
            role: 'ORG_ADMIN',
            createdAt: now,
          },
        });
        const session = await this.sessions.open(tx, {
          userId: user.id,
          organizationId: organization.id,
          meta,
        });

        await this.audit.record(
          {
            action: 'identity.user.registered',
            actorUserId: user.id,
            organizationId: organization.id,
            targetType: 'user',
            targetId: user.id,
            meta,
          },
          tx,
        );
        await this.audit.record(
          {
            action: 'organizations.organization.created',
            actorUserId: user.id,
            organizationId: organization.id,
            targetType: 'organization',
            targetId: organization.id,
            metadata: { via: 'self_service_registration' },
            meta,
          },
          tx,
        );

        return this.toTokens(user.id, session);
      });
    } catch (error) {
      // Two concurrent sign-ups with the same email can both pass the pre-check.
      if (isUniqueViolation(error) && (await this.emailExists(input.email))) throw emailTaken();
      throw error;
    }
  }

  async login(input: LoginRequest, meta: RequestMeta): Promise<AuthTokens> {
    const user = await this.prisma.user.findUnique({ where: { email: input.email } });

    if (!user) {
      // Spend the same time as a real verification so response time does not reveal registered emails.
      await this.hasher.burn(input.password);
      await this.recordFailure('unknown_email', null, meta);
      throw invalidCredentials();
    }

    const now = this.clock.now();
    if (user.lockedUntil && user.lockedUntil > now) {
      await this.hasher.burn(input.password);
      await this.recordFailure('account_locked', user, meta);
      throw invalidCredentials();
    }

    if (!(await this.hasher.verify(user.passwordHash, input.password))) {
      await this.registerWrongPassword(user, now, meta);
      throw invalidCredentials();
    }
    if (user.status !== 'ACTIVE') {
      await this.recordFailure('account_disabled', user, meta);
      throw invalidCredentials();
    }

    // Upgrade hashes created under a weaker policy; this is the only moment the plaintext is available.
    const upgradedHash = this.hasher.needsRehash(user.passwordHash)
      ? await this.hasher.hash(input.password)
      : undefined;
    const membership = await this.prisma.membership.findFirst({
      where: { userId: user.id, organization: { status: 'ACTIVE' } },
      orderBy: { createdAt: 'asc' },
    });

    return this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: {
          failedLoginAttempts: 0,
          lockedUntil: null,
          ...(upgradedHash && { passwordHash: upgradedHash }),
        },
      });
      const session = await this.sessions.open(tx, {
        userId: user.id,
        organizationId: membership?.organizationId ?? null,
        meta,
      });
      await this.audit.record(
        {
          action: 'identity.login.succeeded',
          actorUserId: user.id,
          organizationId: membership?.organizationId ?? null,
          targetType: 'session',
          targetId: session.sessionId,
          metadata: { passwordRehashed: upgradedHash !== undefined },
          meta,
        },
        tx,
      );
      return this.toTokens(user.id, session);
    });
  }

  /** Issues an access token for a session the caller has just opened or rotated. */
  toTokens(
    userId: string,
    session: { sessionId: string; refresh: IssuedRefreshToken },
  ): AuthTokens {
    const { token, expiresIn } = this.accessTokens.sign({ userId, sessionId: session.sessionId });
    return { accessToken: token, expiresIn, refresh: session.refresh };
  }

  private async registerWrongPassword(user: User, now: Date, meta: RequestMeta): Promise<void> {
    const { failedLoginAttempts } = await this.prisma.user.update({
      where: { id: user.id },
      data: { failedLoginAttempts: { increment: 1 } },
      select: { failedLoginAttempts: true },
    });

    const lockMs = lockoutDurationMs(failedLoginAttempts);
    if (lockMs > 0) {
      await this.prisma.user.update({
        where: { id: user.id },
        data: { lockedUntil: addMilliseconds(now, lockMs) },
      });
      await this.audit.record({
        action: 'identity.login.locked',
        targetType: 'user',
        targetId: user.id,
        metadata: { failedAttempts: failedLoginAttempts, lockedForSeconds: lockMs / 1000 },
        meta,
      });
    }
    await this.recordFailure('wrong_password', user, meta);
  }

  private async recordFailure(reason: string, user: User | null, meta: RequestMeta): Promise<void> {
    await this.audit.record({
      action: 'identity.login.failed',
      // The caller is not authenticated, so the targeted account is the target, never the actor.
      ...(user && { targetType: 'user', targetId: user.id }),
      metadata: { reason },
      meta,
    });
  }

  private async emailExists(email: string): Promise<boolean> {
    return (await this.prisma.user.count({ where: { email } })) > 0;
  }
}

const emailTaken = () =>
  Problems.conflict('email-already-registered', 'An account with this email already exists.');

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}
