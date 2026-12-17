import { Injectable } from '@nestjs/common';
import type { AuditAction } from '@fpp/contracts';
import { Prisma, PrismaClient } from '@fpp/database';
import type { RequestMeta } from '../../common/http/request-meta';

export interface AuditEvent {
  action: AuditAction;
  organizationId?: string | null;
  actorUserId?: string | null;
  targetType?: string;
  targetId?: string;
  /** Non-sensitive context (old/new role, session id...). Never secrets. */
  metadata?: Record<string, unknown>;
  meta?: RequestMeta;
}

/** Keys that must never reach the log, even if a caller passes them by mistake. */
const SENSITIVE_KEY = /pass(word)?|token|secret|code|authorization|cookie|hash/i;

export function redactMetadata(metadata: Record<string, unknown>): Prisma.InputJsonObject {
  const entries = Object.entries(metadata).map(([key, value]): [string, Prisma.InputJsonValue] => [
    key,
    SENSITIVE_KEY.test(key) ? '[REDACTED]' : (value as Prisma.InputJsonValue),
  ]);
  return Object.fromEntries(entries);
}

/**
 * Writes security- and business-relevant events to the append-only audit log.
 *
 * Pass the active transaction client as `tx` when the event describes a change
 * made in that transaction: the entry then commits or rolls back together with
 * the change, so the log can never claim something that did not happen (or miss
 * something that did). Without `tx` the entry is written immediately, which is
 * right for events whose business transaction already failed, such as a
 * rejected login.
 */
@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaClient) {}

  async record(event: AuditEvent, tx?: Prisma.TransactionClient): Promise<void> {
    const client = tx ?? this.prisma;
    await client.auditLog.create({
      data: {
        action: event.action,
        organizationId: event.organizationId ?? null,
        actorUserId: event.actorUserId ?? null,
        targetType: event.targetType ?? null,
        targetId: event.targetId?.slice(0, 64) ?? null,
        metadata: redactMetadata(event.metadata ?? {}),
        ipAddress: event.meta?.ipAddress ?? null,
        userAgent: event.meta?.userAgent ?? null,
        requestId: event.meta?.requestId ?? null,
      },
    });
  }
}
