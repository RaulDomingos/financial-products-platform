import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AUTHENTICATED,
  ME,
  ORG_ID,
  emptyResponse,
  jsonResponse,
  problemResponse,
  routedApi,
  type Route,
} from '../../../test/fixtures';
import { renderWithProviders } from '../../../test/render';
import type { NavItem } from '@/lib/navigation';
import type { Route as AppRoute } from 'next';
import { AppShell } from './app-shell';

const navigation = vi.hoisted(() => ({ pathname: '/app' }));
vi.mock('next/navigation', () => ({ usePathname: () => navigation.pathname }));

const OTHER_ORG = '0190e6a0-0000-7000-8000-000000000009';
const TWO_ORGS = {
  ...ME,
  memberships: [
    ...ME.memberships,
    {
      organizationId: OTHER_ORG,
      organizationName: 'Babbage Works',
      organizationSlug: 'babbage-works',
      role: 'VIEWER' as const,
    },
  ],
};

const refresh: Route = () => jsonResponse(AUTHENTICATED);
const meOf =
  (me: unknown): Route =>
  () =>
    jsonResponse(me);

beforeEach(() => {
  navigation.pathname = '/app';
});

function renderShell(api: ReturnType<typeof routedApi>['api'], navItems?: readonly NavItem[]) {
  return renderWithProviders(
    <AppShell {...(navItems ? { navItems } : {})}>
      <p>page content</p>
    </AppShell>,
    api,
  );
}

