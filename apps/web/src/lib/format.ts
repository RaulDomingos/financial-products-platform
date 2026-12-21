function browserOf(userAgent: string): string {
  // Order matters: Edge and Opera also say "Chrome", and Chrome also says "Safari".
  if (/Edg(e|A|iOS)?\//.test(userAgent)) return 'Edge';
  if (/OPR\/|Opera/.test(userAgent)) return 'Opera';
  if (/Firefox\/|FxiOS\//.test(userAgent)) return 'Firefox';
  if (/Chrome\/|CriOS\//.test(userAgent)) return 'Chrome';
  if (/Safari\//.test(userAgent) && /Version\//.test(userAgent)) return 'Safari';
  return 'Unknown browser';
}

function systemOf(userAgent: string): string | null {
  // iPhone and iPad user agents also contain "Mac OS X".
  if (/iPhone|iPad|iPod/.test(userAgent)) return 'iOS';
  if (/Android/.test(userAgent)) return 'Android';
  if (/Windows/.test(userAgent)) return 'Windows';
  if (/Mac OS X|Macintosh/.test(userAgent)) return 'macOS';
  if (/CrOS/.test(userAgent)) return 'ChromeOS';
  if (/Linux|X11/.test(userAgent)) return 'Linux';
  return null;
}

/**
 * A short, human label for a device from its User-Agent header ("Chrome on Windows"). The header is
 * client-supplied, so the result is built only from fixed words (never the raw string, which also
 * bounds its length) and every pattern is a plain alternation that runs in linear time.
 */
export function describeUserAgent(userAgent: string | null | undefined): string {
  if (!userAgent) return 'Unknown device';
  const browser = browserOf(userAgent);
  const system = systemOf(userAgent);
  return system === null ? browser : `${browser} on ${system}`;
}

const UNITS: readonly { unit: Intl.RelativeTimeFormatUnit; seconds: number }[] = [
  { unit: 'year', seconds: 365 * 24 * 3600 },
  { unit: 'month', seconds: 30 * 24 * 3600 },
  { unit: 'day', seconds: 24 * 3600 },
  { unit: 'hour', seconds: 3600 },
  { unit: 'minute', seconds: 60 },
];

/** "5 minutes ago", "in 6 days", "just now": for a past or a future timestamp. */
export function formatRelativeTime(timestamp: string, now: Date): string {
  const target = new Date(timestamp).getTime();
  if (Number.isNaN(target)) return 'unknown';

  const deltaSeconds = Math.round((target - now.getTime()) / 1000);
  const formatter = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  for (const { unit, seconds } of UNITS) {
    if (Math.abs(deltaSeconds) >= seconds) {
      return formatter.format(Math.trunc(deltaSeconds / seconds), unit);
    }
  }
  return Math.abs(deltaSeconds) < 45
    ? 'just now'
    : formatter.format(Math.trunc(deltaSeconds / 60), 'minute');
}

/** An absolute date and time in the viewer's locale, for tooltips and exact records. */
export function formatDateTime(timestamp: string): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return 'unknown';
  return new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}
