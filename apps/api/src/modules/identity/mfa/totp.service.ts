import { Injectable } from '@nestjs/common';
import { generate, generateSecret, generateURI, verify } from 'otplib';
import { Clock } from '../../../common/time/clock';

export const TOTP_ISSUER = 'Financial Products Platform';
/** Seconds of clock drift tolerated either way: the neighbouring 30 s step is accepted. */
const DRIFT_TOLERANCE_SECONDS = 30;

export type TotpResult = { valid: true; timeStep: number } | { valid: false };

/**
 * TOTP (RFC 6238) on top of otplib, driven by the injected Clock so verification
 * is testable at exact instants. Malformed tokens make otplib throw; here that
 * is just an invalid code, so callers have a single failure path.
 */
@Injectable()
export class TotpService {
  constructor(private readonly clock: Clock) {}

  generateSecret(): string {
    return generateSecret();
  }

  otpauthUrl(accountLabel: string, secret: string): string {
    return generateURI({ issuer: TOTP_ISSUER, label: accountLabel, secret });
  }

  /**
   * @param afterTimeStep the step of the last accepted code; anything at or before it is a replay.
   */
  async verify(secret: string, code: string, afterTimeStep?: number): Promise<TotpResult> {
    try {
      const result = await verify({
        secret,
        token: code,
        epoch: this.nowInSeconds(),
        epochTolerance: DRIFT_TOLERANCE_SECONDS,
        ...(afterTimeStep !== undefined && { afterTimeStep }),
      });
      // The functional API's result type also covers HOTP, which has no time step. Fail closed.
      return result.valid && 'timeStep' in result
        ? { valid: true, timeStep: result.timeStep }
        : { valid: false };
    } catch {
      return { valid: false };
    }
  }

  /** The code an authenticator would show at the given instant. Used by tests and tooling. */
  codeAt(secret: string, at: Date): Promise<string> {
    return generate({ secret, epoch: Math.floor(at.getTime() / 1000) });
  }

  private nowInSeconds(): number {
    return Math.floor(this.clock.now().getTime() / 1000);
  }
}
