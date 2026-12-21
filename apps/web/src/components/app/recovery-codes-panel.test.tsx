import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { RecoveryCodesPanel } from './recovery-codes-panel';

const CODES = Array.from({ length: 10 }, (_, i) => `ABCDE${i + 2}-GHJKLM`);

describe('RecoveryCodesPanel', () => {
  it('shows every code and warns that they appear only once', () => {
    render(<RecoveryCodesPanel codes={CODES} onDone={() => undefined} />);

    expect(screen.getAllByRole('listitem')).toHaveLength(10);
    expect(screen.getByText('ABCDE2-GHJKLM')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('not shown again');
  });

  it('will not let the user move on until they confirm the codes are saved', async () => {
    const onDone = vi.fn();
    render(<RecoveryCodesPanel codes={CODES} onDone={onDone} />);

    const done = screen.getByRole('button', { name: 'Done' });
    expect(done).toBeDisabled();
    await userEvent.click(done);
    expect(onDone).not.toHaveBeenCalled();

    await userEvent.click(screen.getByLabelText('I have saved these codes somewhere safe'));
    expect(done).toBeEnabled();
    await userEvent.click(done);
    expect(onDone).toHaveBeenCalledOnce();
  });

  it('locks Done again if the confirmation is withdrawn', async () => {
    render(<RecoveryCodesPanel codes={CODES} onDone={() => undefined} />);
    const box = screen.getByLabelText('I have saved these codes somewhere safe');

    await userEvent.click(box);
    await userEvent.click(box);

    expect(screen.getByRole('button', { name: 'Done' })).toBeDisabled();
  });
});

describe('RecoveryCodesPanel copy and download', () => {
  const writeText = vi.fn();
  const createObjectURL = vi.fn((_blob: Blob) => 'blob:codes');
  const revokeObjectURL = vi.fn();
  let click: MockInstance<() => void>;

  beforeEach(() => {
    writeText.mockReset();
    createObjectURL.mockClear();
    revokeObjectURL.mockClear();
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;
    click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  });
  afterEach(() => click.mockRestore());

  it('copies the codes, one per line', async () => {
    writeText.mockResolvedValue(undefined);
    render(<RecoveryCodesPanel codes={CODES} onDone={() => undefined} />);

    await userEvent.click(screen.getByRole('button', { name: 'Copy codes' }));

    expect(writeText).toHaveBeenCalledWith(CODES.join('\n'));
    expect(await screen.findByText('Copied to the clipboard.')).toBeInTheDocument();
  });

  it('says so, and tells the user what to do, when the clipboard is refused', async () => {
    writeText.mockRejectedValue(new Error('denied'));
    render(<RecoveryCodesPanel codes={CODES} onDone={() => undefined} />);

    await userEvent.click(screen.getByRole('button', { name: 'Copy codes' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Select the codes and copy them by hand',
    );
  });

  it('downloads a text file with the codes and nothing about the account', async () => {
    render(<RecoveryCodesPanel codes={CODES} onDone={() => undefined} />);

    await userEvent.click(screen.getByRole('button', { name: 'Download as a file' }));

    await waitFor(() => expect(click).toHaveBeenCalledOnce());
    const blob = createObjectURL.mock.calls[0]![0];
    const text = await blob.text();
    for (const code of CODES) expect(text).toContain(code);
    expect(text).toContain('Each code works once');
    expect(text).not.toMatch(/@/);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:codes');
  });
});
