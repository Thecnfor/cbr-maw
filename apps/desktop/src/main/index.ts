import fs from 'node:fs';
import path from 'node:path';
import { extractUiFlags, getCbrEnv, loadDotEnv, resolveDataHome } from '@cbr-maw/core';
import type { MenuItemConstructorOptions, WebContents } from 'electron';
import { app, BrowserWindow, clipboard, ipcMain, Menu, protocol, screen, session, shell } from 'electron';
import { AuthService } from './auth-service.js';
import { BRIDGE_CONNECT_CHANNEL, type DesktopBridge, startDesktopBridge } from './bridge.js';
import { OidcClient } from './oidc-client.js';
import { isOsintNavigationAllowed, OSINT_PARTITION, osintPermissionGranted } from './osint-sandbox.js';
import { SafeStorageSecretStore } from './secure-store.js';
import { acquireSingleInstance } from './single-instance.js';
import { setupUpdater } from './updater.js';
import { parseWindowChrome, WINDOW_CHROME_CHANNEL } from './window-chrome.js';
import {
  loadWindowState,
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
  type PersistedWindowState,
  saveWindowState,
} from './window-state.js';

/**
 * 打包后的渲染进程只允许加载同源资源，不执行内联脚本。
 * 主题引导已挪到 public/theme-init.js，因此这里不需要 'unsafe-inline'。
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'cbr-app',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true,
    },
  },
]);

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
};

let mainWin: BrowserWindow | null = null;
let bridge: DesktopBridge | null = null;
let authService: AuthService | null = null;
let pendingAuthCallback: string | null = null;
let allowQuit = false;

if (!acquireSingleInstance(app, () => mainWin)) {
  app.exit(0);
}

if (process.defaultApp && process.argv.length >= 2) {
  app.setAsDefaultProtocolClient('cbr-maw', process.execPath, [path.resolve(process.argv[1])]);
} else {
  app.setAsDefaultProtocolClient('cbr-maw');
}

function handleAuthCallback(rawUrl: string): void {
  pendingAuthCallback = rawUrl;
  if (mainWin && !mainWin.isDestroyed()) {
    if (mainWin.isMinimized()) mainWin.restore();
    mainWin.show();
    mainWin.focus();
  }
  if (authService) {
    const callback = pendingAuthCallback;
    pendingAuthCallback = null;
    void authService.handleCallback(callback);
  }
}

app.on('second-instance', (_event, argv) => {
  const callback = argv.find((arg) => arg.startsWith('cbr-maw://auth/callback'));
  if (callback) handleAuthCallback(callback);
});

app.on('open-url', (event, rawUrl) => {
  if (rawUrl.startsWith('cbr-maw://auth/callback')) {
    event.preventDefault();
    handleAuthCallback(rawUrl);
  }
});

function resolveResourceRoot(): string {
  // Electron 45 在开发态也可能把 app.isPackaged 报成 true（bundled main 场景），
  // 只看标志位会把仓库根误判成 electron 自带的 resources 目录。
  // 以「哪个候选目录里真的有 configs/roles.json」为准，开发态再回退到仓库根。
  const isDev = Boolean(getCbrEnv().ELECTRON_RENDERER_URL);
  const candidates = [
    isDev ? path.resolve(app.getAppPath(), '../..') : process.resourcesPath,
    process.resourcesPath,
    path.resolve(app.getAppPath(), '../..'),
    path.resolve(import.meta.dirname, '../../../..'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'configs/roles.json'))) return dir;
  }
  return app.isPackaged ? process.resourcesPath : path.resolve(app.getAppPath(), '../..');
}

function createWindow(dataHome: string, resourceHome: string) {
  const windowStatePath = path.join(dataHome, 'window-state.json');
  const displays = screen.getAllDisplays().map((d) => d.workArea);
  const initialState = loadWindowState(windowStatePath, displays);
  // 开发态没有安装包的 .desktop 图标，Linux 任务栏会退化成 Electron 默认图标；
  // 显式给窗口一个品牌图标，保证和产品标识一致。
  const iconPath = path.join(resourceHome, 'assets', 'icon.png');

  mainWin = new BrowserWindow({
    ...(fs.existsSync(iconPath) ? { icon: iconPath } : {}),
    width: initialState.width,
    height: initialState.height,
    x: initialState.x,
    y: initialState.y,
    minWidth: MIN_WINDOW_WIDTH,
    minHeight: MIN_WINDOW_HEIGHT,
    // macOS 保留原生红绿灯（trafficLightPosition 与 44px 顶栏对齐）；
    // Windows/Linux 用 hidden + 自绘按钮，overlay 颜色与 --surface-base 一致。
    // 这里的颜色只是首帧默认值（深色令牌）；渲染进程拿到真实主题后会经
    // `cbr:window:chrome` 回传，避免浅色主题下留一块深色标题栏。
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'hidden',
    trafficLightPosition: process.platform === 'darwin' ? { x: 14, y: 14 } : undefined,
    titleBarOverlay:
      process.platform === 'win32' ? { color: '#0a0a0a', symbolColor: '#fafafa', height: 48 } : undefined,
    backgroundColor: '#000000',
    show: false,
    webPreferences: {
      preload: path.join(import.meta.dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      backgroundThrottling: false,
      spellcheck: false,
    },
  });

  // 桌面应用不该有网页缩放：固定 100%，禁用捏合缩放。
  // 开发态热重载可能在 frame 尚未就绪时调用，需吞掉「frame disposed」拒绝。
  void mainWin.webContents.setVisualZoomLevelLimits(1, 1).catch(() => undefined);
  mainWin.webContents.on('did-finish-load', () => {
    try {
      mainWin?.webContents.setZoomFactor(1);
    } catch {
      /* 窗口已关闭或 frame 已释放。 */
    }
    // 业务端口不再由 did-finish-load 主动下发：preload 加载后会通过
    // `cbr:bridge:request` 主动请求，Main 每次新建一条 MessageChannelMain。
  });
  let lastNormalBounds = mainWin.getNormalBounds();
  let persistTimer: ReturnType<typeof setTimeout> | null = null;

  const snapshotState = (): PersistedWindowState | null => {
    if (!mainWin || mainWin.isDestroyed()) return null;
    const maximized = mainWin.isMaximized();
    if (!maximized && !mainWin.isMinimized()) {
      lastNormalBounds = mainWin.getNormalBounds();
    }
    return {
      width: lastNormalBounds.width,
      height: lastNormalBounds.height,
      x: lastNormalBounds.x,
      y: lastNormalBounds.y,
      isMaximized: maximized,
    };
  };

  const flushWindowState = () => {
    if (persistTimer) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
    const state = snapshotState();
    if (state) saveWindowState(windowStatePath, state);
  };

  const scheduleWindowStateSave = () => {
    if (persistTimer) clearTimeout(persistTimer);
    persistTimer = setTimeout(flushWindowState, 250);
  };

  mainWin.on('resize', scheduleWindowStateSave);
  mainWin.on('move', scheduleWindowStateSave);
  mainWin.on('maximize', scheduleWindowStateSave);
  mainWin.on('unmaximize', scheduleWindowStateSave);
  mainWin.on('close', flushWindowState);

  mainWin.on('closed', () => {
    if (persistTimer) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
    mainWin = null;
  });

  // 首帧渲染后再显示，避免浅色闪屏。
  mainWin.once('ready-to-show', () => {
    if (mainWin && !mainWin.isDestroyed()) {
      if (initialState.isMaximized) mainWin.maximize();
      mainWin.show();
      if (getCbrEnv().CBR_DEVTOOLS === '1') {
        mainWin.webContents.openDevTools({ mode: 'detach' });
      }
    }
  });

  const devUrl = getCbrEnv().ELECTRON_RENDERER_URL;
  const loading = devUrl ? mainWin.loadURL(devUrl) : mainWin.loadURL('cbr-app://local/');
  // 开发态 Vite 尚未就绪时 loadURL 会拒绝；不接住就是一条未处理的 Promise 拒绝。
  void loading.catch((err) => {
    console.error('[cbr] 页面加载失败：', err instanceof Error ? err.message : String(err));
  });
}

