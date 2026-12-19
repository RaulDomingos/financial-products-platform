import { describe, expect, it } from 'vitest';
import {
  isValidTimeZone,
  organizationSettingsSchema,
  updateOrganizationRequestSchema,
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
