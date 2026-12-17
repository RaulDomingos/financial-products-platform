export const LOCKOUT_THRESHOLD = 5;
const BASE_LOCK_MS = 60_000;
const MAX_LOCK_MS = 15 * 60_000;

/**
 * Progressive lockout: the first 4 failures are free (typos happen); from the
 * 5th, the account is locked 1 minute, and every further failure doubles the
 * lock up to 15 minutes. The counter resets on a successful login, and an
 * expired lock keeps the counter, so an attacker resuming immediately faces the
 * doubled duration rather than a fresh budget.
 */
export function lockoutDurationMs(consecutiveFailures: number): number {
  if (consecutiveFailures < LOCKOUT_THRESHOLD) return 0;
  const doublings = Math.min(consecutiveFailures - LOCKOUT_THRESHOLD, 10);
  return Math.min(BASE_LOCK_MS * 2 ** doublings, MAX_LOCK_MS);
}
