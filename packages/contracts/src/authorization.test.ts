import { describe, expect, it } from 'vitest';
import {
  ORGANIZATION_ROLES,
  PERMISSIONS,
  permissionsForRole,
  roleHasPermission,
} from './authorization';

describe('role permission matrix', () => {
  it('grants every permission to organization administrators', () => {
    expect(permissionsForRole('ORG_ADMIN')).toEqual([...PERMISSIONS]);
  });

  it('keeps read-only users strictly read-only', () => {
    const granted = permissionsForRole('VIEWER');
    expect(granted.every((permission) => permission.endsWith(':read'))).toBe(true);
    expect(granted).not.toContain('audit:read');
  });

  it('reserves member management and audit access to organization administrators', () => {
    for (const role of ORGANIZATION_ROLES.filter((r) => r !== 'ORG_ADMIN')) {
      expect(roleHasPermission(role, 'members:manage')).toBe(false);
      expect(roleHasPermission(role, 'organization:update')).toBe(false);
      expect(roleHasPermission(role, 'audit:read')).toBe(false);
    }
  });

  it('lets only product managers and admins approve products', () => {
    const approvers = ORGANIZATION_ROLES.filter((role) =>
      roleHasPermission(role, 'products:approve'),
    );
    expect(approvers).toEqual(['ORG_ADMIN', 'PRODUCT_MANAGER']);
  });

  it('lets portfolio managers write portfolios but not products', () => {
    expect(roleHasPermission('PORTFOLIO_MANAGER', 'portfolios:write')).toBe(true);
    expect(roleHasPermission('PORTFOLIO_MANAGER', 'products:write')).toBe(false);
  });

  it('gives every role read access to the organization', () => {
    for (const role of ORGANIZATION_ROLES) {
      expect(roleHasPermission(role, 'organization:read')).toBe(true);
    }
  });
});
