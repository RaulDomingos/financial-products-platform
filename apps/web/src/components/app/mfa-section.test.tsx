import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import {
  AUTHENTICATED,
  ME,
  emptyResponse,
  jsonResponse,
  problemResponse,
  routedApi,
  type Route,
} from '../../../test/fixtures';
import { renderSignedIn } from '../../../test/render';
import { MfaSection, groupSecret } from './mfa-section';

// The real library draws opaque paths. The stub exposes what it was asked to encode.
vi.mock('qrcode.react', () => ({
  QRCodeSVG: ({ value, title }: { value: string; title?: string }) => (
    <svg data-value={value}>
      <title>{title}</title>
    </svg>
  ),
}));

const SECRET = 'JBSWY3DPEHPK3PXP';
const CODES = Array.from({ length: 10 }, (_, i) => `ABCDE${i + 2}-GHJKLM`);
const withMfa = (mfaEnabled: boolean) => ({ ...ME, user: { ...ME.user, mfaEnabled } });

/** A server whose profile follows whether MFA is currently on. */
function serverWith(mfaEnabled: boolean, extra: Record<string, Route> = {}) {
  const state = { mfaEnabled };
  const harness = routedApi({
    'POST /v1/auth/refresh': () => jsonResponse(AUTHENTICATED),
    'GET /v1/me': () => jsonResponse(withMfa(state.mfaEnabled)),
    'POST /v1/auth/mfa/setup': () =>
      jsonResponse({ secret: SECRET, otpauthUrl: `otpauth://totp/Fpp:ada?secret=${SECRET}` }),
    'POST /v1/auth/mfa/enable': () => {
      state.mfaEnabled = true;
      return jsonResponse({ recoveryCodes: CODES });
    },
    'POST /v1/auth/mfa/disable': () => {
      state.mfaEnabled = false;
      return emptyResponse();
    },
    'POST /v1/auth/mfa/recovery-codes': () => jsonResponse({ recoveryCodes: CODES }),
    ...extra,
  });
  return { ...harness, state };
}

async function startEnrollment(password = 'my current password') {
  await userEvent.click(
    await screen.findByRole('button', { name: 'Turn on two-step verification' }),
  );
  await userEvent.type(screen.getByLabelText('Current password'), password);
  await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
}

async function enterCode(code: string, button: string) {
  await userEvent.type(screen.getByLabelText('Verification code'), code);
  await userEvent.click(screen.getByRole('button', { name: button }));
}

describe('groupSecret', () => {
  it('groups the key in fours, with no trailing space', () => {
    expect(groupSecret(SECRET)).toBe('JBSW Y3DP EHPK 3PXP');
    expect(groupSecret('ABCDEFGHIJ')).toBe('ABCD EFGH IJ');
    expect(groupSecret('ABCD')).toBe('ABCD');
  });
});

