import { describe, expect, it } from 'vitest';
import { describeUserAgent, formatRelativeTime } from './format';

const UA = {
  chromeWindows:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  edgeWindows:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
  firefoxLinux: 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
  safariMac:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  safariIphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  chromeAndroid:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  operaWindows:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 OPR/115.0.0.0',
};

describe('describeUserAgent', () => {
  it.each([
    [UA.chromeWindows, 'Chrome on Windows'],
    [UA.edgeWindows, 'Edge on Windows'],
    [UA.firefoxLinux, 'Firefox on Linux'],
    [UA.safariMac, 'Safari on macOS'],
    [UA.safariIphone, 'Safari on iOS'],
    [UA.chromeAndroid, 'Chrome on Android'],
    [UA.operaWindows, 'Opera on Windows'],
  ])('describes %#', (agent, expected) => {
    expect(describeUserAgent(agent)).toBe(expected);
  });

  it('says so when there is no user agent', () => {
    expect(describeUserAgent(null)).toBe('Unknown device');
    expect(describeUserAgent(undefined)).toBe('Unknown device');
    expect(describeUserAgent('')).toBe('Unknown device');
  });

  it('never echoes an unrecognised, client-supplied string', () => {
    const label = describeUserAgent('<script>alert(1)</script>');
    expect(label).toBe('Unknown browser');
    expect(label).not.toContain('<');
  });

  it('answers quickly and briefly for a very long header', () => {
    const started = performance.now();
    const label = describeUserAgent('x'.repeat(200_000));
    expect(label).toBe('Unknown browser');
    expect(performance.now() - started).toBeLessThan(250);
  });
});

describe('formatRelativeTime', () => {
  const now = new Date('2026-12-20T12:00:00.000Z');
  const at = (offsetSeconds: number) =>
    new Date(now.getTime() + offsetSeconds * 1000).toISOString();

  it('says just now for the last few seconds', () => {
    expect(formatRelativeTime(at(-10), now)).toBe('just now');
    expect(formatRelativeTime(at(0), now)).toBe('just now');
  });

  it('counts minutes, hours and days back', () => {
    expect(formatRelativeTime(at(-5 * 60), now)).toBe('5 minutes ago');
    expect(formatRelativeTime(at(-3 * 3600), now)).toBe('3 hours ago');
    expect(formatRelativeTime(at(-2 * 86400), now)).toBe('2 days ago');
  });

  it('reads a future time, such as an expiry', () => {
    expect(formatRelativeTime(at(6 * 86400), now)).toBe('in 6 days');
    expect(formatRelativeTime(at(2 * 3600), now)).toBe('in 2 hours');
  });

  it('uses the natural word for one day', () => {
    expect(formatRelativeTime(at(-86400), now)).toBe('yesterday');
    expect(formatRelativeTime(at(86400), now)).toBe('tomorrow');
  });

  it('does not invent a time for garbage', () => {
    expect(formatRelativeTime('not a date', now)).toBe('unknown');
  });
});
