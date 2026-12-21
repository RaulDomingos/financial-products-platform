import type { SessionSummary } from '@fpp/contracts';
import { screen, waitFor, within } from '@testing-library/react';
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
import { SessionsPanel } from './sessions-panel';

const CHROME_WINDOWS =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const SAFARI_IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const FIREFOX_LINUX = 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0';

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

function session(id: string, overrides: Partial<SessionSummary> = {}): SessionSummary {
  return {
    id: `0190e6a0-0000-7000-8000-0000000000${id}`,
    userAgent: CHROME_WINDOWS,
    ipAddress: '203.0.113.7',
    createdAt: minutesAgo(180),
    lastUsedAt: minutesAgo(5),
    expiresAt: new Date(Date.now() + 6 * 86_400_000).toISOString(),
    current: false,
    ...overrides,
  };
}

const HERE = session('a1', { current: true });
const PHONE = session('a2', { userAgent: SAFARI_IPHONE, ipAddress: '198.51.100.20' });
const LAPTOP = session('a3', { userAgent: FIREFOX_LINUX, ipAddress: null });

/** A server that remembers which sessions exist, so revoking is visible in the next list. */
function serverWith(initial: SessionSummary[], extra: Record<string, Route> = {}) {
  const live = [...initial];
  const harness = routedApi({
    'POST /v1/auth/refresh': () => jsonResponse(AUTHENTICATED),
    'GET /v1/me': () => jsonResponse(ME),
    'GET /v1/auth/sessions': () => jsonResponse(live),
    ...extra,
  });
  return { ...harness, live };
}

function removeFrom(live: SessionSummary[], match: (s: SessionSummary) => boolean) {
  for (let i = live.length - 1; i >= 0; i -= 1) if (match(live[i]!)) live.splice(i, 1);
}

describe('SessionsPanel', () => {
  it('lists the devices, with plain names, places and times', async () => {
    const { api } = serverWith([HERE, PHONE, LAPTOP]);
    renderSignedIn(<SessionsPanel />, api);

    const items = await screen.findAllByRole('listitem');
    expect(items).toHaveLength(3);
    expect(screen.getByText('Chrome on Windows')).toBeInTheDocument();
    expect(screen.getByText('Safari on iOS')).toBeInTheDocument();
    expect(screen.getByText('Firefox on Linux')).toBeInTheDocument();
    expect(within(items[1]!).getByText(/198\.51\.100\.20/)).toBeInTheDocument();
    expect(within(items[2]!).getByText(/Unknown address/)).toBeInTheDocument();
    expect(within(items[0]!).getByText('5 minutes ago')).toBeInTheDocument();
  });

  it('marks this device and offers no way to sign it out from here', async () => {
    const { api } = serverWith([HERE, PHONE]);
    renderSignedIn(<SessionsPanel />, api);

    const [here, other] = await screen.findAllByRole('listitem');
    expect(within(here!).getByText('This device')).toBeInTheDocument();
    expect(within(here!).queryByRole('button')).not.toBeInTheDocument();
    expect(
      within(other!).getByRole('button', { name: 'Sign out Safari on iOS' }),
    ).toBeInTheDocument();
  });

  it('signs out one device and refreshes the list', async () => {
    const { api, calls, live } = serverWith([HERE, PHONE, LAPTOP], {
      [`DELETE /v1/auth/sessions/${PHONE.id}`]: () => {
        removeFrom(live, (s) => s.id === PHONE.id);
        return emptyResponse();
      },
    });
    renderSignedIn(<SessionsPanel />, api);

    await userEvent.click(await screen.findByRole('button', { name: 'Sign out Safari on iOS' }));

    await waitFor(() => expect(screen.queryByText('Safari on iOS')).not.toBeInTheDocument());
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(calls.some((c) => c.method === 'DELETE' && c.url.endsWith(PHONE.id))).toBe(true);
  });

  it('locks only the row being signed out while the request is in flight', async () => {
    let release: (response: Response) => void = () => undefined;
    const { api } = serverWith([HERE, PHONE, LAPTOP], {
      [`DELETE /v1/auth/sessions/${PHONE.id}`]: () =>
        new Promise<Response>((resolve) => {
          release = resolve;
        }),
    });
    renderSignedIn(<SessionsPanel />, api);

    await userEvent.click(await screen.findByRole('button', { name: 'Sign out Safari on iOS' }));

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Sign out Safari on iOS' })).toBeDisabled(),
    );
    expect(screen.getByRole('button', { name: 'Sign out Firefox on Linux' })).toBeEnabled();
    release(emptyResponse());
  });

  it('says so, and refreshes, when the device was already gone', async () => {
    const { api, live } = serverWith([HERE, PHONE], {
      [`DELETE /v1/auth/sessions/${PHONE.id}`]: () => {
        removeFrom(live, (s) => s.id === PHONE.id);
        return problemResponse('not-found', 404, { detail: 'Not found.' });
      },
    });
    renderSignedIn(<SessionsPanel />, api);

    await userEvent.click(await screen.findByRole('button', { name: 'Sign out Safari on iOS' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Not found.');
    await waitFor(() => expect(screen.queryByText('Safari on iOS')).not.toBeInTheDocument());
  });

  it('asks before signing out every other device, and does nothing until confirmed', async () => {
    const { api, calls } = serverWith([HERE, PHONE, LAPTOP]);
    renderSignedIn(<SessionsPanel />, api);

    await userEvent.click(
      await screen.findByRole('button', { name: 'Sign out all other devices' }),
    );

    expect(screen.getByText(/Sign out 2 other devices\?/)).toBeInTheDocument();
    expect(calls.some((c) => c.url.endsWith('revoke-others'))).toBe(false);

    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Sign out all other devices' })).toBeInTheDocument();
    expect(calls.some((c) => c.url.endsWith('revoke-others'))).toBe(false);
  });

  it('signs out every other device once confirmed, and keeps this one', async () => {
    const { api, live } = serverWith([HERE, PHONE, LAPTOP], {
      'POST /v1/auth/sessions/revoke-others': () => {
        removeFrom(live, (s) => !s.current);
        return emptyResponse();
      },
    });
    renderSignedIn(<SessionsPanel />, api);

    await userEvent.click(
      await screen.findByRole('button', { name: 'Sign out all other devices' }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Sign out other devices' }));

    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(1));
    expect(screen.getByText('This device')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Sign out all other devices' }),
    ).not.toBeInTheDocument();
  });

  it('offers no bulk sign-out when this is the only device', async () => {
    const { api } = serverWith([HERE]);
    renderSignedIn(<SessionsPanel />, api);

    await screen.findByText('This device');
    expect(
      screen.queryByRole('button', { name: /Sign out all other devices/ }),
    ).not.toBeInTheDocument();
  });

  it('reports a failed load and lets the user retry', async () => {
    let up = false;
    const { api } = serverWith([], {
      'GET /v1/auth/sessions': () =>
        up ? jsonResponse([HERE]) : problemResponse('internal-error', 500),
    });
    renderSignedIn(<SessionsPanel />, api);

    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong');
    up = true;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('This device')).toBeInTheDocument();
  });

  it('shows a loading note while the list is on its way', async () => {
    const { api } = serverWith([HERE], {
      'GET /v1/auth/sessions': () => new Promise<Response>(() => {}),
    });
    renderSignedIn(<SessionsPanel />, api);

    expect(await screen.findByRole('status')).toHaveTextContent('Loading your sessions');
    expect(screen.queryByRole('listitem')).not.toBeInTheDocument();
  });
});