describe('MfaSection when two-step verification is off', () => {
  it('says it is off and offers to turn it on', async () => {
    const { api } = serverWith(false);
    renderSignedIn(<MfaSection />, api);

    expect(await screen.findByText(/is/)).toBeInTheDocument();
    expect(screen.getByText('off')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Turn on two-step verification' }),
    ).toBeInTheDocument();
  });

  it('asks for the password first, then shows the code and the key to type', async () => {
    const { api, calls } = serverWith(false);
    renderSignedIn(<MfaSection />, api);

    await startEnrollment();

    expect(await screen.findByTitle('QR code for your authenticator app')).toBeInTheDocument();
    expect(screen.getByText('JBSW Y3DP EHPK 3PXP')).toBeInTheDocument();
    expect(calls.find((c) => c.url === '/v1/auth/mfa/setup')?.body).toEqual({
      currentPassword: 'my current password',
    });
  });

  it('encodes the otpauth link, which carries the key and the account, into the code', async () => {
    const { api } = serverWith(false);
    renderSignedIn(<MfaSection />, api);

    await startEnrollment();

    const qr = (await screen.findByTitle('QR code for your authenticator app')).closest('svg');
    expect(qr).toHaveAttribute('data-value', `otpauth://totp/Fpp:ada?secret=${SECRET}`);
  });

  it('does not start without a password', async () => {
    const { api, calls } = serverWith(false);
    renderSignedIn(<MfaSection />, api);

    await userEvent.click(
      await screen.findByRole('button', { name: 'Turn on two-step verification' }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));

    expect(await screen.findByLabelText('Current password')).toBeInvalid();
    expect(calls.some((c) => c.url === '/v1/auth/mfa/setup')).toBe(false);
  });

  it('puts a wrong password under its field and stays on that step', async () => {
    const { api } = serverWith(false, {
      'POST /v1/auth/mfa/setup': () => problemResponse('invalid-current-password', 422),
    });
    renderSignedIn(<MfaSection />, api);

    await startEnrollment('wrong');

    expect(await screen.findByText('The current password is incorrect.')).toBeInTheDocument();
    expect(screen.getByLabelText('Current password')).toBeInvalid();
    expect(screen.queryByTitle('QR code for your authenticator app')).not.toBeInTheDocument();
  });

  it('can be cancelled before it starts and after the code is shown', async () => {
    const { api } = serverWith(false);
    renderSignedIn(<MfaSection />, api);

    await userEvent.click(
      await screen.findByRole('button', { name: 'Turn on two-step verification' }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(
      screen.getByRole('button', { name: 'Turn on two-step verification' }),
    ).toBeInTheDocument();

    await startEnrollment();
    await screen.findByTitle('QR code for your authenticator app');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(
      screen.getByRole('button', { name: 'Turn on two-step verification' }),
    ).toBeInTheDocument();
  });

  it('warns that turning it on signs out the other devices', async () => {
    const { api } = serverWith(false);
    renderSignedIn(<MfaSection />, api);

    await startEnrollment();

    expect(await screen.findByText(/signs out your other devices/)).toBeInTheDocument();
  });

  it('rejects a malformed code without calling the server', async () => {
    const { api, calls } = serverWith(false);
    renderSignedIn(<MfaSection />, api);
    await startEnrollment();
    await screen.findByLabelText('Verification code');

    await enterCode('12ab', 'Turn on');

    expect(await screen.findByText('Must be a 6-digit code')).toBeInTheDocument();
    expect(calls.some((c) => c.url === '/v1/auth/mfa/enable')).toBe(false);
  });

  it('puts a wrong code under its field and lets the user try again', async () => {
    const { api } = serverWith(false, {
      // 422, not 401: a wrong code must not look like an expired session (see the client).
      'POST /v1/auth/mfa/enable': () => problemResponse('invalid-mfa-code', 422),
    });
    renderSignedIn(<MfaSection />, api);
    await startEnrollment();
    await screen.findByLabelText('Verification code');

    await enterCode('123456', 'Turn on');

    expect(await screen.findByText(/That code is not valid/)).toBeInTheDocument();
    expect(screen.getByLabelText('Verification code')).toBeInvalid();
    expect(
      screen.queryByText('Save these 10 recovery codes now', { exact: false }),
    ).not.toBeInTheDocument();
  });

  it('shows the recovery codes once the code is accepted, and keeps them on screen', async () => {
    const { api, calls } = serverWith(false);
    renderSignedIn(<MfaSection />, api);
    await startEnrollment();
    await screen.findByLabelText('Verification code');
    const profileLoads = () => calls.filter((c) => c.url === '/v1/me').length;
    const before = profileLoads();

    await enterCode('123456', 'Turn on');

    expect(await screen.findByText('Two-step verification is on')).toBeInTheDocument();
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(CODES);
    // The server now says MFA is on, but the profile is not reloaded until the codes are saved.
    expect(profileLoads()).toBe(before);
    expect(screen.queryByRole('button', { name: 'Turn off' })).not.toBeInTheDocument();
  });

  it('finishes only after the codes are confirmed saved, then shows MFA as on', async () => {
    const { api } = serverWith(false);
    const { queryClient } = renderSignedIn(<MfaSection />, api);
    queryClient.setQueryData(['sessions'], []);
    await startEnrollment();
    await screen.findByLabelText('Verification code');
    await enterCode('123456', 'Turn on');
    await screen.findByText('Two-step verification is on');

    await userEvent.click(screen.getByLabelText('I have saved these codes somewhere safe'));
    await userEvent.click(screen.getByRole('button', { name: 'Done' }));

    expect(await screen.findByRole('button', { name: 'Turn off' })).toBeInTheDocument();
    expect(screen.getByText('on')).toBeInTheDocument();
    expect(queryClient.getQueryState(['sessions'])?.isInvalidated).toBe(true);
  });
});

describe('MfaSection when two-step verification is on', () => {
  it('says it is on and offers to generate codes or turn it off', async () => {
    const { api } = serverWith(true);
    renderSignedIn(<MfaSection />, api);

    expect(await screen.findByRole('button', { name: 'Turn off' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Generate new recovery codes' })).toBeInTheDocument();
    expect(screen.getByText('on')).toBeInTheDocument();
  });

  it('turns it off with the password and a code, then shows it as off', async () => {
    const { api, calls } = serverWith(true);
    renderSignedIn(<MfaSection />, api);

    await userEvent.click(await screen.findByRole('button', { name: 'Turn off' }));
    await userEvent.type(screen.getByLabelText('Current password'), 'my current password');
    await enterCode('123456', 'Turn off');

    expect(await screen.findByRole('status')).toHaveTextContent('Two-step verification is off.');
    expect(
      await screen.findByRole('button', { name: 'Turn on two-step verification' }),
    ).toBeInTheDocument();
    expect(calls.find((c) => c.url === '/v1/auth/mfa/disable')?.body).toEqual({
      currentPassword: 'my current password',
      code: '123456',
    });
  });

  it('needs both factors before it asks the server', async () => {
    const { api, calls } = serverWith(true);
    renderSignedIn(<MfaSection />, api);

    await userEvent.click(await screen.findByRole('button', { name: 'Turn off' }));
    await userEvent.click(screen.getByRole('button', { name: 'Turn off' }));

    expect(await screen.findAllByText(/./, { selector: 'p.text-destructive' })).not.toHaveLength(0);
    expect(calls.some((c) => c.url === '/v1/auth/mfa/disable')).toBe(false);
  });

  it('puts a wrong password and a wrong code under their own fields', async () => {
    const { api } = serverWith(true, {
      'POST /v1/auth/mfa/disable': () => problemResponse('invalid-current-password', 422),
    });
    renderSignedIn(<MfaSection />, api);

    await userEvent.click(await screen.findByRole('button', { name: 'Turn off' }));
    await userEvent.type(screen.getByLabelText('Current password'), 'wrong');
    await enterCode('123456', 'Turn off');

    expect(await screen.findByText('The current password is incorrect.')).toBeInTheDocument();
    expect(screen.getByLabelText('Current password')).toBeInvalid();
    expect(screen.getByLabelText('Verification code')).not.toBeInvalid();
  });

  it('leaves it on when the user changes their mind', async () => {
    const { api, calls } = serverWith(true);
    renderSignedIn(<MfaSection />, api);

    await userEvent.click(await screen.findByRole('button', { name: 'Turn off' }));
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(screen.getByRole('button', { name: 'Turn off' })).toBeInTheDocument();
    expect(calls.some((c) => c.url === '/v1/auth/mfa/disable')).toBe(false);
  });

  it('generates new recovery codes, says the old ones are dead, and stays on', async () => {
    const { api, calls } = serverWith(true);
    renderSignedIn(<MfaSection />, api);

    await userEvent.click(
      await screen.findByRole('button', { name: 'Generate new recovery codes' }),
    );
    await userEvent.type(screen.getByLabelText('Current password'), 'my current password');
    await enterCode('123456', 'Generate new codes');

    expect(await screen.findByText('Your old recovery codes no longer work')).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(10);
    expect(calls.find((c) => c.url === '/v1/auth/mfa/recovery-codes')?.body).toEqual({
      currentPassword: 'my current password',
      code: '123456',
    });

    await userEvent.click(screen.getByLabelText('I have saved these codes somewhere safe'));
    await userEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Turn off' })).toBeInTheDocument(),
    );
  });
});
