import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AcceptInvitation } from '@/components/auth/accept-invitation';

export const metadata: Metadata = {
  title: 'Accept invitation',
  // The address carries a single-use token: keep it out of search indexes and referrers.
  robots: { index: false },
  referrer: 'no-referrer',
};

export default function AcceptInvitationPage() {
  return (
    <Suspense>
      <AcceptInvitation />
    </Suspense>
  );
}
