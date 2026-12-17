import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuditService } from '../src/modules/audit/audit.service';
import { createTestApp, type TestApp } from './support/test-app';

describe('audit log', () => {
  let t: TestApp;
  let audit: AuditService;

  beforeAll(async () => {
    t = await createTestApp();
    audit = t.app.get(AuditService);
  });
  afterAll(async () => {
    await t.close();
  });

  it('records an event with its request context and redacts secrets', async () => {
    const org = await t.prisma.organization.create({
      data: { name: 'Audit Org', slug: 'audit-org' },
    });

    await audit.record({
      action: 'organizations.organization.updated',
      organizationId: org.id,
      targetType: 'organization',
      targetId: org.id,
      metadata: { field: 'name', apiToken: 'must-not-leak' },
      meta: { ipAddress: '203.0.113.7', userAgent: 'vitest', requestId: 'req-1' },
    });

    const entry = await t.prisma.auditLog.findFirstOrThrow({ where: { organizationId: org.id } });
    expect(entry).toMatchObject({
      action: 'organizations.organization.updated',
      ipAddress: '203.0.113.7',
      requestId: 'req-1',
      metadata: { field: 'name', apiToken: '[REDACTED]' },
    });
  });

  it('commits with the business transaction and disappears when it rolls back', async () => {
    const committed = await t.prisma.$transaction(async (tx) => {
      await audit.record({ action: 'identity.login.succeeded', targetId: 'committed' }, tx);
      return true;
    });
    expect(committed).toBe(true);

    await expect(
      t.prisma.$transaction(async (tx) => {
        await audit.record({ action: 'identity.login.succeeded', targetId: 'rolled-back' }, tx);
        throw new Error('business failure');
      }),
    ).rejects.toThrow('business failure');

    const targets = await t.prisma.auditLog.findMany({
      where: { targetId: { in: ['committed', 'rolled-back'] } },
      select: { targetId: true },
    });
    expect(targets).toEqual([{ targetId: 'committed' }]);
  });

  it('is append-only: the database rejects UPDATE and DELETE', async () => {
    await audit.record({ action: 'identity.login.failed', targetId: 'immutable' });

    await expect(
      t.prisma.$executeRaw`UPDATE audit_logs SET action = 'tampered' WHERE target_id = 'immutable'`,
    ).rejects.toThrow(/append-only/);
    await expect(
      t.prisma.$executeRaw`DELETE FROM audit_logs WHERE target_id = 'immutable'`,
    ).rejects.toThrow(/append-only/);

    const entry = await t.prisma.auditLog.findFirstOrThrow({ where: { targetId: 'immutable' } });
    expect(entry.action).toBe('identity.login.failed');
  });
});
