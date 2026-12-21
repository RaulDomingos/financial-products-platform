'use client';

import {
  mfaCodeRequestSchema,
  mfaReauthRequestSchema,
  mfaSetupRequestSchema,
  type MfaSetupResponse,
} from '@fpp/contracts';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import { QRCodeSVG } from 'qrcode.react';
import { useState, type ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { RecoveryCodesPanel } from '@/components/app/recovery-codes-panel';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { TextField } from '@/components/ui/text-field';
import { useAuth } from '@/lib/auth/auth-provider';
import { applyApiError } from '@/lib/forms';

/**
 * Where the user is in setting up, or changing, two-step verification. This is kept here and not
 * derived from the profile: enabling MFA flips `mfaEnabled` as soon as the server confirms, and a
 * screen that followed the profile would swap itself away and hide the recovery codes, which are
 * shown only once.
 */
type Flow =
  | { step: 'idle' }
  | { step: 'password' }
  | { step: 'scan'; setup: MfaSetupResponse }
  | { step: 'codes'; codes: readonly string[]; headline: string }
  | { step: 'disable' }
  | { step: 'regenerate' };

const WRONG_PASSWORD = { 'invalid-current-password': 'currentPassword' } as const;
const WRONG_CODE = { 'invalid-mfa-code': 'code' } as const;
const WRONG_PASSWORD_OR_CODE = { ...WRONG_PASSWORD, ...WRONG_CODE } as const;

export function MfaSection() {
  const { me, reloadMe } = useAuth();
  const queryClient = useQueryClient();
  const [flow, setFlow] = useState<Flow>({ step: 'idle' });
  const [notice, setNotice] = useState<string | null>(null);

  if (me === undefined) return null;
  const enabled = me.user.mfaEnabled;
  const idle = () => setFlow({ step: 'idle' });

  async function finish(message: string | null) {
    setNotice(message);
    setFlow({ step: 'idle' });
    await reloadMe();
    // Turning MFA on signs the other devices out, so the sessions list is out of date.
    void queryClient.invalidateQueries({ queryKey: ['sessions'] });
  }

  let body: ReactNode;
  switch (flow.step) {
    case 'idle':
      body = enabled ? (
        <div className="flex flex-col gap-3">
          <p className="text-sm">
            Two-step verification is <strong>on</strong>.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => setFlow({ step: 'regenerate' })}>
              Generate new recovery codes
            </Button>
            <Button type="button" variant="outline" onClick={() => setFlow({ step: 'disable' })}>
              Turn off
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-sm">
            Two-step verification is <strong>off</strong>.
          </p>
          <div>
            <Button type="button" onClick={() => setFlow({ step: 'password' })}>
              Turn on two-step verification
            </Button>
          </div>
        </div>
      );
      break;
    case 'password':
      body = <StartStep onCancel={idle} onStarted={(setup) => setFlow({ step: 'scan', setup })} />;
      break;
    case 'scan':
      body = (
        <ScanStep
          setup={flow.setup}
          onCancel={idle}
          onEnabled={(codes) =>
            setFlow({ step: 'codes', codes, headline: 'Two-step verification is on' })
          }
        />
      );
      break;
    case 'codes':
      body = (
        <div className="flex flex-col gap-3">
          <p className="text-sm font-medium">{flow.headline}</p>
          <RecoveryCodesPanel codes={flow.codes} onDone={() => void finish(null)} />
        </div>
      );
      break;
    case 'disable':
      body = (
        <ReauthStep
          action="disable"
          onCancel={idle}
          onDone={() => void finish('Two-step verification is off.')}
        />
      );
      break;
    case 'regenerate':
      body = (
        <ReauthStep
          action="regenerate"
          onCancel={idle}
          onCodes={(codes) =>
            setFlow({ step: 'codes', codes, headline: 'Your old recovery codes no longer work' })
          }
        />
      );
      break;
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Two-step verification</CardTitle>
        <CardDescription>
          Ask for a code from an authenticator app in addition to your password when signing in.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {notice && flow.step === 'idle' ? <Alert>{notice}</Alert> : null}
        {body}
      </CardContent>
    </Card>
  );
}