app.whenReady().then(() => {
  if (!app.hasSingleInstanceLock()) return;
  const resourceHome = resolveResourceRoot();
  if (!app.isPackaged) {
    loadDotEnv(resourceHome);
  }
  const env = getCbrEnv();
  const uiFlags = extractUiFlags(env);
  const dataHome = resolveDataHome(env.CBR_DATA_HOME);
  fs.mkdirSync(dataHome, { recursive: true });

  ipcMain.on('cbr:desktop:uiFlags', (event) => {
    event.returnValue = uiFlags;
  });

  app.setName('CBR-MAW');
  if (process.platform === 'win32') app.setAppUserModelId('com.cbr.maw');

  // 纯本地桌面应用不需要摄像头/麦克风/定位/通知等任何浏览器权限，一律拒绝。
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);

  const secrets = new SafeStorageSecretStore(dataHome);
  // 业务中心迁到 utilityProcess：Main 只守护它、代理密钥、转发通知。
  bridge = startDesktopBridge({
    repoRoot: resourceHome,
    dataHome,
    secrets,
    onActivate: () => {
      if (mainWin && !mainWin.isDestroyed()) {
        mainWin.show();
        mainWin.focus();
      }
    },
  });

  const webDist = path.join(import.meta.dirname, '../renderer');
  const webRoot = fs.existsSync(webDist) ? fs.realpathSync(webDist) : path.resolve(webDist);
  const insideRoot = (candidate: string) => candidate === webRoot || candidate.startsWith(webRoot + path.sep);
  protocol.handle('cbr-app', async (request) => {
    const url = new URL(request.url);
    const rel = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/+/, '');
    const resolved = path.resolve(webRoot, rel);
    // 目录穿越防线：先查解析路径边界，再用 realpath 防符号链接逃逸。
    if (!insideRoot(resolved)) {
      return new Response('Forbidden', { status: 403 });
    }
    let filePath = resolved;
    try {
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(webRoot, 'index.html');
      }
      filePath = fs.realpathSync(filePath);
    } catch {
      return new Response('Not Found', { status: 404 });
    }
    if (!insideRoot(filePath)) {
      return new Response('Forbidden', { status: 403 });
    }
    const ext = path.extname(filePath).toLowerCase();
    const buf = fs.readFileSync(filePath);
    return new Response(buf, {
      status: 200,
      headers: {
        'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  });

  // 开发态由 electron-vite 提供页面（HMR 需要 ws），生产态统一注入 CSP。
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    if (getCbrEnv().ELECTRON_RENDERER_URL) {
      callback({ responseHeaders: details.responseHeaders });
      return;
    }
    callback({
      responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [CSP] },
    });
  });

  ipcMain.on(BRIDGE_CONNECT_CHANNEL, (event) => {
    const [port] = event.ports ?? [];
    if (port) bridge?.connectRendererPort(event.sender, port);
  });

  ipcMain.handle('cbr:window:minimize', () => mainWin?.minimize());
  ipcMain.handle('cbr:window:maximize', () => {
    if (mainWin?.isMaximized()) mainWin.unmaximize();
    else mainWin?.maximize();
  });
  ipcMain.handle('cbr:window:close', () => mainWin?.close());

  // 主题切换后由主窗口渲染进程回传 OS 绘制的底色与 WCO 配色（见 window-chrome.ts）。
  ipcMain.on(WINDOW_CHROME_CHANNEL, (event, payload: unknown) => {
    if (!mainWin || mainWin.isDestroyed() || event.sender !== mainWin.webContents) return;
    const chrome = parseWindowChrome(payload);
    if (!chrome) return;
    mainWin.setBackgroundColor(chrome.backgroundColor);
    if (process.platform === 'win32') {
      mainWin.setTitleBarOverlay({
        color: chrome.overlayColor,
        symbolColor: chrome.overlaySymbolColor,
        height: 48,
      });
    }
  });
  ipcMain.handle('cbr:secrets:hasKey', async () => Boolean(await secrets.get('DEEPSEEK_API_KEY')));
  // 渲染层默认拒绝全部 Web 权限，`navigator.clipboard` 会被拦下；复制统一走主进程。
  ipcMain.handle('cbr:clipboard:writeText', (_event, text: unknown) => {
    if (typeof text !== 'string') return false;
    clipboard.writeText(text);
    return true;
  });

  const authClient = { authBaseUrl: env.CBR_AUTH_BASE_URL };
  authService = new AuthService({
    oidc: new OidcClient({
      issuerUrl: env.CBR_AUTH_ISSUER_URL,
      clientId: env.CBR_AUTH_CLIENT_ID,
      redirectUri: env.CBR_AUTH_REDIRECT_URI,
    }),
    secrets,
    authClient,
    openAuthorizationUrl: (url) => void shell.openExternal(url.toString()),
    onState: (state) => {
      if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('cbr:auth:state', state);
    },
  });
  const auth = authService;
  ipcMain.handle('cbr:auth:getState', (event) =>
    event.sender === mainWin?.webContents ? auth.getState() : null,
  );
  ipcMain.handle('cbr:auth:login', (event) =>
    event.sender === mainWin?.webContents ? auth.beginLogin() : null,
  );
  ipcMain.handle('cbr:auth:logout', (event) =>
    event.sender === mainWin?.webContents ? auth.logout() : null,
  );
  ipcMain.handle('cbr:auth:selectWorkspace', (event, workspaceId: unknown) => {
    if (event.sender !== mainWin?.webContents || typeof workspaceId !== 'string') return null;
    return auth.selectWorkspace(workspaceId);
  });
  void auth.restore().catch(() => undefined);
  if (pendingAuthCallback) {
    const callback = pendingAuthCallback;
    pendingAuthCallback = null;
    void auth.handleCallback(callback);
  }

  // 安全域 B（OSINT 沙箱）：独立分区、零 preload、权限全拒、导航按源精确比对。
  setupOsintSandbox();

  setupUpdater({ getWindow: () => mainWin });

  createWindow(dataHome, resourceHome);
  installMenu();
});

