import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type AcceptInvitationRequest,
  type CreateInvitationRequest,
  type Invitation,
  type InvitationPreview,
  type InvitationStatus,
  newAccountPasswordSchema,
} from '@fpp/contracts';
import { Prisma, PrismaClient } from '@fpp/database';
import { type AuthContext, requireOrganization } from '../../common/auth/auth-context';
import { PasswordHasher } from '../../common/crypto/password-hasher';
import { generateOpaqueToken, hashToken } from '../../common/crypto/tokens';
import { ProblemException, Problems } from '../../common/http/problem.exception';
import type { RequestMeta } from '../../common/http/request-meta';
import { BackgroundTasks } from '../../common/tasks/background-tasks';
import { addMilliseconds, Clock, DAY, HOUR } from '../../common/time/clock';
import { AppConfig } from '../../config/app-config';
import { Mailer } from '../../infrastructure/mail/mailer';
import { invitationEmail } from '../../infrastructure/mail/mail-templates';
import { AuditService } from '../audit/audit.service';
import { LockoutService } from '../identity/lockout.service';

/** Unknown, used, revoked, expired and suspended-organization invitations are indistinguishable. */
const invalidInvitation = () =>
  new ProblemException(
    HttpStatus.NOT_FOUND,
    'invalid-invitation',
    'Not found',
    'This invitation is invalid or has expired.',
  );

const alreadyMember = () =>
  Problems.conflict('already-a-member', 'This person is already a member of the organization.');

interface InvitationRow {
  id: string;
  email: string;
  role: Invitation['role'];
  expiresAt: Date;
  acceptedAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
  invitedBy: { id: string; displayName: string };
}

/**
 * Inviting people into an organization by email, and accepting those invitations.
 *
 * An invitation is a single-use, expiring, hashed token tied to one email and
 * one role. The role is fixed when the invitation is created by someone who may
 * manage members, so accepting can never raise anyone's privileges.
 *
 * Accepting does NOT sign anyone in. The token proves access to a mailbox, not
 * to the second factor of an existing account, so the person signs in
 * afterwards through the normal flow.
 */
