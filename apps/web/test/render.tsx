import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, type RenderResult } from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';
import type { WebApi } from '@/lib/api';
import { AuthProvider, useAuth } from '@/lib/auth/auth-provider';

/** Renders inside the same providers the app uses, with retries off so failures show at once. */
export function renderWithProviders(
  ui: ReactElement,
  api: WebApi,
): RenderResult & { queryClient: QueryClient } {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const result = render(
    <QueryClientProvider client={queryClient}>
      <AuthProvider api={api}>{ui}</AuthProvider>
    </QueryClientProvider>,
  );
  return { ...result, queryClient };
}

/** Shows its children only once someone is signed in, as AppGate does in the running app. */
function WhenSignedIn({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  return status === 'signed-in' ? <>{children}</> : null;
}

/** For screens that only exist inside the signed-in area: they may assume a token and a profile. */
export function renderSignedIn(
  ui: ReactElement,
  api: WebApi,
): RenderResult & { queryClient: QueryClient } {
  return renderWithProviders(<WhenSignedIn>{ui}</WhenSignedIn>, api);
}
