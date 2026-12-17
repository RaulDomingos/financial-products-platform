import { createHmac } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Clock, MINUTE } from '../../../common/time/clock';
import { AppConfig } from '../../../config/app-config';
import { JWT_ALGORITHM, JWT_ISSUER } from '../access-token.service';

export const MFA_CHALLENGE_TTL_SECONDS = (5 * MINUTE) / 1000;
export const MFA_AUDIENCE = 'fpp-mfa';

export interface MfaChallenge {
  mfaToken: string;
  expiresIn: number;
}

export type MfaChallengeFailure = 'expired' | 'invalid';

export class MfaChallengeError extends Error {
  constructor(readonly reason: MfaChallengeFailure) {
    super(`MFA challenge ${reason}`);
    this.name = 'MfaChallengeError';
  }
}

/**
 * The token handed out after a correct password on an MFA account. It proves
 * "the password step is done" for five minutes and nothing else:
 *
 * - its own audience (`fpp-mfa`), so verification of access tokens ignores it;
 * - a signing key derived from the access-token secret but different from it,
 *   so even a bug in audience handling cannot make one token pass as the other;
 * - no `sid`, because no session exists yet.
 */
@Injectable()
export class MfaChallengeService {
  private readonly key: string;

  constructor(
    private readonly jwt: JwtService,
    config: AppConfig,
    private readonly clock: Clock,
  ) {
    this.key = createHmac('sha256', config.env.JWT_ACCESS_SECRET)
      .update('fpp:mfa-challenge:v1')
      .digest('base64url');
  }

  issue(userId: string): MfaChallenge {
    const mfaToken = this.jwt.sign(
      { sub: userId, typ: 'mfa', iat: this.nowInSeconds() },
      {
        secret: this.key,
        algorithm: JWT_ALGORITHM,
        issuer: JWT_ISSUER,
        audience: MFA_AUDIENCE,
        expiresIn: MFA_CHALLENGE_TTL_SECONDS,
      },
    );
    return { mfaToken, expiresIn: MFA_CHALLENGE_TTL_SECONDS };
  }

  /** Returns the user id the challenge was issued for. */
  verify(token: string): string {
    let payload: { sub?: unknown; typ?: unknown };
    try {
      payload = this.jwt.verify<{ sub?: unknown; typ?: unknown }>(token, {
        secret: this.key,
        algorithms: [JWT_ALGORITHM],
        issuer: JWT_ISSUER,
        audience: MFA_AUDIENCE,
        clockTimestamp: this.nowInSeconds(),
      });
    } catch (error) {
      throw new MfaChallengeError(
        error instanceof Error && error.name === 'TokenExpiredError' ? 'expired' : 'invalid',
      );
    }
    if (payload.typ !== 'mfa' || typeof payload.sub !== 'string') {
      throw new MfaChallengeError('invalid');
    }
    return payload.sub;
  }

  private nowInSeconds(): number {
    return Math.floor(this.clock.now().getTime() / 1000);
  }
}
