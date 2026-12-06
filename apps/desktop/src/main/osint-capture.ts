import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { OsintBundleResult } from '@cbr-maw/core';
import { BrowserWindow, session } from 'electron';
import {
  detectChallengeMarker,
  isOsintNavigationAllowed,
  OSINT_DEFAULT_TIMEOUT_MS,
  OSINT_HEADLESS_POOL_LIMIT,
  OSINT_LOGIN_TIMEOUT_MS,
  OSINT_PARTITION,
  OSINT_WEB_PREFERENCES,
} from './osint-sandbox.js';
import { looksLikeLoginWall, sanitizeOsintText, wrapUntrusted } from './osint-sanitize.js';

/**
 * Chromium OSINT 抓取执行。
 *
 * 运行在 Main：安全域 B（`persist:osint`）的 `BrowserWindow` 只能由 Main 创建。
 * - 受控无头窗口池：硬上限 2 个并发 `offscreen` 实例，超时立即销毁；
 * - `sessionFetchOsint`：复用 `persist:osint` 分区网络栈与合法登录态；
 * - `renderOsintBundle`：导出完整 `outerHTML` 与 CDP XHR JSON 至 `spool_dir`；
 * - `openOsintLogin`：人工登录窗强制分离 CDP，避免触发风控。
 */

export interface OsintCaptureResult {
  url: string;
  title: string;
  text: string;
  need_login: boolean;
}

export interface OsintCaptureOptions {
  timeoutMs?: number;
  maxChars?: number;
}

export interface OsintXhrResponse {
  url: string;
  json: unknown;
}

export interface OsintXhrResult {
  url: string;
  responses: OsintXhrResponse[];
}

let activeHeadless = 0;
const waiters: Array<() => void> = [];

async function withHeadlessPool<T>(fn: () => Promise<T>): Promise<T> {
  if (activeHeadless >= OSINT_HEADLESS_POOL_LIMIT) {
    await new Promise<void>((resolve) => waiters.push(resolve));
  }
  activeHeadless += 1;
  try {
    return await fn();
  } finally {
    activeHeadless -= 1;
    const next = waiters.shift();
    if (next) next();
  }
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
    const timer = setTimeout(() => reject(new Error(`OSINT_TIMEOUT:${url}`)), timeoutMs);
    win.webContents.once('did-finish-load', () => {
      clearTimeout(timer);
      resolve();
    });
    win.webContents.once('did-fail-load', (_event, code, description) => {
      clearTimeout(timer);
      reject(new Error(`OSINT_LOAD_FAIL:${code} ${description}`));
    });
  });
}

function sha256Hex(buf: Buffer | string): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function writeAtomic(dest: string, data: Buffer | string): void {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, dest);
}

/** 分区原生网络栈直取，落盘到 `spool_dir` 供采集器统一编译。 */
export async function sessionFetchOsint(req: {
  request_id: string;
  url: string;
  headers?: Record<string, string>;
  timeout_ms?: number;
  spool_dir: string;
}): Promise<OsintBundleResult> {
  if (!isOsintNavigationAllowed(req.url)) {
    return { status: 'blocked_navigation', reason: `OSINT 导航被安全域 B 拒绝：${req.url}` };
  }
  const osintSession = session.fromPartition(OSINT_PARTITION);
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), req.timeout_ms || OSINT_DEFAULT_TIMEOUT_MS);
  try {
    const resp = await osintSession.fetch(req.url, {
      headers: req.headers,
      signal: ac.signal,
      redirect: 'follow',
    });
    const finalUrl = resp.url || req.url;
    if (!isOsintNavigationAllowed(finalUrl)) {
      return {
        status: 'blocked_navigation',
        final_url: finalUrl,
        http_status: resp.status,
        reason: `重定向目标违反安全域 B 导航守卫：${finalUrl}`,
      };
    }

    const buf = Buffer.from(await resp.arrayBuffer());
    const headerMap: Record<string, string> = {};
    resp.headers.forEach((v, k) => {
      headerMap[k.toLowerCase()] = v;
    });
    const bodyStr = buf.toString('utf8');
    const challenge = detectChallengeMarker(resp.status, headerMap, bodyStr);
    if (challenge) {
      return {
        status: 'restricted',
        final_url: finalUrl,
        http_status: resp.status,
        reason: challenge,
      };
    }
    if (resp.status === 401 || resp.status === 403 || looksLikeLoginWall(finalUrl, '')) {
      return {
        status: 'need_login',
        final_url: finalUrl,
        http_status: resp.status,
        reason: `站点返回 HTTP ${resp.status} 或跳转登录页`,
      };
    }

    const outPath = path.join(req.spool_dir, `${req.request_id}.raw`);
    writeAtomic(outPath, buf);
    return {
      status: 'ok',
      final_url: finalUrl,
      http_status: resp.status,
      raw_body_path: outPath,
      raw_sha256: sha256Hex(buf),
      xhr_json_path: null,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const isTimeout = msg.includes('AbortError') || msg.includes('aborted');
    return {
      status: isTimeout ? 'timeout' : 'error',
      reason: msg,
    };
  } finally {
    clearTimeout(timer);
  }
}

