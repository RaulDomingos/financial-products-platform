import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Clock } from '../../common/time/clock';
import { AppConfig } from '../../config/app-config';

export interface AccessTokenClaims {
  userId: string;
  sessionId: string;
}

export type AccessTokenFailure = 'expired' | 'invalid';

export class AccessTokenError extends Error {
  constructor(readonly reason: AccessTokenFailure) {
    super(`Access token ${reason}`);
    this.name = 'AccessTokenError';
  }
}

export const JWT_ISSUER = 'fpp-api';
export const JWT_ALGORITHM = 'HS256';

/**
 * Short-lived access tokens (ADR-006). The token carries only the user id
 * (`sub`) and the session id (`sid`): roles, memberships and revocation are
 * read from the database on every request, so they can never go stale inside
 * a token.
 *
 * Timestamps come from the injected Clock (not the system clock), so expiry is
 * testable. The algorithm and issuer are pinned on verification: a token that
 * claims `alg: none`, or a different algorithm, is rejected.
 */
@Injectable()
export class AccessTokenService {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: AppConfig,
    private readonly clock: Clock,
  ) {}

  sign(claims: AccessTokenClaims): { token: string; expiresIn: number } {
    const expiresIn = this.config.env.ACCESS_TOKEN_TTL_SECONDS;
    const token = this.jwt.sign(
      { sub: claims.userId, sid: claims.sessionId, iat: this.nowInSeconds() },
      { expiresIn },
    );
    return { token, expiresIn };
  }

  verify(token: string): AccessTokenClaims {
    let payload: { sub?: unknown; sid?: unknown };
    try {
      payload = this.jwt.verify<{ sub?: unknown; sid?: unknown }>(token, {
        algorithms: [JWT_ALGORITHM],
        issuer: JWT_ISSUER,
        clockTimestamp: this.nowInSeconds(),
      });
    } catch (error) {
      throw new AccessTokenError(
        error instanceof Error && error.name === 'TokenExpiredError' ? 'expired' : 'invalid',
      );
    }
    if (typeof payload.sub !== 'string' || typeof payload.sid !== 'string') {
      throw new AccessTokenError('invalid');
    }
    return { userId: payload.sub, sessionId: payload.sid };
  }

  private nowInSeconds(): number {
    return Math.floor(this.clock.now().getTime() / 1000);
  }
}
