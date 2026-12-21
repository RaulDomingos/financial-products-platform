import type { Metadata } from 'next';
import { Suspense } from 'react';
import { LoginForm } from '@/components/auth/login-form';

export const metadata: Metadata = { title: 'Sign in' };

export default function LoginPage() {
  // useSearchParams needs a Suspense boundary so the rest of the page can still render statically.
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