/**
 * 初始化安全域 B 的 Chromium OSINT 沙箱。
 *
 * 只在这里挂载会话级守卫；具体抓取逻辑（webRequest/CDP 捕获、登录窗）在后续阶段接入。
 * 安全基线来自 `osint-sandbox.ts` 的纯数据配置，便于单测锁定、避免被误改。
 */
function setupOsintSandbox() {
  const osintSession = session.fromPartition(OSINT_PARTITION);
  osintSession.setPermissionRequestHandler((_wc, _permission, callback) =>
    callback(osintPermissionGranted()),
  );
  osintSession.setPermissionCheckHandler(() => osintPermissionGranted());
  // 阻断任何试图把 OSINT 分区的 Cookie/缓存挪进默认分区的通道。
  osintSession.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: !isOsintNavigationAllowed(details.url) && details.resourceType === 'mainFrame' });
  });
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// 全局导航护栏：不允许新窗口、内嵌 webview，也不允许跳出本应用源。
app.on('web-contents-created', (_event, contents) => {
  // 外链只交给系统浏览器，且只允许 https，绝不在应用内开新窗口。
  contents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  contents.on('will-attach-webview', (event) => event.preventDefault());
  contents.on('will-navigate', (event, url) => {
    if (!isAppUrl(url)) event.preventDefault();
  });
  contents.on('will-redirect', (event, url) => {
    if (!isAppUrl(url)) event.preventDefault();
  });
  installContextMenu(contents);
});

