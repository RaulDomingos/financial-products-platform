import { describe, expect, it } from 'vitest';
import {
  adminOrganizationsQuerySchema,
  isValidTimeZone,
  organizationSettingsSchema,
  updateOrganizationRequestSchema,
  updateOrganizationStatusRequestSchema,
} from './organizations';

describe('time zones', () => {
  it('accepts real IANA names', () => {
    for (const zone of [
      'UTC',
      'America/New_York',
      'Europe/Lisbon',
      'America/Sao_Paulo',
      'Asia/Tokyo',
    ]) {
      expect(isValidTimeZone(zone), zone).toBe(true);
    }
  });

  it('rejects made-up names and junk', () => {
    for (const zone of ['Mars/Olympus', 'Lisbon', 'GMT+99', '', "UTC'; DROP TABLE x;--"]) {
      expect(isValidTimeZone(zone), zone).toBe(false);
    }
  });
});

describe('organization settings', () => {
  it('requires a supported currency and a real time zone', () => {
    expect(
      organizationSettingsSchema.safeParse({ baseCurrency: 'EUR', timezone: 'Europe/Lisbon' })
        .success,
    ).toBe(true);
    expect(
      organizationSettingsSchema.safeParse({ baseCurrency: 'XYZ', timezone: 'Europe/Lisbon' })
        .success,
    ).toBe(false);
    expect(
      organizationSettingsSchema.safeParse({ baseCurrency: 'EUR', timezone: 'Mars/Olympus' })
        .success,
    ).toBe(false);
  });
});

describe('updateOrganizationRequestSchema', () => {
  it('accepts a name alone or a partial settings change', () => {
    expect(updateOrganizationRequestSchema.safeParse({ name: 'Renamed Bank' }).success).toBe(true);
    expect(
      updateOrganizationRequestSchema.safeParse({ settings: { baseCurrency: 'GBP' } }).success,
    ).toBe(true);
  });

  it('rejects an empty change, a blank name and a bad time zone', () => {
    expect(updateOrganizationRequestSchema.safeParse({}).success).toBe(false);
    expect(updateOrganizationRequestSchema.safeParse({ name: ' ' }).success).toBe(false);
    expect(
      updateOrganizationRequestSchema.safeParse({ settings: { timezone: 'Nowhere/Land' } }).success,
    ).toBe(false);
  });

  it('does not let a request change the status, slug or id', () => {
    const parsed = updateOrganizationRequestSchema.parse({
      name: 'Renamed Bank',
      status: 'SUSPENDED',
      slug: 'hijacked',
      id: '0193f0a1-0000-7000-8000-000000000000',
    });
    expect(parsed).toEqual({ name: 'Renamed Bank' });
  });
});

describe('platform administration contracts', () => {
  it('lists organizations with a bounded page and an optional status filter', () => {
    expect(adminOrganizationsQuerySchema.parse({}).limit).toBe(25);
    expect(adminOrganizationsQuerySchema.parse({ limit: '100' }).limit).toBe(100);
    expect(adminOrganizationsQuerySchema.safeParse({ limit: '101' }).success).toBe(false);
    expect(adminOrganizationsQuerySchema.safeParse({ limit: '0' }).success).toBe(false);
    expect(adminOrganizationsQuerySchema.safeParse({ status: 'ACTIVE' }).success).toBe(true);
    expect(adminOrganizationsQuerySchema.safeParse({ status: 'DELETED' }).success).toBe(false);
    expect(adminOrganizationsQuerySchema.safeParse({ cursor: 'not-a-uuid' }).success).toBe(false);
  });

  it('only accepts the two lifecycle statuses', () => {
    expect(updateOrganizationStatusRequestSchema.safeParse({ status: 'SUSPENDED' }).success).toBe(
      true,
    );
    expect(updateOrganizationStatusRequestSchema.safeParse({ status: 'ACTIVE' }).success).toBe(
      true,
    );
    expect(updateOrganizationStatusRequestSchema.safeParse({ status: 'PENDING' }).success).toBe(
      false,
    );
    expect(updateOrganizationStatusRequestSchema.safeParse({}).success).toBe(false);
  });
});
