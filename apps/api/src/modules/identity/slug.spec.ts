import { describe, expect, it } from 'vitest';
import { createSlug } from './slug';

describe('createSlug', () => {
  it('lower-cases, strips accents and replaces separators', () => {
    expect(createSlug('Banco Atlântico (Fictício)')).toMatch(
      /^banco-atlantico-ficticio-[0-9a-f]{8}$/,
    );
  });

  it('falls back to a generic prefix when the name has no usable characters', () => {
    expect(createSlug('!!! ???')).toMatch(/^org-[0-9a-f]{8}$/);
  });

  it('truncates long names without leaving a trailing dash', () => {
    const slug = createSlug(`${'a'.repeat(59)} bbbbbbbbb`);
    expect(slug).toMatch(/^a{59}-[0-9a-f]{8}$/);
  });

  it('gives two organizations with the same name different slugs', () => {
    expect(createSlug('Same Name')).not.toBe(createSlug('Same Name'));
  });
});
