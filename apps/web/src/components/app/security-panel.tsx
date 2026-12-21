import { ChangePasswordSection } from '@/components/app/change-password-section';
import { MfaSection } from '@/components/app/mfa-section';

export function SecurityPanel() {
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <MfaSection />
      <ChangePasswordSection />
    </div>
  );
}