@Injectable()
export class InvitationsService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly clock: Clock,
    private readonly config: AppConfig,
    private readonly hasher: PasswordHasher,
    private readonly lockout: LockoutService,
    private readonly audit: AuditService,
    private readonly mailer: Mailer,
    private readonly background: BackgroundTasks,
  ) {}

  // ----------------------------------------------------------------- administrators

  async create(
    auth: AuthContext,
    input: CreateInvitationRequest,
    meta: RequestMeta,
  ): Promise<Invitation> {
    const organization = requireOrganization(auth);
    const now = this.clock.now();

    const recent = await this.prisma.invitation.count({
      where: {
        organizationId: organization.id,
        createdAt: { gt: new Date(now.getTime() - HOUR) },
      },
    });
    if (recent >= this.config.env.INVITATION_RATE_LIMIT_PER_HOUR) {
      throw Problems.tooManyRequests(
        'This organization has sent too many invitations this hour. Try again later.',
        'invitation-limit',
      );
    }

    const existingMember = await this.prisma.membership.findFirst({
      where: { organizationId: organization.id, user: { email: input.email } },
      select: { id: true },
    });
    if (existingMember) throw alreadyMember();

    const inviter = await this.prisma.user.findUniqueOrThrow({
      where: { id: auth.userId },
      select: { id: true, displayName: true },
    });
    const { token, hash } = generateOpaqueToken();
    const ttlDays = this.config.env.INVITATION_TTL_DAYS;

    const created = await this.prisma.$transaction(async (tx) => {
      // Only the newest invitation to an address works; sending again is "resend".
      const superseded = await tx.invitation.updateMany({
        where: {
          organizationId: organization.id,
          email: input.email,
          acceptedAt: null,
          revokedAt: null,
        },
        data: { revokedAt: now },
      });
      const invitation = await tx.invitation.create({
        data: {
          organizationId: organization.id,
          email: input.email,
          role: input.role,
          tokenHash: hash,
          invitedById: inviter.id,
          expiresAt: addMilliseconds(now, ttlDays * DAY),
          createdAt: now,
        },
        include: { invitedBy: { select: { id: true, displayName: true } } },
      });
      await this.audit.record(
        {
          action: 'organizations.invitation.created',
          actorUserId: auth.userId,
          organizationId: organization.id,
          targetType: 'invitation',
          targetId: invitation.id,
          metadata: {
            invitedEmail: input.email,
            role: input.role,
            supersededInvitations: superseded.count,
          },
          meta,
        },
        tx,
      );
      return invitation;
    });

    this.background.run('invitation-email', () =>
      this.mailer.send(
        invitationEmail({
          to: input.email,
          organizationName: organization.name,
          inviterName: inviter.displayName,
          role: input.role,
          link: this.acceptLink(token),
          expiresInDays: ttlDays,
        }),
      ),
    );

    return this.toInvitation(created, now);
  }

  async list(auth: AuthContext): Promise<Invitation[]> {
    const organization = requireOrganization(auth);
    const now = this.clock.now();
    const rows = await this.prisma.invitation.findMany({
      where: { organizationId: organization.id },
      include: { invitedBy: { select: { id: true, displayName: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 200,
    });
    return rows.map((row) => this.toInvitation(row, now));
  }

  async revoke(auth: AuthContext, invitationId: string, meta: RequestMeta): Promise<void> {
    const organization = requireOrganization(auth);
    const now = this.clock.now();

    await this.prisma.$transaction(async (tx) => {
      // The lookup is by id AND organization: another tenant's invitation is simply "not found".
      const invitation = await tx.invitation.findFirst({
        where: { id: invitationId, organizationId: organization.id },
      });
      if (!invitation) throw Problems.notFound('Invitation');

      const revoked = await tx.invitation.updateMany({
        where: { id: invitation.id, acceptedAt: null, revokedAt: null },
        data: { revokedAt: now },
      });
      if (revoked.count === 0) {
        throw Problems.conflict(
          'invitation-not-pending',
          'This invitation was already accepted or revoked.',
        );
      }
      await this.audit.record(
        {
          action: 'organizations.invitation.revoked',
          actorUserId: auth.userId,
          organizationId: organization.id,
          targetType: 'invitation',
          targetId: invitation.id,
          metadata: { invitedEmail: invitation.email },
          meta,
        },
        tx,
      );
    });
  }

  // ------------------------------------------------------------------ the invitee

  async preview(token: string): Promise<InvitationPreview> {
    const invitation = await this.findUsable(token);
    const account = await this.prisma.user.findUnique({
      where: { email: invitation.email },
      select: { id: true },
    });
    return {
      organizationName: invitation.organization.name,
      email: invitation.email,
      role: invitation.role,
      expiresAt: invitation.expiresAt.toISOString(),
      accountExists: account !== null,
    };
  }

  async accept(input: AcceptInvitationRequest, meta: RequestMeta): Promise<void> {
    const invitation = await this.findUsable(input.token);
    const existing = await this.prisma.user.findUnique({ where: { email: invitation.email } });

    if (existing) {
      await this.acceptAsExistingAccount(invitation, existing, input.password, meta);
    } else {
      await this.acceptAsNewAccount(invitation, input, meta);
    }
  }

  private async acceptAsExistingAccount(
    invitation: UsableInvitation,
    user: { id: string; status: string; passwordHash: string; lockedUntil: Date | null },
    password: string,
    meta: RequestMeta,
  ): Promise<void> {
    const now = this.clock.now();
    // A disabled account looks like an invalid invitation: nothing about it is revealed.
    if (user.status !== 'ACTIVE') throw invalidInvitation();
    if (this.lockout.isLocked(user, now)) {
      throw Problems.tooManyRequests(
        'Too many failed attempts. Try again later.',
        'account-locked',
      );
    }

    if (!(await this.hasher.verify(user.passwordHash, password))) {
      // Shares the login counter: the token must not buy extra password guesses.
      await this.lockout.registerFailure(user.id, now, meta);
      await this.audit.record({
        action: 'identity.reauth.failed',
        actorUserId: user.id,
        targetType: 'invitation',
        targetId: invitation.id,
        metadata: { purpose: 'invitation_accept', factor: 'password' },
        meta,
      });
      throw Problems.unauthorized('The password is incorrect.', 'invalid-credentials');
    }

    const alreadyIn = await this.prisma.membership.findUnique({
      where: {
        organizationId_userId: { organizationId: invitation.organizationId, userId: user.id },
      },
      select: { id: true },
    });
    if (alreadyIn) throw alreadyMember();

    await this.prisma.$transaction(async (tx) => {
      await this.claim(tx, invitation, now, user.id);
      await tx.membership.create({
        data: {
          organizationId: invitation.organizationId,
          userId: user.id,
          role: invitation.role,
          createdAt: now,
        },
      });
      await this.recordAccepted(tx, invitation, user.id, false, meta);
    });
  }

  private async acceptAsNewAccount(
    invitation: UsableInvitation,
    input: AcceptInvitationRequest,
    meta: RequestMeta,
  ): Promise<void> {
    const now = this.clock.now();
    const displayName = input.displayName;
    const policy = newAccountPasswordSchema.safeParse(input.password);
    const problems = [
      ...(displayName === undefined
        ? [{ path: 'displayName', message: 'Required to create your account' }]
        : []),
      ...(policy.success
        ? []
        : policy.error.issues.map((issue) => ({ path: 'password', message: issue.message }))),
    ];
    if (problems.length > 0 || displayName === undefined) {
      throw new ProblemException(
        HttpStatus.BAD_REQUEST,
        'validation-failed',
        'Validation failed',
        'Creating your account needs a display name and a password of 12 to 128 characters.',
        problems,
      );
    }

    // Hash outside the transaction: it is slow and must not hold a connection.
    const passwordHash = await this.hasher.hash(input.password);

    try {
      await this.prisma.$transaction(async (tx) => {
        // Claim first. Of two simultaneous acceptances the second waits here, then finds the
        // invitation consumed and stops before it creates anything.
        await this.claim(tx, invitation, now);
        const user = await tx.user.create({
          data: {
            email: invitation.email,
            passwordHash,
            displayName,
            passwordChangedAt: now,
            createdAt: now,
          },
        });
        await tx.invitation.update({
          where: { id: invitation.id },
          data: { acceptedById: user.id },
        });
        await tx.membership.create({
          data: {
            organizationId: invitation.organizationId,
            userId: user.id,
            role: invitation.role,
            createdAt: now,
          },
        });
        await this.audit.record(
          {
            action: 'identity.user.registered',
            actorUserId: user.id,
            organizationId: invitation.organizationId,
            targetType: 'user',
            targetId: user.id,
            metadata: { via: 'invitation' },
            meta,
          },
          tx,
        );
        await this.recordAccepted(tx, invitation, user.id, true, meta);
      });
    } catch (error) {
      // Someone registered the same address between our check and our insert.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw Problems.conflict(
          'email-already-registered',
          'An account with this email already exists. Open the invitation again to sign in and accept it.',
        );
      }
      throw error;
    }
  }

  // --------------------------------------------------------------------- helpers

  /** Finds an invitation that can still be accepted, or throws the one opaque error. */
  private async findUsable(token: string): Promise<UsableInvitation> {
    const now = this.clock.now();
    const invitation = await this.prisma.invitation.findUnique({
      where: { tokenHash: hashToken(token) },
      include: { organization: true },
    });
    if (
      !invitation ||
      invitation.acceptedAt ||
      invitation.revokedAt ||
      invitation.expiresAt <= now ||
      invitation.organization.status !== 'ACTIVE'
    ) {
      throw invalidInvitation();
    }
    return invitation;
  }

  /**
   * Atomically consumes the invitation. Throws the opaque error if someone else
   * already did, which is how two simultaneous acceptances resolve to one winner.
   */
  private async claim(
    tx: Prisma.TransactionClient,
    invitation: UsableInvitation,
    now: Date,
    acceptedById?: string,
  ): Promise<void> {
    const claimed = await tx.invitation.updateMany({
      where: { id: invitation.id, acceptedAt: null, revokedAt: null, expiresAt: { gt: now } },
      data: { acceptedAt: now, ...(acceptedById && { acceptedById }) },
    });
    if (claimed.count === 0) throw invalidInvitation();
  }

  private recordAccepted(
    tx: Prisma.TransactionClient,
    invitation: UsableInvitation,
    userId: string,
    newAccount: boolean,
    meta: RequestMeta,
  ): Promise<void> {
    return this.audit.record(
      {
        action: 'organizations.invitation.accepted',
        actorUserId: userId,
        organizationId: invitation.organizationId,
        targetType: 'invitation',
        targetId: invitation.id,
        metadata: { role: invitation.role, newAccount },
        meta,
      },
      tx,
    );
  }

  private acceptLink(token: string): string {
    const url = new URL('/invitations/accept', this.config.env.WEB_APP_URL);
    url.searchParams.set('token', token);
    return url.toString();
  }

  private toInvitation(row: InvitationRow, now: Date): Invitation {
    return {
      id: row.id,
      email: row.email,
      role: row.role,
      status: statusOf(row, now),
      invitedBy: { userId: row.invitedBy.id, displayName: row.invitedBy.displayName },
      expiresAt: row.expiresAt.toISOString(),
      createdAt: row.createdAt.toISOString(),
    };
  }
}

type UsableInvitation = Prisma.InvitationGetPayload<{ include: { organization: true } }>;

function statusOf(row: InvitationRow, now: Date): InvitationStatus {
  if (row.acceptedAt) return 'ACCEPTED';
  if (row.revokedAt) return 'REVOKED';
  if (row.expiresAt <= now) return 'EXPIRED';
  return 'PENDING';
}