/** 用 URL 解析比较源，避免 `cbr-app://local.evil.com` 这类前缀绕过。 */
function isAppUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    const dev = getCbrEnv().ELECTRON_RENDERER_URL;
    if (dev) return url.origin === new URL(dev).origin;
    return url.protocol === 'cbr-app:' && url.host === 'local';
  } catch {
    return false;
  }
}

/** 原生应用菜单：快捷键走 Electron 菜单，再经 preload 转发给渲染层。 */
function installMenu() {
  const isMac = process.platform === 'darwin';
  const isDev = Boolean(getCbrEnv().ELECTRON_RENDERER_URL);
  const send = (action: string) => mainWin?.webContents.send('cbr:menu', action);
  // 与 web 端 `lib/spaces.ts` 的顺序保持一致：AI 工作台在最前。
  const spaces: Array<[string, string, string]> = [
    ['ai', 'AI 工作台', 'CmdOrCtrl+1'],
    ['situation', '态势', 'CmdOrCtrl+2'],
    ['investigation', '研判', 'CmdOrCtrl+3'],
    ['experiments', '研究', 'CmdOrCtrl+4'],
    ['library', '资料库', 'CmdOrCtrl+5'],
    ['doctor', '诊断', 'CmdOrCtrl+6'],
  ];

  const template: MenuItemConstructorOptions[] = [
    ...(isMac ? [{ role: 'appMenu' } as MenuItemConstructorOptions] : []),
    {
      label: '文件',
      submenu: [
        { label: '新建研判', accelerator: 'CmdOrCtrl+N', click: () => send('new-investigation') },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit', label: '退出' },
      ],
    },
    { role: 'editMenu', label: '编辑' },
    {
      label: '视图',
      submenu: [
        ...spaces.map(([id, label, accelerator]) => ({
          label,
          accelerator,
          click: () => send(`space:${id}`),
        })),
        { type: 'separator' },
        { label: '搜索与跳转', accelerator: 'CmdOrCtrl+K', click: () => send('command-palette') },
        { label: 'AI 侧栏', accelerator: 'CmdOrCtrl+J', click: () => send('toggle-ai') },
        { label: '设置', accelerator: 'CmdOrCtrl+,', click: () => send('space:settings') },
        ...(isDev
          ? ([
              { type: 'separator' },
              { role: 'reload' },
              { role: 'toggleDevTools' },
            ] as MenuItemConstructorOptions[])
          : []),
      ],
    },
    { role: 'windowMenu', label: '窗口' },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/** 右键菜单只给编辑能力，不暴露任何应用内部命令。 */
function installContextMenu(contents: WebContents) {
  contents.on('context-menu', (_event, params) => {
    const items: MenuItemConstructorOptions[] = [];
    if (params.isEditable) {
      items.push(
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '复制' },
        { role: 'paste', label: '粘贴' },
        { type: 'separator' },
        { role: 'selectAll', label: '全选' },
      );
    } else if (params.selectionText.trim()) {
      items.push({ role: 'copy', label: '复制' });
    }
    if (params.linkURL && /^https:\/\//i.test(params.linkURL)) {
      items.push(
        { type: 'separator' },
        {
          label: '在浏览器中打开链接',
          click: () => void shell.openExternal(params.linkURL),
        },
      );
    }
    if (items.length === 0) return;
    Menu.buildFromTemplate(items).popup({ window: mainWin ?? undefined });
  });
}

app.on('before-quit', (event) => {
  if (allowQuit) return;
  event.preventDefault();
  allowQuit = true;
  const shutdown = bridge ? bridge.shutdown() : Promise.resolve();
  void shutdown
    .catch((error: unknown) => {
      console.error('[cbr] 关闭后台服务失败：', error instanceof Error ? error.message : String(error));
    })
    .finally(() => app.exit(0));
});
