import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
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
import { ChangePasswordSection } from './change-password-section';

const base: Record<string, Route> = {
  'POST /v1/auth/refresh': () => jsonResponse(AUTHENTICATED),
  'GET /v1/me': () => jsonResponse(ME),
};

async function change(current: string, next: string) {
  const currentField = await screen.findByLabelText('Current password');
  if (current) await userEvent.type(currentField, current);
  if (next) await userEvent.type(screen.getByLabelText('New password'), next);
  await userEvent.click(screen.getByRole('button', { name: 'Change password' }));
}

describe('ChangePasswordSection', () => {
  it('changes the password, says other devices were signed out, and clears the form', async () => {
    const { api, calls } = routedApi({
      ...base,
      'POST /v1/auth/change-password': () => emptyResponse(),
    });
    renderSignedIn(<ChangePasswordSection />, api);

    await change('the old passphrase', 'a brand new passphrase');

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Every other device was signed out',
    );
    expect(calls.find((c) => c.url === '/v1/auth/change-password')?.body).toEqual({
      currentPassword: 'the old passphrase',
      newPassword: 'a brand new passphrase',
    });
    expect(screen.getByLabelText('Current password')).toHaveValue('');
    expect(screen.getByLabelText('New password')).toHaveValue('');
  });

  it('marks the sessions list out of date, because the other devices are gone', async () => {
    const { api } = routedApi({
      ...base,
      'POST /v1/auth/change-password': () => emptyResponse(),
    });
    const { queryClient } = renderSignedIn(<ChangePasswordSection />, api);
    queryClient.setQueryData(['sessions'], []);

    await change('the old passphrase', 'a brand new passphrase');
    await screen.findByRole('status');

    expect(queryClient.getQueryState(['sessions'])?.isInvalidated).toBe(true);
  });

  it('checks both fields before bothering the server', async () => {
    const { api, calls } = routedApi({ ...base });
    renderSignedIn(<ChangePasswordSection />, api);

    await change('', 'short');

    expect(await screen.findByText('Must be at least 12 characters')).toBeInTheDocument();
    expect(screen.getByLabelText('Current password')).toBeInvalid();
    expect(calls.some((c) => c.url === '/v1/auth/change-password')).toBe(false);
  });

  it('drops the success note when a new attempt is made', async () => {
    let attempt = 0;
    const { api } = routedApi({
      ...base,
      'POST /v1/auth/change-password': () =>
        (attempt += 1) === 1 ? emptyResponse() : problemResponse('invalid-current-password', 422),
    });
    renderSignedIn(<ChangePasswordSection />, api);

    await change('the old passphrase', 'a brand new passphrase');
    await screen.findByRole('status');
    await userEvent.type(screen.getByLabelText('Current password'), 'not my password');
    await userEvent.type(screen.getByLabelText('New password'), 'another new passphrase');
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }));

    await screen.findByText('The current password is incorrect.');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('puts a wrong current password under that field, not above the form', async () => {
    const { api } = routedApi({
      ...base,
      'POST /v1/auth/change-password': () => problemResponse('invalid-current-password', 422),
    });
    renderSignedIn(<ChangePasswordSection />, api);

    await change('not my password', 'a brand new passphrase');

    expect(await screen.findByText('The current password is incorrect.')).toBeInTheDocument();
    expect(screen.getByLabelText('Current password')).toBeInvalid();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('puts "same as before" under the new password field', async () => {
    const { api } = routedApi({
      ...base,
      'POST /v1/auth/change-password': () => problemResponse('password-unchanged', 422),
    });
    renderSignedIn(<ChangePasswordSection />, api);

    await change('the old passphrase', 'the old passphrase');

    expect(
      await screen.findByText('Choose a password different from your current one.'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('New password')).toBeInvalid();
  });

  it('shows a lockout above the form and does not claim success', async () => {
    const { api } = routedApi({
      ...base,
      'POST /v1/auth/change-password': () =>
        problemResponse('account-locked', 423, {
          detail: 'Too many failed attempts. Try again later.',
        }),
    });
    renderSignedIn(<ChangePasswordSection />, api);

    await change('the old passphrase', 'a brand new passphrase');

    expect(await screen.findByRole('alert')).toHaveTextContent('Too many failed attempts');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});