/** 无头渲染并导出完整 `outerHTML` 与 CDP XHR JSON 至 `spool_dir`。 */
export async function renderOsintBundle(req: {
  request_id: string;
  url: string;
  timeout_ms?: number;
  capture_xhr?: boolean;
  spool_dir: string;
}): Promise<OsintBundleResult> {
  if (!isOsintNavigationAllowed(req.url)) {
    return { status: 'blocked_navigation', reason: `OSINT 导航被安全域 B 拒绝：${req.url}` };
  }
  const timeoutMs = req.timeout_ms || OSINT_DEFAULT_TIMEOUT_MS;
  const captureXhr = req.capture_xhr ?? true;
  return withHeadlessPool(async () => {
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
        // 无关响应或已被回收：不阻断整页渲染。
      }
    };

    try {
      if (captureXhr) {
        debuggerHandle.attach('1.3');
        debuggerHandle.on('message', onMessage);
        await debuggerHandle.sendCommand('Network.enable');
      }
      const loaded = waitForLoad(win, req.url, timeoutMs);
      await win.loadURL(req.url);
      await loaded;

      if (captureXhr) {
        await new Promise((r) => setTimeout(r, 600));
      }

      const finalUrl = win.webContents.getURL();
      if (!isOsintNavigationAllowed(finalUrl)) {
        return {
          status: 'blocked_navigation',
          final_url: finalUrl,
          reason: `导航跳转至非法来源：${finalUrl}`,
        };
      }

      const extracted = (await win.webContents.executeJavaScript(
        '({ title: document.title, outerHTML: document.documentElement ? document.documentElement.outerHTML : "" })',
        true,
      )) as { title?: unknown; outerHTML?: unknown };
      const title = typeof extracted.title === 'string' ? extracted.title : '';
      const outerHTML = typeof extracted.outerHTML === 'string' ? extracted.outerHTML : '';

      const challenge = detectChallengeMarker(200, undefined, outerHTML);
      if (challenge) {
        return {
          status: 'restricted',
          final_url: finalUrl,
          http_status: 200,
          reason: challenge,
        };
      }
      if (looksLikeLoginWall(finalUrl, title)) {
        return {
          status: 'need_login',
          final_url: finalUrl,
          http_status: 200,
          reason: '页面命中登录墙，需人工完成登录',
        };
      }

      const htmlPath = path.join(req.spool_dir, `${req.request_id}.outer.html`);
      const htmlBuf = Buffer.from(outerHTML, 'utf8');
      writeAtomic(htmlPath, htmlBuf);

      let xhrPath: string | null = null;
      if (captureXhr && responses.length > 0) {
        xhrPath = path.join(req.spool_dir, `${req.request_id}.xhr.json`);
        writeAtomic(xhrPath, JSON.stringify(responses));
      }

      return {
        status: 'ok',
        final_url: finalUrl,
        http_status: 200,
        raw_body_path: htmlPath,
        raw_sha256: sha256Hex(htmlBuf),
        xhr_json_path: xhrPath,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        status: msg.startsWith('OSINT_TIMEOUT:') ? 'timeout' : 'error',
        reason: msg,
      };
    } finally {
      debuggerHandle.removeListener('message', onMessage);
      if (debuggerHandle.isAttached()) debuggerHandle.detach();
      if (!win.isDestroyed()) win.destroy();
    }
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
  const timeoutMs = opts.timeoutMs ?? OSINT_DEFAULT_TIMEOUT_MS;
  return withHeadlessPool(async () => {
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
  });
}

/** 抓取页面过程中捕获的 XHR JSON 响应（CDP Network 域）。 */
export async function captureOsintXhr(url: string, opts: OsintCaptureOptions = {}): Promise<OsintXhrResult> {
  if (!isOsintNavigationAllowed(url)) {
    throw new Error(`OSINT 导航被安全域 B 拒绝：${url}`);
  }
  const timeoutMs = opts.timeoutMs ?? OSINT_DEFAULT_TIMEOUT_MS;
  return withHeadlessPool(async () => {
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
  });
}

/**
 * 弹出隔离登录窗，让用户在同一 OSINT 分区完成登录。
 * 强制分离 CDP，关闭窗口后返回。
 */
export async function openOsintLogin(url: string, timeoutMs = OSINT_LOGIN_TIMEOUT_MS): Promise<void> {
  if (!isOsintNavigationAllowed(url)) {
    throw new Error(`OSINT 登录窗导航被拒绝：${url}`);
  }
  const win = createSandboxWindow(true);
  if (win.webContents.debugger.isAttached()) {
    win.webContents.debugger.detach();
  }
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      if (!win.isDestroyed()) win.destroy();
      reject(new Error(`OSINT_LOGIN_TIMEOUT:${url}`));
    }, timeoutMs);
    win.once('closed', () => {
      clearTimeout(timer);
      resolve();
    });
    void win.loadURL(url);
  });
}
