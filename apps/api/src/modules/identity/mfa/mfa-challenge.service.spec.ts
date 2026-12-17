import { JwtService } from '@nestjs/jwt';
import { describe, expect, it } from 'vitest';
import { FixedClock, MINUTE, SECOND } from '../../../common/time/clock';
import { AppConfig } from '../../../config/app-config';
import { parseEnv } from '../../../config/env';
import { AccessTokenService, JWT_ALGORITHM, JWT_ISSUER } from '../access-token.service';
import { MfaChallengeError, MfaChallengeService } from './mfa-challenge.service';

const SECRET = 'unit-test-secret-that-is-at-least-32-bytes-long';
const config = new AppConfig(
  parseEnv({
    DATABASE_URL: 'postgresql://fpp:fpp@localhost:5433/fpp',
    WEB_APP_URL: 'http://localhost:3000',
    JWT_ACCESS_SECRET: SECRET,
    MFA_ENCRYPTION_KEY: Buffer.alloc(32, 3).toString('base64'),
  }),
);

function build() {
  const clock = new FixedClock(new Date());
  const jwt = new JwtService({
    secret: SECRET,
    signOptions: { algorithm: JWT_ALGORITHM, issuer: JWT_ISSUER },
  });
  return {
    clock,
    jwt,
    challenges: new MfaChallengeService(jwt, config, clock),
    accessTokens: new AccessTokenService(jwt, config, clock),
  };
}

function failureOf(action: () => unknown): string | undefined {
  try {
    action();
  } catch (error) {
    return error instanceof MfaChallengeError ? error.reason : 'unexpected';
  }
  return undefined;
}

describe('MfaChallengeService', () => {
  it('round-trips the user id and lasts five minutes', () => {
    const { challenges, clock } = build();
    const { mfaToken, expiresIn } = challenges.issue('user-1');
    expect(expiresIn).toBe(300);
    expect(challenges.verify(mfaToken)).toBe('user-1');

    clock.advance(5 * MINUTE - SECOND);
    expect(challenges.verify(mfaToken)).toBe('user-1');
    clock.advance(SECOND);
    expect(failureOf(() => challenges.verify(mfaToken))).toBe('expired');
  });

  it('is useless as an access token', () => {
    const { challenges, accessTokens } = build();
    const { mfaToken } = challenges.issue('user-1');
    expect(() => accessTokens.verify(mfaToken)).toThrow();
  });

  it('cannot be forged from an access token', () => {
    const { challenges, accessTokens } = build();
    const { token } = accessTokens.sign({ userId: 'user-1', sessionId: 'session-1' });
    expect(failureOf(() => challenges.verify(token))).toBe('invalid');
  });

  it('is signed with a key that differs from the access-token secret', () => {
    const { challenges, jwt } = build();
    const { mfaToken } = challenges.issue('user-1');
    // The access-token secret alone must not validate it, even with the right audience.
    expect(() => {
      jwt.verify<object>(mfaToken, { secret: SECRET, audience: 'fpp-mfa', issuer: JWT_ISSUER });
    }).toThrow();
  });

  it('rejects tokens with the wrong audience or no mfa type, tampering and garbage', () => {
    const { challenges, jwt } = build();
    const key = (challenges as unknown as { key: string }).key;
    const sign = (payload: object, audience: string) =>
      jwt.sign(payload, { secret: key, audience, issuer: JWT_ISSUER, expiresIn: 300 });

    expect(failureOf(() => challenges.verify(sign({ sub: 'u', typ: 'mfa' }, 'someone-else')))).toBe(
      'invalid',
    );
    expect(failureOf(() => challenges.verify(sign({ sub: 'u' }, 'fpp-mfa')))).toBe('invalid');
    expect(failureOf(() => challenges.verify(sign({ sub: 'u', typ: 'access' }, 'fpp-mfa')))).toBe(
      'invalid',
    );

    const [header, , signature] = challenges.issue('user-1').mfaToken.split('.');
    const edited = Buffer.from(JSON.stringify({ sub: 'admin', typ: 'mfa' })).toString('base64url');
    expect(failureOf(() => challenges.verify(`${header}.${edited}.${signature}`))).toBe('invalid');
    expect(failureOf(() => challenges.verify('garbage'))).toBe('invalid');
  });
});
