'use client';

import { useId, useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';

const FILE_HEADER = [
  'Financial Products Platform: recovery codes',
  'Each code works once. Keep this file somewhere safe and private.',
  '',
];

/**
 * The recovery codes are the way back into the account if the authenticator is lost, and the server
 * shows them only once. So the panel makes them easy to save (copy, download) and will not let the
 * user move on until they say they have.
 */
export function RecoveryCodesPanel({
  codes,
  onDone,
}: {
  codes: readonly string[];
  onDone: () => void;
}) {
  const checkboxId = useId();
  const [saved, setSaved] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);

  async function copy() {
    try {
      await navigator.clipboard.writeText(codes.join('\n'));
      setNotice({ kind: 'info', text: 'Copied to the clipboard.' });
    } catch {
      setNotice({ kind: 'error', text: 'Could not copy. Select the codes and copy them by hand.' });
    }
  }

  function download() {
    const blob = new Blob([[...FILE_HEADER, ...codes, ''].join('\n')], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'recovery-codes.txt';
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="flex flex-col gap-4">
      <Alert>
        Save these {codes.length} recovery codes now. Each works once, and they are not shown again.
        If you lose your authenticator app, they are the only way back into your account.
      </Alert>

      <ol className="grid grid-cols-2 gap-2 rounded-md border bg-muted p-4 font-mono text-sm">
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ol>

      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => void copy()}>
          Copy codes
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={download}>
          Download as a file
        </Button>
      </div>
      {notice ? (
        <Alert variant={notice.kind === 'error' ? 'error' : 'info'}>{notice.text}</Alert>
      ) : null}

      <label htmlFor={checkboxId} className="flex items-center gap-2 text-sm">
        <input
          id={checkboxId}
          type="checkbox"
          checked={saved}
          onChange={(event) => setSaved(event.target.checked)}
          className="size-4"
        />
        I have saved these codes somewhere safe
      </label>

      <div>
        <Button type="button" disabled={!saved} onClick={onDone}>
          Done
        </Button>
      </div>
    </div>
  );
}