function StartStep({
  onStarted,
  onCancel,
}: {
  onStarted: (setup: MfaSetupResponse) => void;
  onCancel: () => void;
}) {
  const { api } = useAuth();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm({
    resolver: zodResolver(mfaSetupRequestSchema),
    defaultValues: { currentPassword: '' },
  });

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      onStarted(await api.security.setupMfa(values));
    } catch (error) {
      setFormError(applyApiError(error, form.setError, ['currentPassword'], WRONG_PASSWORD));
    }
  });

  return (
    <form
      onSubmit={(event) => void onSubmit(event)}
      noValidate
      className="flex max-w-md flex-col gap-4"
    >
      <p className="text-sm text-muted-foreground">
        Confirm your password to start. This keeps someone who borrowed your session from adding
        their own device.
      </p>
      {formError ? <Alert variant="error">{formError}</Alert> : null}
      <TextField
        label="Current password"
        type="password"
        autoComplete="current-password"
        autoFocus
        error={form.formState.errors.currentPassword?.message}
        {...form.register('currentPassword')}
      />
      <div className="flex gap-2">
        <Button type="submit" loading={form.formState.isSubmitting}>
          Continue
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** "JBSWY3DPEHPK3PXP" becomes "JBSW Y3DP EHPK 3PXP", which is easier to type from a screen. */
export function groupSecret(secret: string): string {
  return secret.replace(/(.{4})(?=.)/g, '$1 ');
}

function ScanStep({
  setup,
  onEnabled,
  onCancel,
}: {
  setup: MfaSetupResponse;
  onEnabled: (codes: readonly string[]) => void;
  onCancel: () => void;
}) {
  const { api } = useAuth();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm({
    resolver: zodResolver(mfaCodeRequestSchema),
    defaultValues: { code: '' },
  });

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      const result = await api.security.enableMfa(values);
      onEnabled(result.recoveryCodes);
    } catch (error) {
      setFormError(applyApiError(error, form.setError, ['code'], WRONG_CODE));
    }
  });

  return (
    <div className="flex flex-col gap-4">
      <ol className="list-decimal pl-5 text-sm [&>li]:mb-1">
        <li>Open an authenticator app on your phone.</li>
        <li>Scan this code, or type the key below into the app.</li>
        <li>Enter the 6-digit code the app shows.</li>
      </ol>
      <div className="flex flex-wrap items-start gap-6">
        {/* A light background is required for the code to scan, in dark mode too. */}
        <div className="rounded-md bg-white p-3">
          <QRCodeSVG
            value={setup.otpauthUrl}
            size={176}
            bgColor="#ffffff"
            fgColor="#000000"
            title="QR code for your authenticator app"
          />
        </div>
        <div className="flex flex-col gap-1 text-sm">
          <span className="text-muted-foreground">Key to type by hand</span>
          <code className="rounded bg-muted px-2 py-1 font-mono tracking-wide">
            {groupSecret(setup.secret)}
          </code>
        </div>
      </div>
      <form
        onSubmit={(event) => void onSubmit(event)}
        noValidate
        className="flex max-w-xs flex-col gap-4"
      >
        <p className="text-sm text-muted-foreground">
          Turning this on signs out your other devices.
        </p>
        {formError ? <Alert variant="error">{formError}</Alert> : null}
        <TextField
          label="Verification code"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          autoFocus
          error={form.formState.errors.code?.message}
          {...form.register('code')}
        />
        <div className="flex gap-2">
          <Button type="submit" loading={form.formState.isSubmitting}>
            Turn on
          </Button>
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        </div>
      </form>
    </div>
  );
}

type ReauthProps =
  | { action: 'disable'; onCancel: () => void; onDone: () => void; onCodes?: never }
  | {
      action: 'regenerate';
      onCancel: () => void;
      onCodes: (codes: readonly string[]) => void;
      onDone?: never;
    };

/** Turning MFA off, or replacing the recovery codes, needs both factors: the password and a code. */
function ReauthStep(props: ReauthProps) {
  const { api } = useAuth();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm({
    resolver: zodResolver(mfaReauthRequestSchema),
    defaultValues: { currentPassword: '', code: '' },
  });
  const disabling = props.action === 'disable';

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      if (props.action === 'disable') {
        await api.security.disableMfa(values);
        props.onDone();
      } else {
        const result = await api.security.regenerateRecoveryCodes(values);
        props.onCodes(result.recoveryCodes);
      }
    } catch (error) {
      setFormError(
        applyApiError(error, form.setError, ['currentPassword', 'code'], WRONG_PASSWORD_OR_CODE),
      );
    }
  });

  return (
    <form
      onSubmit={(event) => void onSubmit(event)}
      noValidate
      className="flex max-w-md flex-col gap-4"
    >
      <p className="text-sm text-muted-foreground">
        {disabling
          ? 'Turning this off makes your password the only thing protecting your account.'
          : 'New codes replace the old ones, which stop working immediately.'}{' '}
        Confirm with your password and a code from your authenticator app.
      </p>
      {formError ? <Alert variant="error">{formError}</Alert> : null}
      <TextField
        label="Current password"
        type="password"
        autoComplete="current-password"
        autoFocus
        error={form.formState.errors.currentPassword?.message}
        {...form.register('currentPassword')}
      />
      <TextField
        label="Verification code"
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        error={form.formState.errors.code?.message}
        {...form.register('code')}
      />
      <div className="flex gap-2">
        <Button
          type="submit"
          variant={disabling ? 'destructive' : 'default'}
          loading={form.formState.isSubmitting}
        >
          {disabling ? 'Turn off' : 'Generate new codes'}
        </Button>
        <Button type="button" variant="ghost" onClick={props.onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
