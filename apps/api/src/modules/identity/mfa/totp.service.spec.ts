import { describe, expect, it } from 'vitest';
import { FixedClock, SECOND } from '../../../common/time/clock';
import { TotpService } from './totp.service';

// 1,800,000,015 s falls 15 s into the step that starts at 1,800,000,000 s.
const START = new Date(1_800_000_015 * 1000);

function setup() {
  const clock = new FixedClock(START);
  const totp = new TotpService(clock);
  const secret = totp.generateSecret();
  return { clock, totp, secret };
}

describe('TotpService', () => {
  it('generates 160-bit base32 secrets that are never repeated', () => {
    const { totp } = setup();
    const secrets = new Set(Array.from({ length: 50 }, () => totp.generateSecret()));
    expect(secrets.size).toBe(50);
    for (const secret of secrets) expect(secret).toMatch(/^[A-Z2-7]{32}$/);
  });

  it('builds an otpauth uri an authenticator app can scan', () => {
    const { totp, secret } = setup();
    const url = new URL(totp.otpauthUrl('ana@atlasridge.example', secret));
    expect(url.protocol).toBe('otpauth:');
    expect(url.host).toBe('totp');
    expect(url.searchParams.get('secret')).toBe(secret);
    expect(url.searchParams.get('issuer')).toBe('Financial Products Platform');
    expect(decodeURIComponent(url.pathname)).toContain('ana@atlasridge.example');
  });

  it('accepts the current code and reports its time step', async () => {
    const { totp, secret } = setup();
    const result = await totp.verify(secret, await totp.codeAt(secret, START));
    expect(result).toEqual({ valid: true, timeStep: 60_000_000 });
  });

  it('accepts the previous and the next step (30 s of clock drift) but nothing further', async () => {
    const { totp, secret, clock } = setup();
    const code = await totp.codeAt(secret, START);

    clock.set(new Date(START.getTime() + 30 * SECOND));
    expect((await totp.verify(secret, code)).valid).toBe(true);
    clock.set(new Date(START.getTime() + 60 * SECOND));
    expect((await totp.verify(secret, code)).valid).toBe(false);

    const future = await totp.codeAt(secret, new Date(START.getTime() + 30 * SECOND));
    clock.set(START);
    expect((await totp.verify(secret, future)).valid).toBe(true);
    const farFuture = await totp.codeAt(secret, new Date(START.getTime() + 90 * SECOND));
    expect((await totp.verify(secret, farFuture)).valid).toBe(false);
  });

  it('rejects a code that is not newer than the last accepted step (replay)', async () => {
    const { totp, secret } = setup();
    const code = await totp.codeAt(secret, START);
    const first = await totp.verify(secret, code);
    if (!first.valid) throw new Error('expected the first use to be valid');

    expect((await totp.verify(secret, code, first.timeStep)).valid).toBe(false);
    expect((await totp.verify(secret, code, first.timeStep - 1)).valid).toBe(true);
  });

  it('rejects a code from a different secret', async () => {
    const { totp, secret } = setup();
    const other = totp.generateSecret();
    expect((await totp.verify(secret, await totp.codeAt(other, START))).valid).toBe(false);
  });

  it('treats malformed codes as invalid instead of throwing', async () => {
    const { totp, secret } = setup();
    for (const bad of ['', '12345', '1234567', 'abcdef', '12 456', "1'; DROP"]) {
      await expect(totp.verify(secret, bad)).resolves.toEqual({ valid: false });
    }
  });
});
