import { describe, expect, it } from 'vitest';
import { isBusinessTokenFresh, parseAuthCallback } from './auth-state.js';

describe('desktop auth helpers', () => {
  it('accepts only the registered custom callback with code and state', () => {
    const raw = 'cbr-maw://auth/callback?code=abc&state=xyz';
    expect(parseAuthCallback(raw, 'xyz')).toEqual({ code: 'abc', state: 'xyz' });
  });

  it('rejects mismatched state, wrong path and provider error', () => {
    expect(() => parseAuthCallback('cbr-maw://auth/callback?code=a&state=bad', 'xyz')).toThrow(/state/);
    expect(() => parseAuthCallback('cbr-maw://evil/callback?code=a&state=xyz', 'xyz')).toThrow(/回调/);
    expect(() =>
      parseAuthCallback('cbr-maw://auth/callback?error=access_denied&state=xyz', 'xyz'),
    ).toThrow(/access_denied/);
  });

  it('refreshes business token before expiry with a safety window', () => {
    const now = 1_000_000;
    expect(isBusinessTokenFresh(now + 120_000, now, 60_000)).toBe(true);
    expect(isBusinessTokenFresh(now + 30_000, now, 60_000)).toBe(false);
    expect(isBusinessTokenFresh(null, now)).toBe(false);
  });
});
