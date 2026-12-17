import { describe, expect, it } from 'vitest';
import { addMilliseconds, FixedClock, MINUTE } from './clock';

describe('FixedClock', () => {
  it('stays still until advanced', () => {
    const clock = new FixedClock(new Date('2026-06-01T12:00:00.000Z'));
    expect(clock.now().toISOString()).toBe('2026-06-01T12:00:00.000Z');
    clock.advance(15 * MINUTE);
    expect(clock.now().toISOString()).toBe('2026-06-01T12:15:00.000Z');
  });

  it('returns copies so callers cannot move time by mutating the result', () => {
    const clock = new FixedClock();
    clock.now().setFullYear(1999);
    expect(clock.now().getUTCFullYear()).toBe(2026);
  });

  it('adds durations without mutating the input', () => {
    const base = new Date('2026-01-01T00:00:00.000Z');
    expect(addMilliseconds(base, MINUTE).toISOString()).toBe('2026-01-01T00:01:00.000Z');
    expect(base.toISOString()).toBe('2026-01-01T00:00:00.000Z');
  });
});
