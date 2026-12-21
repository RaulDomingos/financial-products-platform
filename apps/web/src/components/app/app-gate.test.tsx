import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AUTHENTICATED,
  ME,
  jsonResponse,
  problemResponse,
  routedApi,
  type Route,
} from '../../../test/fixtures';
import { renderWithProviders } from '../../../test/render';
import { AppGate } from './app-gate';

const navigation = vi.hoisted(() => ({
  router: { replace: vi.fn() },
  pathname: '/app',
  search: '',
}));
vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router,
  usePathname: () => navigation.pathname,
  useSearchParams: () => new URLSearchParams(navigation.search),
}));

const NO_SESSION: Route = () => problemResponse('invalid-refresh-token', 401);

beforeEach(() => {
  navigation.router.replace.mockClear();
  navigation.pathname = '/app';
  navigation.search = '';
});

const Secret = () => <p>quarterly figures</p>;

describe('AppGate', () => {
  it('shows nothing of the app while it finds out who is signed in', () => {
    const { api } = routedApi({ 'POST /v1/auth/refresh': () => new Promise<Response>(() => {}) });
    renderWithProviders(
      <AppGate>
        <Secret />
      </AppGate>,
      api,
    );

    expect(screen.getByRole('status')).toHaveTextContent('Loading');
    expect(screen.queryByText('quarterly figures')).not.toBeInTheDocument();
  });

  it('shows the app to a signed-in user', async () => {
    const { api } = routedApi({
      'POST /v1/auth/refresh': () => jsonResponse(AUTHENTICATED),
      'GET /v1/me': () => jsonResponse(ME),
    });
    renderWithProviders(
      <AppGate>
        <Secret />
      </AppGate>,
      api,
    );

    expect(await screen.findByText('quarterly figures')).toBeInTheDocument();
    expect(navigation.router.replace).not.toHaveBeenCalled();
  });

  it('sends a visitor to sign in and remembers the page they wanted', async () => {
    navigation.pathname = '/app/members';
    navigation.search = 'page=2';
    const { api } = routedApi({ 'POST /v1/auth/refresh': NO_SESSION });
    renderWithProviders(
      <AppGate>
        <Secret />
      </AppGate>,
      api,
    );

    await waitFor(() =>
      expect(navigation.router.replace).toHaveBeenCalledWith(
        `/login?next=${encodeURIComponent('/app/members?page=2')}`,
      ),
    );
    expect(screen.queryByText('quarterly figures')).not.toBeInTheDocument();
  });

  it('does not redirect while the session is merely unknown', async () => {
    const { api } = routedApi({ 'POST /v1/auth/refresh': () => problemResponse('internal', 500) });
    renderWithProviders(
      <AppGate>
        <Secret />
      </AppGate>,
      api,
    );

    expect(await screen.findByRole('alert')).toHaveTextContent('could not reach the server');
    expect(navigation.router.replace).not.toHaveBeenCalled();
    expect(screen.queryByText('quarterly figures')).not.toBeInTheDocument();
  });

  it('lets the user retry and then shows the app', async () => {
    let up = false;
    const { api } = routedApi({
      'POST /v1/auth/refresh': () =>
        up ? jsonResponse(AUTHENTICATED) : problemResponse('internal', 500),
      'GET /v1/me': () => jsonResponse(ME),
    });
    renderWithProviders(
      <AppGate>
        <Secret />
      </AppGate>,
      api,
    );
    await screen.findByRole('alert');

    up = true;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('quarterly figures')).toBeInTheDocument();
  });

  it('takes the app away again when the session is revoked while it is open', async () => {
    const { api } = routedApi({
      'POST /v1/auth/refresh': () => jsonResponse(AUTHENTICATED),
      'GET /v1/me': () => jsonResponse(ME),
      'GET /v1/auth/sessions': () => problemResponse('unauthorized', 401),
    });
    renderWithProviders(
      <AppGate>
        <Secret />
      </AppGate>,
      api,
    );
    await screen.findByText('quarterly figures');

    await api.client.request('/v1/auth/sessions').catch(() => undefined);

    await waitFor(() => expect(screen.queryByText('quarterly figures')).not.toBeInTheDocument());
    expect(navigation.router.replace).toHaveBeenCalledWith(
      `/login?next=${encodeURIComponent('/app')}`,
    );
  });
});
