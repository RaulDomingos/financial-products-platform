import { describe, expect, it } from 'vitest';
import { ME, ORG_ID, emptyResponse, jsonResponse, routedApi } from '../../../test/fixtures';
import { type ApiError } from './api-error';

const SESSION = {
  id: '0190e6a0-0000-7000-8000-0000000000a1',
  userAgent: 'Mozilla/5.0',
  ipAddress: '203.0.113.7',
  createdAt: '2026-12-20T10:00:00.000Z',
  lastUsedAt: '2026-12-20T11:00:00.000Z',
  expiresAt: '2026-12-27T10:00:00.000Z',
  current: true,
};
const CODES = Array.from({ length: 10 }, (_, i) => `ABCDE${i + 2}-GHJKLM`);

describe('sessions api', () => {
  it('lists the devices and validates the shape', async () => {
    const { api, calls } = routedApi({ 'GET /v1/auth/sessions': () => jsonResponse([SESSION]) });
    api.client.setAccessToken('t');

    const sessions = await api.sessions.list();

    expect(sessions).toEqual([SESSION]);
    expect(calls[0]!.authorization).toBe('Bearer t');
  });

  it('rejects a list whose items do not match the contract', async () => {
    const { api } = routedApi({ 'GET /v1/auth/sessions': () => jsonResponse([{ id: 1 }]) });

    const error = await api.sessions.list().catch((e: unknown) => e);

    expect((error as ApiError).slug).toBe('invalid-response');
  });

  it('revokes one device by an encoded id', async () => {
    const { api, calls } = routedApi({
      'DELETE /v1/auth/sessions/a%2Fb': () => emptyResponse(),
    });

    await api.sessions.revoke('a/b');

    expect(calls[0]!.method).toBe('DELETE');
  });

  it('signs out the other devices', async () => {
    const { api, calls } = routedApi({
      'POST /v1/auth/sessions/revoke-others': () => emptyResponse(),
    });

    await api.sessions.revokeOthers();

    expect(calls[0]!.method).toBe('POST');
  });

  it('switches organization and returns the refreshed profile', async () => {
    const { api, calls } = routedApi({
      'POST /v1/auth/switch-organization': () => jsonResponse(ME),
    });

    const me = await api.sessions.switchOrganization(ORG_ID);

    expect(calls[0]!.body).toEqual({ organizationId: ORG_ID });
    expect(me.activeOrganization?.organizationId).toBe(ORG_ID);
  });
});

describe('responses that do not match the contract', () => {
  it('are refused when switching organization', async () => {
    const { api } = routedApi({
      'POST /v1/auth/switch-organization': () => jsonResponse({ user: 'nobody' }),
    });

    const error = await api.sessions.switchOrganization(ORG_ID).catch((e: unknown) => e);

    expect((error as ApiError).slug).toBe('invalid-response');
  });

  it('are refused when starting MFA enrollment', async () => {
    const { api } = routedApi({ 'POST /v1/auth/mfa/setup': () => jsonResponse({ secret: 42 }) });

    const error = await api.security.setupMfa({ currentPassword: 'pw' }).catch((e: unknown) => e);

    expect((error as ApiError).slug).toBe('invalid-response');
  });
});

describe('security api', () => {
  it('starts MFA enrollment with the current password', async () => {
    const { api, calls } = routedApi({
      'POST /v1/auth/mfa/setup': () =>
        jsonResponse({
          secret: 'JBSWY3DPEHPK3PXP',
          otpauthUrl: 'otpauth://totp/x?secret=JBSWY3DPEHPK3PXP',
        }),
    });

    const setup = await api.security.setupMfa({ currentPassword: 'pw' });

    expect(calls[0]!.body).toEqual({ currentPassword: 'pw' });
    expect(setup.secret).toBe('JBSWY3DPEHPK3PXP');
  });

  it('confirms enrollment and returns the ten recovery codes', async () => {
    const { api, calls } = routedApi({
      'POST /v1/auth/mfa/enable': () => jsonResponse({ recoveryCodes: CODES }),
    });

    const result = await api.security.enableMfa({ code: '123456' });

    expect(calls[0]!.body).toEqual({ code: '123456' });
    expect(result.recoveryCodes).toHaveLength(10);
  });

  it('rejects recovery codes in the wrong number', async () => {
    const { api } = routedApi({
      'POST /v1/auth/mfa/enable': () => jsonResponse({ recoveryCodes: CODES.slice(0, 3) }),
    });

    const error = await api.security.enableMfa({ code: '123456' }).catch((e: unknown) => e);

    expect((error as ApiError).slug).toBe('invalid-response');
  });

  it('turns MFA off with the password and a code', async () => {
    const { api, calls } = routedApi({ 'POST /v1/auth/mfa/disable': () => emptyResponse() });

    await api.security.disableMfa({ currentPassword: 'pw', code: '123456' });

    expect(calls[0]!.body).toEqual({ currentPassword: 'pw', code: '123456' });
  });

  it('regenerates recovery codes with the password and a code', async () => {
    const { api, calls } = routedApi({
      'POST /v1/auth/mfa/recovery-codes': () => jsonResponse({ recoveryCodes: CODES }),
    });

    const result = await api.security.regenerateRecoveryCodes({
      currentPassword: 'pw',
      code: '123456',
    });

    expect(calls[0]!.body).toEqual({ currentPassword: 'pw', code: '123456' });
    expect(result.recoveryCodes).toEqual(CODES);
  });

  it('changes the password', async () => {
    const { api, calls } = routedApi({ 'POST /v1/auth/change-password': () => emptyResponse() });

    await api.security.changePassword({
      currentPassword: 'old',
      newPassword: 'a brand new passphrase',
    });

    expect(calls[0]!.body).toEqual({
      currentPassword: 'old',
      newPassword: 'a brand new passphrase',
    });
  });
});
