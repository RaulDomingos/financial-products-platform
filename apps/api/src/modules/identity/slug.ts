import { randomBytes } from 'node:crypto';

/**
 * Builds a URL-safe organization slug: a readable prefix from the name plus a
 * random suffix, which keeps slugs unique without a lookup-then-insert race.
 */
export function createSlug(name: string): string {
  const base = name
    .normalize('NFKD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
  const suffix = randomBytes(4).toString('hex');
  return base ? `${base}-${suffix}` : `org-${suffix}`;
}
