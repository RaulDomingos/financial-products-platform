'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect } from 'react';
import { safeNext } from '@/lib/forms';
import { useAuth } from './auth-provider';

/**
 * The single exit from the public sign-in screens. Whatever signed the user in (a password, an MFA
 * code, a new account, or a session that was already there), the screen leaves once the provider
 * knows who is signed in. The destination is the sanitised `next` parameter, or the app.
 */
export function useRedirectWhenSignedIn(): void {
  const { status } = useAuth();
  const router = useRouter();
  const next = safeNext(useSearchParams().get('next'));

  useEffect(() => {
    if (status === 'signed-in') router.replace(next);
  }, [status, next, router]);
}
