import { describe, expect, it } from 'vitest';
import {
  detectChallengeMarker,
  isOsintNavigationAllowed,
  OSINT_HEADLESS_POOL_LIMIT,
  OSINT_PARTITION,
  OSINT_WEB_PREFERENCES,
  osintPermissionGranted,
  shouldDenyWindowOpen,
} from './osint-sandbox.js';

describe('OSINT sandbox security baseline (domain B)', () => {
  it('uses an isolated partition and zero preload', () => {
    expect(OSINT_PARTITION).toBe('persist:osint');
    expect(OSINT_WEB_PREFERENCES.partition).toBe('persist:osint');
    expect(OSINT_WEB_PREFERENCES.preload).toBeUndefined();
    expect(OSINT_HEADLESS_POOL_LIMIT).toBe(2);
  });

  it('keeps the hardened webPreferences', () => {
    expect(OSINT_WEB_PREFERENCES.sandbox).toBe(true);
    expect(OSINT_WEB_PREFERENCES.contextIsolation).toBe(true);
    expect(OSINT_WEB_PREFERENCES.nodeIntegration).toBe(false);
    expect(OSINT_WEB_PREFERENCES.nodeIntegrationInWorker).toBe(false);
    expect(OSINT_WEB_PREFERENCES.webviewTag).toBe(false);
  });

  it('denies all browser permissions', () => {
    expect(osintPermissionGranted()).toBe(false);
  });

  it('denies window.open', () => {
    expect(shouldDenyWindowOpen()).toBe(true);
  });

  it('only allows http/https navigation and blocks internal schemes', () => {
    expect(isOsintNavigationAllowed('https://example.com/a')).toBe(true);
    expect(isOsintNavigationAllowed('http://example.com')).toBe(true);
    expect(isOsintNavigationAllowed('cbr-app://local/index.html')).toBe(false);
    expect(isOsintNavigationAllowed('file:///etc/passwd')).toBe(false);
    expect(isOsintNavigationAllowed('devtools://devtools/bundled/x')).toBe(false);
    expect(isOsintNavigationAllowed('javascript:alert(1)')).toBe(false);
    expect(isOsintNavigationAllowed('not a url')).toBe(false);
  });

  it('detects anti-bot challenge gates immediately', () => {
    expect(detectChallengeMarker(403, { 'cf-mitigated': 'challenge' }, '')).toContain('Cloudflare');
    expect(detectChallengeMarker(200, undefined, '<div class="cf-turnstile"></div>')).toContain(
      'cf-turnstile',
    );
    expect(detectChallengeMarker(200, undefined, '<html><body>正常公告正文</body></html>')).toBeNull();
  });
});
