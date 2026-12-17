import { describe, expect, it } from 'vitest';
import { generateOpaqueToken, hashToken, safeEqual } from './tokens';

describe('opaque tokens', () => {
  it('generates url-safe 256-bit tokens that satisfy the contract format', () => {
    const { token } = generateOpaqueToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('never repeats', () => {
    const tokens = new Set(Array.from({ length: 1000 }, () => generateOpaqueToken().token));
    expect(tokens.size).toBe(1000);
  });

  it('stores a hex sha-256 digest that differs from the token', () => {
    const { token, hash } = generateOpaqueToken();
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain(token);
    expect(hashToken(token)).toBe(hash);
  });

  it('matches the known sha-256 test vector', () => {
    expect(hashToken('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
});

describe('safeEqual', () => {
  it('compares equal and unequal strings, including different lengths', () => {
    expect(safeEqual('same', 'same')).toBe(true);
    expect(safeEqual('same', 'diff')).toBe(false);
    expect(safeEqual('short', 'longer-value')).toBe(false);
  });
});
