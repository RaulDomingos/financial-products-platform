import { Injectable } from '@nestjs/common';
import { type AuditAction, type AuditLogPage, type AuditLogQuery } from '@fpp/contracts';
import { PrismaClient } from '@fpp/database';

/**
 * Reads the audit log of ONE organization. The organization is a required
 * argument and part of every query, so there is no code path that lists
 * entries across tenants. Entries are ordered newest first by their UUIDv7 id,
 * which is time-ordered, so the id doubles as the pagination cursor.
 */
@Injectable()
export class AuditQueryService {
  constructor(private readonly prisma: PrismaClient) {}

  async list(organizationId: string, query: AuditLogQuery): Promise<AuditLogPage> {
    const rows = await this.prisma.auditLog.findMany({
      where: {
        organizationId,
        ...(query.actionPrefix && { action: { startsWith: query.actionPrefix } }),
        ...(query.cursor && { id: { lt: query.cursor } }),
      },
      include: { actor: { select: { id: true, displayName: true } } },
      orderBy: { id: 'desc' },
      take: query.limit + 1,
    });

    const page = rows.slice(0, query.limit);
    return {
      data: page.map((row) => ({
        id: row.id,
        // Every row was written through the typed catalog, so the stored string is a known action.
        action: row.action as AuditAction,
        actor: row.actor ? { userId: row.actor.id, displayName: row.actor.displayName } : null,
        targetType: row.targetType,
        targetId: row.targetId,
        metadata: row.metadata as Record<string, unknown>,
        ipAddress: row.ipAddress,
        createdAt: row.createdAt.toISOString(),
      })),
      nextCursor: rows.length > query.limit ? (page.at(-1)?.id ?? null) : null,
    };
  }
}
