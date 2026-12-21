import type { Metadata } from 'next';
import { SecurityPanel } from '@/components/app/security-panel';

export const metadata: Metadata = { title: 'Security' };

export default function SecurityPage() {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex max-w-2xl flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Security</h1>
        <p className="text-sm text-muted-foreground">
          Protect your account with a second step at sign-in and a password only you know.
        </p>
      </div>
      <SecurityPanel />
    </div>
  );
}
