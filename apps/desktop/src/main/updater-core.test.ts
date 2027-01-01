import { describe, expect, it } from 'vitest';
import {
  autoInstallOnQuit,
  compareVersions,
  detectInstallKind,
  initialState,
  isPrereleaseVersion,
  pickLatestRelease,
  supportsAutoUpdate,
  withCanInstall,
} from './updater-core.js';

describe('detectInstallKind', () => {
  it('keeps dev builds out of the update flow', () => {
    expect(
      detectInstallKind({
        platform: 'win32',
        isDev: true,
        readPackageType: () => null,
      }),
    ).toBe('dev');
  });

  it('maps Windows installers and portable builds', () => {
    expect(
      detectInstallKind({ platform: 'win32', isDev: false, readPackageType: () => null }),
    ).toBe('nsis');
    expect(
      detectInstallKind({
        platform: 'win32',
        isDev: false,
        portableDir: '/tmp/portable',
        readPackageType: () => null,
      }),
    ).toBe('manual');
  });

  it('falls back to manual download when app-update.yml is missing', () => {
    expect(
      detectInstallKind({
        platform: 'win32',
        isDev: false,
        hasUpdateConfig: false,
        readPackageType: () => null,
      }),
    ).toBe('manual');
  });

  it('detects AppImage, deb and pacman on Linux', () => {
    expect(
      detectInstallKind({
        platform: 'linux',
        isDev: false,
        appImage: '/opt/CBR-MAW.AppImage',
        readPackageType: () => null,
      }),
    ).toBe('appimage');
    expect(
      detectInstallKind({ platform: 'linux', isDev: false, readPackageType: () => 'deb\n' }),
    ).toBe('deb');
    expect(
      detectInstallKind({ platform: 'linux', isDev: false, readPackageType: () => 'pacman' }),
    ).toBe('pacman');
    expect(
      detectInstallKind({ platform: 'linux', isDev: false, readPackageType: () => null }),
    ).toBe('manual');
  });

  it('treats macOS as manual download', () => {
    expect(
      detectInstallKind({ platform: 'darwin', isDev: false, readPackageType: () => null }),
    ).toBe('manual');
  });
});

describe('version helpers', () => {
  it('orders releases and prereleases', () => {
    expect(compareVersions('1.2.0', '1.1.9')).toBe(1);
    expect(compareVersions('1.2.0-alpha.1', '1.2.0')).toBe(-1);
    expect(compareVersions('1.2.0-alpha.2', '1.2.0-alpha.10')).toBe(-1);
    expect(compareVersions('1.2.0-beta.1', '1.2.0-alpha.9')).toBe(1);
    expect(compareVersions('v1.2.0', '1.2.0')).toBe(0);
  });

  it('detects prerelease suffixes', () => {
    expect(isPrereleaseVersion('1.2.0-beta.1')).toBe(true);
    expect(isPrereleaseVersion('1.2.0')).toBe(false);
    expect(isPrereleaseVersion('not-a-version')).toBe(false);
  });
});

describe('pickLatestRelease', () => {
  const releases = [
    { tag_name: 'v1.2.0', prerelease: false, draft: false, html_url: 'https://github.com/Thecnfor/cbr-maw/releases/tag/v1.2.0' },
    { tag_name: 'v1.3.0-alpha.1', prerelease: true, draft: false, html_url: 'https://github.com/Thecnfor/cbr-maw/releases/tag/v1.3.0-alpha.1' },
    { tag_name: 'v9.9.9', prerelease: false, draft: true },
  ];

  it('skips prereleases and drafts for stable clients', () => {
    expect(pickLatestRelease(releases, { allowPrerelease: false })?.version).toBe('1.2.0');
  });

  it('lets prerelease clients see the newest prerelease', () => {
    expect(pickLatestRelease(releases, { allowPrerelease: true })?.version).toBe('1.3.0-alpha.1');
  });

  it('ignores malformed payloads', () => {
    expect(pickLatestRelease(null, { allowPrerelease: true })).toBeNull();
    expect(pickLatestRelease([{ tag_name: 'nightly' }], { allowPrerelease: true })).toBeNull();
  });
});

describe('update state helpers', () => {
  it('marks only auto-updatable platforms as supported', () => {
    expect(supportsAutoUpdate('nsis')).toBe(true);
    expect(supportsAutoUpdate('appimage')).toBe(true);
    expect(supportsAutoUpdate('deb')).toBe(true);
    expect(supportsAutoUpdate('pacman')).toBe(true);
    expect(supportsAutoUpdate('manual')).toBe(false);
    expect(supportsAutoUpdate('dev')).toBe(false);
  });

  it('only installs on quit for nsis and AppImage', () => {
    expect(autoInstallOnQuit('nsis')).toBe(true);
    expect(autoInstallOnQuit('appimage')).toBe(true);
    expect(autoInstallOnQuit('deb')).toBe(false);
    expect(autoInstallOnQuit('pacman')).toBe(false);
  });

  it('derives initial phase and install capability from install kind', () => {
    expect(initialState('dev', '1.1.0').phase).toBe('disabled');
    expect(initialState('manual', '1.1.0').phase).toBe('manual');
    expect(initialState('nsis', '1.1.0').phase).toBe('idle');
    expect(withCanInstall({ ...initialState('deb', '1.1.0'), phase: 'downloaded' }).canInstall).toBe(
      true,
    );
    expect(withCanInstall({ ...initialState('manual', '1.1.0'), phase: 'downloaded' }).canInstall).toBe(
      false,
    );
  });
});
