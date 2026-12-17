import { createHash } from 'node:crypto';
import { type ExecutionContext, Injectable } from '@nestjs/common';
import { ThrottlerGuard, type ThrottlerLimitDetail } from '@nestjs/throttler';
import type { Response } from 'express';

/**
 * Per-client rate limiting with two adjustments to the stock guard:
 *
 * 1. One counter per client and budget, shared by every route. The stock guard
 *    keys counters by route handler, so an attacker would get a fresh password-
 *    guessing budget on each credential endpoint instead of one shared budget.
 * 2. A standard `Retry-After` header. The stock guard only emits a suffixed
 *    variant for named throttlers (`Retry-After-strict`), which HTTP clients
 *    and browsers do not recognize.
 */
@Injectable()
export class ClientThrottlerGuard extends ThrottlerGuard {
  protected override generateKey(
    _context: ExecutionContext,
    tracker: string,
    name: string,
  ): string {
    return createHash('sha256').update(`${name}:${tracker}`).digest('hex');
  }

  protected override async throwThrottlingException(
    context: ExecutionContext,
    detail: ThrottlerLimitDetail,
  ): Promise<void> {
    const seconds = Math.max(1, detail.isBlocked ? detail.timeToBlockExpire : detail.timeToExpire);
    context.switchToHttp().getResponse<Response>().setHeader('Retry-After', String(seconds));
    await super.throwThrottlingException(context, detail);
  }
}
