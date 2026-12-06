/**
 * Chromium OSINT 安全域 B 的硬约束配置。
 *
 * 保持纯数据与纯函数，不引入 electron，便于单测直接断言安全基线
 * （零 preload、sandbox、contextIsolation、nodeIntegration=false、权限全拒、导航按源精确比对）。
 */

export const OSINT_PARTITION = 'persist:osint';

/** 安全域 B 的 webPreferences：与安全域 A 物理隔离，零 preload。 */
export const OSINT_WEB_PREFERENCES = {
  partition: OSINT_PARTITION,
  preload: undefined,
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
  nodeIntegrationInWorker: false,
  webviewTag: false,
  offscreen: true,
} as const;

/** 网页永远不可导航到的内部协议与来源。 */
const FORBIDDEN_SCHEMES = ['cbr-app:', 'file:', 'devtools:', 'chrome:', 'chrome-extension:'];

/** 安全域 B 无头渲染并发窗口硬上限。 */
export const OSINT_HEADLESS_POOL_LIMIT = 2;

/** 单次抓取或渲染超时上限（ms）。 */
export const OSINT_DEFAULT_TIMEOUT_MS = 20_000;

/** 登录弹窗等待上限（ms）。 */
export const OSINT_LOGIN_TIMEOUT_MS = 180_000;

/**
 * 安全域 B 导航守卫：只允许 http/https 且非内部协议。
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

/** 弹窗与新窗口一律拒绝。 */
export function shouldDenyWindowOpen(): boolean {
  return true;
}

/** 安全域 B 权限一律拒绝（摄像头/定位/通知/剪贴板等）。 */
export function osintPermissionGranted(): boolean {
  return false;
}

const CHALLENGE_MARKERS = [
  'cf-turnstile',
  'challenges.cloudflare.com',
  'verify you are human',
  'g-recaptcha',
  'h-captcha',
  'hcaptcha.com',
  'altcha-widget',
  'just a moment...',
  'attention required! | cloudflare',
];

/**
 * 确定性检测反机器人挑战与人机验证门禁。
 * 命中后立即中止，严禁点击、等待或求解。
 */
export function detectChallengeMarker(
  httpStatus: number | null | undefined,
  headers: Record<string, string | string[] | undefined> | undefined,
  bodySample: string,
): string | null {
  if (httpStatus === 451) return 'HTTP 451 受区域或法务访问限制';
  const cfMitigated = headers?.['cf-mitigated'];
  const cfVal = Array.isArray(cfMitigated) ? cfMitigated[0] : cfMitigated;
  if (typeof cfVal === 'string' && cfVal.toLowerCase().includes('challenge')) {
    return '命中 Cloudflare challenge 门禁，已中止抓取';
  }
  const low = bodySample.slice(0, 65_536).toLowerCase();
  for (const marker of CHALLENGE_MARKERS) {
    if (low.includes(marker)) {
      return `检测到反机器人门禁（${marker}），严禁绕过`;
    }
  }
  if (
    httpStatus === 403 &&
    (low.includes('captcha') || low.includes('cloudflare') || low.includes('access denied'))
  ) {
    return '上游返回 HTTP 403 访问拦截';
  }
  return null;
}
