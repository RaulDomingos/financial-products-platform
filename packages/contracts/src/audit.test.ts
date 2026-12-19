import { describe, expect, it } from 'vitest';
import { AUDIT_ACTIONS, auditLogQuerySchema } from './audit';

describe('audit action catalog', () => {
  it('names every action <context>.<entity>.<verb> in lower snake case', () => {
    for (const action of AUDIT_ACTIONS) {
      expect(action).toMatch(/^[a-z]+\.[a-z_]+\.[a-z_]+$/);
    }
  });

  it('has no duplicates', () => {
    expect(new Set(AUDIT_ACTIONS).size).toBe(AUDIT_ACTIONS.length);
  });

  it('includes the session lifecycle events', () => {
    expect(AUDIT_ACTIONS).toEqual(
      expect.arrayContaining([
        'identity.session.revoked',
        'identity.session.reuse_detected',
        'identity.session.organization_switched',
      ]),
    );
  });

  it('records platform-administrator actions on accounts', () => {
    expect(AUDIT_ACTIONS).toContain('identity.mfa.reset_by_admin');
  });
});

describe('auditLogQuerySchema', () => {
  it('applies a default page size and coerces query strings', () => {
    expect(auditLogQuerySchema.parse({}).limit).toBe(25);
    expect(auditLogQuerySchema.parse({ limit: '50' }).limit).toBe(50);
  });

  it('bounds the page size and the prefix filter', () => {
    expect(auditLogQuerySchema.safeParse({ limit: '101' }).success).toBe(false);
    expect(auditLogQuerySchema.safeParse({ actionPrefix: "x'; DROP TABLE" }).success).toBe(false);
    expect(auditLogQuerySchema.safeParse({ actionPrefix: 'identity.' }).success).toBe(true);
  });
});
