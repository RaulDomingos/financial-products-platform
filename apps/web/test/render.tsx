import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, type RenderResult } from '@testing-library/react';
import type { ReactElement } from 'react';
import type { WebApi } from '@/lib/api';
import { AuthProvider } from '@/lib/auth/auth-provider';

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
