import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';

/** Who and what made a request, recorded with audit events and sessions. */
export interface RequestMeta {
  ipAddress: string | null;
  userAgent: string | null;
  requestId: string | null;
}

const MAX_IP = 45; // longest textual IPv6 address
const MAX_USER_AGENT = 512;

export function extractRequestMeta(request: Request & { id?: unknown }): RequestMeta {
  const userAgent = request.headers['user-agent'];
  return {
    // request.ip honors the configured trust-proxy hops, so it is the client, not the load balancer.
    ipAddress: request.ip ? request.ip.slice(0, MAX_IP) : null,
    userAgent: typeof userAgent === 'string' ? userAgent.slice(0, MAX_USER_AGENT) : null,
    requestId:
      typeof request.id === 'string' || typeof request.id === 'number'
        ? String(request.id).slice(0, 64)
        : null,
  };
}

export const Meta = createParamDecorator((_data: unknown, context: ExecutionContext) =>
  extractRequestMeta(context.switchToHttp().getRequest<Request>()),
);
