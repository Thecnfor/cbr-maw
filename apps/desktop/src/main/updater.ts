import fs from 'node:fs';
import path from 'node:path';
import { getCbrEnv } from '@cbr-maw/core';
import { app, type BrowserWindow, ipcMain, net, shell, type WebContents } from 'electron';
import electronUpdater, { type ProgressInfo, type UpdateInfo } from 'electron-updater';
import {
  autoInstallOnQuit,
  buildReleaseUrl,
  compareVersions,
  detectInstallKind,
  initialState,
  isPrereleaseVersion,
  pickLatestRelease,
  RELEASES_API_URL,
  supportsAutoUpdate,
  type UpdateState,
  withCanInstall,
} from './updater-core.js';

// electron-updater 是 CJS 包，Node ESM 识别不到 `autoUpdater` 这个 getter 具名导出，必须走默认导入。
const { autoUpdater } = electronUpdater;

export const UPDATE_CHANNELS = {
  state: 'cbr:update:state',
  getState: 'cbr:update:getState',
  check: 'cbr:update:check',
  install: 'cbr:update:install',
  openRelease: 'cbr:update:openRelease',
} as const;

const INITIAL_CHECK_DELAY_MS = 10_000;
const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;

export interface UpdaterOptions {
  getWindow: () => BrowserWindow | null;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return typeof error === 'string' && error ? error : '更新失败';
}

function readPackageType(): string | null {
  try {
    return fs.readFileSync(path.join(process.resourcesPath, 'package-type'), 'utf8');
  } catch {
    return null;
  }
}

/**
 * 主进程唯一持有 electron-updater：检查、下载、安装与 IPC 都在这里收口。
 * Windows NSIS / Linux AppImage / deb / pacman 走官方更新器；macOS 与 Portable 只查版本并跳转 Release 页。
 */
