import { BrowserWindow } from 'electron';
import { isOsintNavigationAllowed, OSINT_WEB_PREFERENCES } from './osint-sandbox.js';
import { looksLikeLoginWall, sanitizeOsintText, wrapUntrusted } from './osint-sanitize.js';

/**
 * Chromium OSINT 抓取执行（harness-redesign §4 / §12.3 / D14）。
 *
 * 运行在 Main：安全域 B（`persist:osint`）的 `BrowserWindow` 只能由 Main 创建。
 * - 后台无头渲染：`show:false` + `offscreen`，抓取完即销毁；
 * - DOM 提取：`executeJavaScript` 取 `document.body.innerText`；
 * - XHR JSON 捕获：CDP `Network.responseReceived` + `Network.getResponseBody`；
 * - `need_login`：撞上登录墙时返回标志，由调用方弹出隔离登录窗。
 *
 * 抓到的正文一律经 `sanitizeOsintText` + `wrapUntrusted` 脱敏隔离后才可进入上下文。
 */

export interface OsintCaptureResult {
  url: string;
  title: string;
  /** 已脱敏并夹入 `untrusted_extract` 边界的正文。 */
  text: string;
  /** 是否撞上登录墙（需要人工登录）。 */
  need_login: boolean;
}

export interface OsintCaptureOptions {
  timeoutMs?: number;
  maxChars?: number;
}

function createSandboxWindow(visible = false): BrowserWindow {
  return new BrowserWindow({
    show: visible,
    width: 1280,
    height: 900,
    webPreferences: { ...OSINT_WEB_PREFERENCES, offscreen: !visible },
  });
}

function waitForLoad(win: BrowserWindow, url: string, timeoutMs: number): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`OSINT 抓取超时：${url}`)), timeoutMs);
    win.webContents.once('did-finish-load', () => {
      clearTimeout(timer);
      resolve();
    });
    win.webContents.once('did-fail-load', (_event, code, description) => {
      clearTimeout(timer);
      reject(new Error(`OSINT 加载失败：${code} ${description}`));
    });
  });
}

/** 抓取单页正文并脱敏隔离。 */
export async function captureOsintPage(
  url: string,
  opts: OsintCaptureOptions = {},
): Promise<OsintCaptureResult> {
  if (!isOsintNavigationAllowed(url)) {
    throw new Error(`OSINT 导航被安全域 B 拒绝：${url}`);
  }
  const timeoutMs = opts.timeoutMs ?? 20_000;
  const win = createSandboxWindow(false);
  try {
    const loaded = waitForLoad(win, url, timeoutMs);
    await win.loadURL(url);
    await loaded;

    const extracted = (await win.webContents.executeJavaScript(
      '({ title: document.title, text: document.body ? document.body.innerText : "" })',
      true,
    )) as { title?: unknown; text?: unknown };

    const finalUrl = win.webContents.getURL();
    const title = typeof extracted.title === 'string' ? extracted.title : '';
    const raw = typeof extracted.text === 'string' ? extracted.text : '';
    return {
      url: finalUrl,
      title,
      text: wrapUntrusted(sanitizeOsintText(raw, opts.maxChars), finalUrl),
      need_login: looksLikeLoginWall(finalUrl, title),
    };
  } finally {
    if (!win.isDestroyed()) win.destroy();
  }
}

export interface OsintXhrResponse {
  url: string;
  json: unknown;
}

export interface OsintXhrResult {
  url: string;
  responses: OsintXhrResponse[];
}

/** 抓取页面过程中捕获的 XHR JSON 响应（CDP Network 域）。 */
export async function captureOsintXhr(url: string, opts: OsintCaptureOptions = {}): Promise<OsintXhrResult> {
  if (!isOsintNavigationAllowed(url)) {
    throw new Error(`OSINT 导航被安全域 B 拒绝：${url}`);
  }
  const timeoutMs = opts.timeoutMs ?? 20_000;
  const win = createSandboxWindow(false);
  const debuggerHandle = win.webContents.debugger;
  const responses: OsintXhrResponse[] = [];

  const onMessage = async (_event: unknown, method: string, params: unknown): Promise<void> => {
    if (method !== 'Network.responseReceived') return;
    const payload = params as {
      requestId?: string;
      response?: { url?: string; mimeType?: string };
    };
    const requestId = payload.requestId;
    const mimeType = payload.response?.mimeType ?? '';
    if (!requestId || !mimeType.includes('json')) return;
    try {
      const body = (await debuggerHandle.sendCommand('Network.getResponseBody', { requestId })) as {
        body?: string;
        base64Encoded?: boolean;
      };
      const text = body.base64Encoded
        ? Buffer.from(body.body ?? '', 'base64').toString('utf8')
        : (body.body ?? '');
      responses.push({ url: payload.response?.url ?? '', json: JSON.parse(text) as unknown });
    } catch {
      // 无关响应或已被回收：不阻断整页抓取。
    }
  };

  try {
    debuggerHandle.attach('1.3');
    debuggerHandle.on('message', onMessage);
    await debuggerHandle.sendCommand('Network.enable');
    const loaded = waitForLoad(win, url, timeoutMs);
    await win.loadURL(url);
    await loaded;
    return { url: win.webContents.getURL(), responses };
  } finally {
    debuggerHandle.removeListener('message', onMessage);
    if (debuggerHandle.isAttached()) debuggerHandle.detach();
    if (!win.isDestroyed()) win.destroy();
  }
}

/**
 * 弹出隔离登录窗，让用户在同一 OSINT 分区完成登录。
 * 关闭窗口后 resolve；登录态由 `persist:osint` 分区持久化。
 */
export async function openOsintLogin(url: string): Promise<void> {
  if (!isOsintNavigationAllowed(url)) {
    throw new Error(`OSINT 登录窗导航被拒绝：${url}`);
  }
  const win = createSandboxWindow(true);
  await new Promise<void>((resolve) => {
    win.once('closed', () => resolve());
    void win.loadURL(url);
  });
}
