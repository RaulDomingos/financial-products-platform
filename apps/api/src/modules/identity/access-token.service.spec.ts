import { JwtService } from '@nestjs/jwt';
import { describe, expect, it } from 'vitest';
import { FixedClock } from '../../common/time/clock';
import { AppConfig } from '../../config/app-config';
import { parseEnv } from '../../config/env';
import {
  AccessTokenError,
  AccessTokenService,
  JWT_ALGORITHM,
  JWT_ISSUER,
} from './access-token.service';

const SECRET = 'unit-test-secret-that-is-at-least-32-bytes-long';
const env = parseEnv({
  DATABASE_URL: 'postgresql://fpp:fpp@localhost:5433/fpp',
  WEB_APP_URL: 'http://localhost:3000',
  JWT_ACCESS_SECRET: SECRET,
  MFA_ENCRYPTION_KEY: Buffer.alloc(32, 3).toString('base64'),
});
const claims = { userId: 'user-1', sessionId: 'session-1' };

function build(secret = SECRET, issuer = JWT_ISSUER, clock = new FixedClock(new Date())) {
  const jwt = new JwtService({
    secret,
    signOptions: { algorithm: JWT_ALGORITHM, issuer },
  });
  return { service: new AccessTokenService(jwt, new AppConfig(env), clock), clock };
}

function failureOf(action: () => unknown): string | undefined {
  try {
    action();
  } catch (error) {
    return error instanceof AccessTokenError ? error.reason : 'unexpected';
  }
  return undefined;
}

describe('AccessTokenService', () => {
  it('round-trips the user and session ids', () => {
    const { service } = build();
    const { token, expiresIn } = service.sign(claims);
    expect(expiresIn).toBe(900);
    expect(service.verify(token)).toEqual(claims);
  });

  it('expires exactly when the clock passes the ttl', () => {
    const { service, clock } = build();
    const { token } = service.sign(claims);
    clock.advance(899_000);
    expect(service.verify(token)).toEqual(claims);
    clock.advance(1_000);
    expect(failureOf(() => service.verify(token))).toBe('expired');
  });

  it('rejects a token signed with another secret', () => {
    const forged = build('another-secret-that-is-also-32-bytes-long!!').service.sign(claims).token;
    expect(failureOf(() => build().service.verify(forged))).toBe('invalid');
  });

  it('rejects a token from another issuer', () => {
    const foreign = build(SECRET, 'someone-else').service.sign(claims).token;
    expect(failureOf(() => build().service.verify(foreign))).toBe('invalid');
  });

  it('rejects an unsigned token that claims alg none', () => {
    const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    const unsigned = `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
      sub: 'user-1',
      sid: 'session-1',
      iss: JWT_ISSUER,
      iat: now,
      exp: now + 900,
    })}.`;
    expect(failureOf(() => build().service.verify(unsigned))).toBe('invalid');
  });

  it('rejects a payload that was edited after signing', () => {
    const { service } = build();
    const [header, , signature] = service.sign(claims).token.split('.');
    const edited = Buffer.from(
      JSON.stringify({ sub: 'admin', sid: 'session-1', iss: JWT_ISSUER }),
    ).toString('base64url');
    expect(failureOf(() => service.verify(`${header}.${edited}.${signature}`))).toBe('invalid');
  });

  it('rejects tokens without the expected claims and plain garbage', () => {
    const { service } = build();
    const jwt = new JwtService({ secret: SECRET, signOptions: { issuer: JWT_ISSUER } });
    expect(failureOf(() => service.verify(jwt.sign({ sub: 'user-1' })))).toBe('invalid');
    expect(failureOf(() => service.verify('not.a.token'))).toBe('invalid');
    expect(failureOf(() => service.verify(''))).toBe('invalid');
  });
});