export function setupUpdater({ getWindow }: UpdaterOptions): void {
  const env = getCbrEnv();
  const isDev = Boolean(env.ELECTRON_RENDERER_URL) || !app.isPackaged;
  const kind = detectInstallKind({
    platform: process.platform,
    isDev,
    appImage: env.APPIMAGE,
    portableDir: env.PORTABLE_EXECUTABLE_DIR,
    readPackageType,
    hasUpdateConfig: fs.existsSync(path.join(process.resourcesPath, 'app-update.yml')),
  });
  const currentVersion = app.getVersion();
  let state = initialState(kind, currentVersion);
  let inFlight = false;

  const isMainWindow = (sender: WebContents | null): boolean => {
    const win = getWindow();
    return Boolean(win && !win.isDestroyed() && sender === win.webContents);
  };

  const publish = (next: UpdateState): void => {
    state = withCanInstall(next);
    const win = getWindow();
    if (win && !win.isDestroyed()) win.webContents.send(UPDATE_CHANNELS.state, state);
  };

  const patch = (next: Partial<UpdateState>): void => {
    publish({ ...state, ...next });
  };

  if (supportsAutoUpdate(kind)) {
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = autoInstallOnQuit(kind);
    autoUpdater.allowPrerelease = isPrereleaseVersion(currentVersion);
    autoUpdater.allowDowngrade = false;
    autoUpdater.disableWebInstaller = true;
    autoUpdater.logger = {
      info: (message?: unknown) => console.info('[cbr:update]', message),
      warn: (message?: unknown) => console.warn('[cbr:update]', message),
      error: (message?: unknown) => console.error('[cbr:update]', message),
      debug: (message: string) => console.debug('[cbr:update]', message),
    };
    autoUpdater.on('checking-for-update', () => {
      patch({ phase: 'checking', error: null });
    });
    autoUpdater.on('update-available', (info: UpdateInfo) => {
      patch({
        phase: 'available',
        latestVersion: info.version,
        error: null,
        releaseUrl: buildReleaseUrl(info.version),
      });
    });
    autoUpdater.on('download-progress', (progress: ProgressInfo) => {
      patch({
        phase: 'downloading',
        progress: {
          percent: Math.max(0, Math.min(100, Math.round(progress.percent))),
          transferred: progress.transferred,
          total: progress.total,
          bytesPerSecond: progress.bytesPerSecond,
        },
      });
    });
    autoUpdater.on('update-downloaded', (info: UpdateInfo) => {
      patch({
        phase: 'downloaded',
        latestVersion: info.version,
        progress: null,
        error: null,
        checkedAt: Date.now(),
        releaseUrl: buildReleaseUrl(info.version),
      });
    });
    autoUpdater.on('update-not-available', (info: UpdateInfo) => {
      patch({
        phase: 'up-to-date',
        latestVersion: info.version,
        progress: null,
        error: null,
        checkedAt: Date.now(),
      });
    });
    autoUpdater.on('error', (error: Error) => {
      patch({ phase: 'error', error: errorMessage(error), progress: null, checkedAt: Date.now() });
    });
  }

  const checkManual = async (): Promise<UpdateState> => {
    publish({ ...state, phase: 'checking', error: null });
    try {
      const response = await net.fetch(RELEASES_API_URL, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'CBR-MAW' },
      });
      if (!response.ok) throw new Error(`GitHub API ${response.status}`);
      const payload: unknown = await response.json();
      const latest = pickLatestRelease(payload, {
        allowPrerelease: isPrereleaseVersion(currentVersion),
      });
      if (!latest) {
        patch({ phase: 'error', error: '未找到可用发布版本', checkedAt: Date.now() });
      } else if (compareVersions(latest.version, currentVersion) > 0) {
        patch({
          phase: 'available',
          latestVersion: latest.version,
          releaseUrl: latest.htmlUrl,
          progress: null,
          error: null,
          checkedAt: Date.now(),
        });
      } else {
        patch({
          phase: 'up-to-date',
          latestVersion: latest.version,
          progress: null,
          error: null,
          checkedAt: Date.now(),
        });
      }
    } catch (error) {
      patch({ phase: 'error', error: errorMessage(error), progress: null, checkedAt: Date.now() });
    }
    return state;
  };

  const check = async (): Promise<UpdateState> => {
    if (state.phase === 'disabled') return state;
    if (inFlight || state.phase === 'checking' || state.phase === 'downloading') return state;
    if (state.phase === 'downloaded') return state;
    if (state.phase === 'available' && supportsAutoUpdate(kind)) return state;
    if (!supportsAutoUpdate(kind)) {
      inFlight = true;
      try {
        return await checkManual();
      } finally {
        inFlight = false;
      }
    }
    inFlight = true;
    try {
      await autoUpdater.checkForUpdates();
    } catch (error) {
      patch({ phase: 'error', error: errorMessage(error), progress: null, checkedAt: Date.now() });
    } finally {
      inFlight = false;
    }
    return state;
  };

  const install = (): boolean => {
    if (state.phase !== 'downloaded' || !supportsAutoUpdate(kind)) return false;
    try {
      autoUpdater.quitAndInstall(true, true);
      return true;
    } catch (error) {
      patch({ phase: 'error', error: errorMessage(error), progress: null });
      return false;
    }
  };

  const openRelease = async (): Promise<boolean> => {
    if (!/^https:\/\/github\.com\//i.test(state.releaseUrl)) return false;
    await shell.openExternal(state.releaseUrl);
    return true;
  };

  ipcMain.handle(UPDATE_CHANNELS.getState, (event) => (isMainWindow(event.sender) ? state : null));
  ipcMain.handle(UPDATE_CHANNELS.check, async (event) => (isMainWindow(event.sender) ? check() : null));
  ipcMain.handle(UPDATE_CHANNELS.install, (event) => (isMainWindow(event.sender) ? install() : false));
  ipcMain.handle(UPDATE_CHANNELS.openRelease, async (event) =>
    isMainWindow(event.sender) ? openRelease() : false,
  );

  if (state.phase !== 'disabled') {
    const runCheck = () => {
      void check();
    };
    const initialTimer = setTimeout(runCheck, INITIAL_CHECK_DELAY_MS);
    const interval = setInterval(() => {
      if (
        state.phase === 'idle' ||
        state.phase === 'manual' ||
        state.phase === 'up-to-date' ||
        state.phase === 'error'
      ) {
        runCheck();
      }
    }, CHECK_INTERVAL_MS);
    app.once('will-quit', () => {
      clearTimeout(initialTimer);
      clearInterval(interval);
    });
  }
}
