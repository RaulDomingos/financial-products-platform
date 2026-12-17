import { describe, expect, it } from 'vitest';
import { LOCKOUT_THRESHOLD, lockoutDurationMs } from './lockout-policy';

describe('lockoutDurationMs', () => {
  it('does not lock before the threshold', () => {
    for (let failures = 0; failures < LOCKOUT_THRESHOLD; failures++) {
      expect(lockoutDurationMs(failures)).toBe(0);
    }
  });

  it('locks for one minute at the threshold and doubles on each further failure', () => {
    const minutes = [5, 6, 7, 8, 9].map((failures) => lockoutDurationMs(failures) / 60_000);
    expect(minutes).toEqual([1, 2, 4, 8, 15]);
  });

  it('never exceeds fifteen minutes, even for absurd counters', () => {
    expect(lockoutDurationMs(10)).toBe(15 * 60_000);
    expect(lockoutDurationMs(10_000)).toBe(15 * 60_000);
  });
});
