/**
 * 桌面更新器的纯逻辑：安装形态判定、版本比较、发布筛选与状态初值。
 * 不依赖 Electron / electron-updater，供主进程与单测共用。
 */

export type InstallKind = 'dev' | 'nsis' | 'appimage' | 'deb' | 'pacman' | 'manual';

export type UpdatePhase =
  | 'disabled'
  | 'manual'
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'up-to-date'
  | 'error';

export interface UpdateProgress {
  percent: number;
  transferred: number;
  total: number;
  bytesPerSecond: number;
}

export interface UpdateState {
  phase: UpdatePhase;
  installKind: InstallKind;
  currentVersion: string;
  latestVersion: string | null;
  progress: UpdateProgress | null;
  error: string | null;
  releaseUrl: string;
  checkedAt: number | null;
  canInstall: boolean;
}

export const RELEASE_REPO = 'Thecnfor/cbr-maw';
export const RELEASES_PAGE_URL = `https://github.com/${RELEASE_REPO}/releases`;
export const RELEASES_API_URL = `https://api.github.com/repos/${RELEASE_REPO}/releases?per_page=30`;

export function buildReleaseUrl(version?: string | null): string {
  if (!version) return RELEASES_PAGE_URL;
  return `${RELEASES_PAGE_URL}/tag/v${version.replace(/^v/i, '')}`;
}

export function supportsAutoUpdate(kind: InstallKind): boolean {
  return kind === 'nsis' || kind === 'appimage' || kind === 'deb' || kind === 'pacman';
}

/** deb / pacman 安装需要提权，退出应用时静默触发会在无预期时弹出授权框。 */
export function autoInstallOnQuit(kind: InstallKind): boolean {
  return kind === 'nsis' || kind === 'appimage';
}

export interface InstallKindInput {
  platform: NodeJS.Platform;
  isDev: boolean;
  appImage?: string;
  portableDir?: string;
  readPackageType: () => string | null;
  /** 缺少 app-update.yml 时 electron-updater 无法工作，按手动下载处理。 */
  hasUpdateConfig?: boolean;
}

export function detectInstallKind(input: InstallKindInput): InstallKind {
  if (input.isDev) return 'dev';
  if (input.hasUpdateConfig === false) return 'manual';
  if (input.platform === 'win32') return input.portableDir ? 'manual' : 'nsis';
  if (input.platform === 'darwin') return 'manual';
  if (input.platform === 'linux') {
    if (input.appImage) return 'appimage';
    const packageType = input.readPackageType()?.trim().toLowerCase();
    if (packageType === 'deb') return 'deb';
    if (packageType === 'pacman') return 'pacman';
  }
  return 'manual';
}

export function initialState(kind: InstallKind, currentVersion: string): UpdateState {
  const phase: UpdatePhase = kind === 'dev' ? 'disabled' : supportsAutoUpdate(kind) ? 'idle' : 'manual';
  return {
    phase,
    installKind: kind,
    currentVersion,
    latestVersion: null,
    progress: null,
    error: null,
    releaseUrl: buildReleaseUrl(),
    checkedAt: null,
    canInstall: false,
  };
}

export function withCanInstall(state: UpdateState): UpdateState {
  return {
    ...state,
    canInstall: state.phase === 'downloaded' && supportsAutoUpdate(state.installKind),
  };
}

interface ParsedVersion {
  major: number;
  minor: number;
  patch: number;
  prerelease: Array<string | number>;
}

export function parseVersion(raw: string): ParsedVersion | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/i.exec(raw.trim());
  if (!match) return null;
  const prerelease = match[4]
    ? match[4].split('.').map((part) => (/^\d+$/.test(part) ? Number(part) : part))
    : [];
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease,
  };
}

function comparePrerelease(a: Array<string | number>, b: Array<string | number>): number {
  if (a.length === 0 && b.length === 0) return 0;
  if (a.length === 0) return 1;
  if (b.length === 0) return -1;
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i += 1) {
    const left = a[i];
    const right = b[i];
    if (left === undefined) return -1;
    if (right === undefined) return 1;
    if (left === right) continue;
    if (typeof left === 'number' && typeof right === 'number') return left < right ? -1 : 1;
    if (typeof left === 'number') return -1;
    if (typeof right === 'number') return 1;
    return left < right ? -1 : 1;
  }
  return 0;
}

export function compareVersions(a: string, b: string): number {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (!left && !right) return 0;
  if (!left) return -1;
  if (!right) return 1;
  if (left.major !== right.major) return left.major < right.major ? -1 : 1;
  if (left.minor !== right.minor) return left.minor < right.minor ? -1 : 1;
  if (left.patch !== right.patch) return left.patch < right.patch ? -1 : 1;
  return comparePrerelease(left.prerelease, right.prerelease);
}

export function isPrereleaseVersion(version: string): boolean {
  const parsed = parseVersion(version);
  return Boolean(parsed && parsed.prerelease.length > 0);
}

export interface LatestRelease {
  version: string;
  htmlUrl: string;
}

interface GitHubReleaseLike {
  tag_name?: unknown;
  draft?: unknown;
  prerelease?: unknown;
  html_url?: unknown;
}

export function pickLatestRelease(
  releases: unknown,
  options: { allowPrerelease: boolean },
): LatestRelease | null {
  if (!Array.isArray(releases)) return null;
  let best: { version: string; htmlUrl: string } | null = null;
  for (const item of releases) {
    if (!item || typeof item !== 'object') continue;
    const release = item as GitHubReleaseLike;
    if (release.draft === true) continue;
    if (!options.allowPrerelease && release.prerelease === true) continue;
    if (typeof release.tag_name !== 'string') continue;
    const version = release.tag_name.trim().replace(/^v/i, '');
    const parsed = parseVersion(version);
    if (!parsed) continue;
    if (parsed.prerelease.length > 0 && !options.allowPrerelease) continue;
    if (!best || compareVersions(version, best.version) > 0) {
      const htmlUrl =
        typeof release.html_url === 'string' && /^https:\/\/github\.com\//i.test(release.html_url)
          ? release.html_url
          : buildReleaseUrl(version);
      best = { version, htmlUrl };
    }
  }
  return best;
}
