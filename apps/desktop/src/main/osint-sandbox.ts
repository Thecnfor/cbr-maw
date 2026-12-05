/**
 * Chromium OSINT 安全域 B 的硬约束配置（harness-redesign §12.3 / §14, fix.md #5）。
 *
 * 这里刻意保持为**纯数据 + 纯函数**，不 import electron：
 * - 安全基线可以被单测直接断言（零 preload、sandbox、contextIsolation、
 *   nodeIntegration=false、权限全拒、导航按源精确比对）；
 * - 真正创建 `BrowserWindow` 的代码在 main/index.ts，只负责读取这里的配置，
 *   避免安全策略散落在命令式代码里被误改。
 */

export const OSINT_PARTITION = 'persist:osint';

/** 安全域 B 的 webPreferences：与安全域 A 物理隔离，且更严格（零 preload）。 */
export const OSINT_WEB_PREFERENCES = {
  partition: OSINT_PARTITION,
  // 零 preload：网页无法获得任何桥接能力。
  preload: undefined,
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
  nodeIntegrationInWorker: false,
  webviewTag: false,
  // 后台无头抓取默认关闭图形，降低指纹与资源消耗。
  offscreen: true,
} as const;

/** 网页永远不可导航到的内部协议/来源。 */
const FORBIDDEN_SCHEMES = ['cbr-app:', 'file:', 'devtools:', 'chrome:', 'chrome-extension:'];

/**
 * 安全域 B 导航守卫：只允许 http/https 且非内部协议。
 * 返回 true 表示放行，false 表示必须拦截。
 */
export function isOsintNavigationAllowed(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  return !FORBIDDEN_SCHEMES.includes(parsed.protocol);
}

/** 弹窗/新窗口一律拒绝，改为在当前隔离 WebContents 内导航。 */
export function shouldDenyWindowOpen(): boolean {
  return true;
}

/** 安全域 B 权限一律拒绝（摄像头/定位/通知/剪贴板等）。 */
export function osintPermissionGranted(): boolean {
  return false;
}