describe('AppShell', () => {
  it('frames the page with the user, the organization and the navigation', async () => {
    const { api } = routedApi({ 'POST /v1/auth/refresh': refresh, 'GET /v1/me': meOf(ME) });
    renderShell(api);

    expect(await screen.findByText('page content')).toBeInTheDocument();
    expect(screen.getByText('Ada Lovelace')).toBeInTheDocument();
    expect(screen.getByText('Analytical Engines')).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument();
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main');
  });

  it('marks the current page in the navigation', async () => {
    const { api } = routedApi({ 'POST /v1/auth/refresh': refresh, 'GET /v1/me': meOf(ME) });
    renderShell(api);

    const home = await screen.findByRole('link', { name: 'Home' });
    expect(home).toHaveAttribute('aria-current', 'page');
  });

  it('offers a way past the navigation for keyboard users', async () => {
    const { api } = routedApi({ 'POST /v1/auth/refresh': refresh, 'GET /v1/me': meOf(ME) });
    renderShell(api);

    expect(await screen.findByRole('link', { name: 'Skip to content' })).toHaveAttribute(
      'href',
      '#main',
    );
  });

  it('signs out through the server', async () => {
    const { api, calls } = routedApi({
      'POST /v1/auth/refresh': refresh,
      'GET /v1/me': meOf(ME),
      'POST /v1/auth/logout': () => emptyResponse(),
    });
    renderShell(api);

    await userEvent.click(await screen.findByRole('button', { name: 'Sign out' }));

    await waitFor(() => expect(calls.some((c) => c.url === '/v1/auth/logout')).toBe(true));
    await waitFor(() => expect(api.client.getAccessToken()).toBeNull());
  });

  it('stays signed in and says why when the server could not confirm the sign-out', async () => {
    const { api } = routedApi({
      'POST /v1/auth/refresh': refresh,
      'GET /v1/me': meOf(ME),
      'POST /v1/auth/logout': () => problemResponse('internal-error', 500),
    });
    renderShell(api);

    await userEvent.click(await screen.findByRole('button', { name: 'Sign out' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong');
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeEnabled();
    expect(api.client.getAccessToken()).toBe('access-1');
  });
});

describe('AppShell navigation by permission', () => {
  const items: NavItem[] = [
    { label: 'Home', href: '/app' },
    { label: 'Members', href: '/app/members' as AppRoute, permission: 'members:read' },
    { label: 'Audit log', href: '/app/audit' as AppRoute, permission: 'audit:read' },
    { label: 'Operator', href: '/app/admin' as AppRoute, platformAdminOnly: true },
  ];

  it('shows only the pages this user may use', async () => {
    const { api } = routedApi({ 'POST /v1/auth/refresh': refresh, 'GET /v1/me': meOf(ME) });
    renderShell(api, items);

    await screen.findByText('page content');
    const nav = within(screen.getByRole('navigation', { name: 'Main' }));
    expect(nav.getAllByRole('link').map((l) => l.textContent)).toEqual(['Home', 'Members']);
  });

  it('shows the operator console to a platform operator', async () => {
    const operator = { ...ME, user: { ...ME.user, isPlatformAdmin: true } };
    const { api } = routedApi({ 'POST /v1/auth/refresh': refresh, 'GET /v1/me': meOf(operator) });
    renderShell(api, items);

    expect(await screen.findByRole('link', { name: 'Operator' })).toBeInTheDocument();
  });
});

describe('AppShell organization switcher', () => {
  it('shows a plain label when there is only one organization', async () => {
    const { api } = routedApi({ 'POST /v1/auth/refresh': refresh, 'GET /v1/me': meOf(ME) });
    renderShell(api);

    await screen.findByText('page content');
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });

  it('lists every organization and switches to the one chosen', async () => {
    const switched = {
      ...TWO_ORGS,
      activeOrganization: TWO_ORGS.memberships[1],
      permissions: ['organization:read'],
    };
    const { api, calls } = routedApi({
      'POST /v1/auth/refresh': refresh,
      'GET /v1/me': meOf(TWO_ORGS),
      'POST /v1/auth/switch-organization': meOf(switched),
    });
    renderShell(api);

    const select = await screen.findByRole('combobox', { name: 'Organization' });
    expect(within(select).getAllByRole('option')).toHaveLength(2);
    expect(select).toHaveValue(ORG_ID);

    await userEvent.selectOptions(select, OTHER_ORG);

    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Organization' })).toHaveValue(OTHER_ORG),
    );
    expect(calls.find((c) => c.url === '/v1/auth/switch-organization')?.body).toEqual({
      organizationId: OTHER_ORG,
    });
  });

  it('locks the selector while the switch is in flight', async () => {
    let release: (response: Response) => void = () => undefined;
    const { api } = routedApi({
      'POST /v1/auth/refresh': refresh,
      'GET /v1/me': meOf(TWO_ORGS),
      'POST /v1/auth/switch-organization': () =>
        new Promise<Response>((resolve) => {
          release = resolve;
        }),
    });
    renderShell(api);

    await userEvent.selectOptions(
      await screen.findByRole('combobox', { name: 'Organization' }),
      OTHER_ORG,
    );
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Organization' })).toBeDisabled(),
    );

    release(jsonResponse({ ...TWO_ORGS, activeOrganization: TWO_ORGS.memberships[1] }));
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Organization' })).toBeEnabled(),
    );
  });

  it('keeps the current organization and says why when the switch is refused', async () => {
    const { api } = routedApi({
      'POST /v1/auth/refresh': refresh,
      'GET /v1/me': meOf(TWO_ORGS),
      'POST /v1/auth/switch-organization': () =>
        problemResponse('not-found', 404, { detail: 'Not found.' }),
    });
    renderShell(api);

    await userEvent.selectOptions(
      await screen.findByRole('combobox', { name: 'Organization' }),
      OTHER_ORG,
    );

    expect(await screen.findByRole('alert')).toHaveTextContent('Not found.');
    expect(screen.getByRole('combobox', { name: 'Organization' })).toHaveValue(ORG_ID);
  });

  it('does nothing when the current organization is chosen again', async () => {
    const { api, calls } = routedApi({
      'POST /v1/auth/refresh': refresh,
      'GET /v1/me': meOf(TWO_ORGS),
    });
    renderShell(api);

    await userEvent.selectOptions(
      await screen.findByRole('combobox', { name: 'Organization' }),
      ORG_ID,
    );

    expect(calls.some((c) => c.url === '/v1/auth/switch-organization')).toBe(false);
  });
});
