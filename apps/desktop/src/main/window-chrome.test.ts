import { describe, expect, it } from 'vitest';
import { parseWindowChrome } from './window-chrome.js';

const VALID = { overlayColor: '#ffffff', overlaySymbolColor: '#111111', backgroundColor: '#fafafa' };

describe('parseWindowChrome', () => {
  it('accepts the colours the renderer reads from design tokens', () => {
    expect(parseWindowChrome(VALID)).toEqual(VALID);
    expect(parseWindowChrome({ ...VALID, overlayColor: 'rgb(10 10 10 / 0.9)' })?.overlayColor).toBe(
      'rgb(10 10 10 / 0.9)',
    );
  });

  it('rejects junk and partial payloads', () => {
    expect(parseWindowChrome(null)).toBeNull();
    expect(parseWindowChrome('red')).toBeNull();
    expect(parseWindowChrome({})).toBeNull();
    expect(parseWindowChrome({ ...VALID, backgroundColor: '' })).toBeNull();
    expect(parseWindowChrome({ ...VALID, overlayColor: 'url(javascript:1)' })).toBeNull();
    expect(parseWindowChrome({ ...VALID, overlayColor: 'red; background: blue' })).toBeNull();
    expect(parseWindowChrome({ ...VALID, overlaySymbolColor: '  ' })).toBeNull();
  });

  it('trims values and drops extra keys before they reach the native window API', () => {
    const parsed = parseWindowChrome({ ...VALID, overlayColor: ' #000 ', extra: 'x' });
    expect(parsed).toEqual({ ...VALID, overlayColor: '#000' });
    expect(Object.keys(parsed as object)).toHaveLength(3);
  });
});
