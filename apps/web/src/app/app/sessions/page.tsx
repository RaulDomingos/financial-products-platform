import type { Metadata } from 'next';
import { SessionsPanel } from '@/components/app/sessions-panel';

export const metadata: Metadata = { title: 'Sessions' };

export default function SessionsPage() {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex max-w-2xl flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Sessions</h1>
        <p className="text-sm text-muted-foreground">
          Every device that is signed in to your account. Sign out any you do not recognise.
        </p>
      </div>
      <SessionsPanel />
    </div>
  );
}
