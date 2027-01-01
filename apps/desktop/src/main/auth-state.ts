export interface ParsedAuthCallback {
  code: string;
  state: string;
}

export function parseAuthCallback(raw: string, expectedState: string): ParsedAuthCallback {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('登录回调不是合法 URL');
  }
  if (url.protocol !== 'cbr-maw:' || url.host !== 'auth' || url.pathname !== '/callback') {
    throw new Error('登录回调来源不受信任');
  }
  const providerError = url.searchParams.get('error');
  if (providerError) {
    const description = url.searchParams.get('error_description');
    throw new Error(`统一登录失败：${providerError}${description ? `（${description}）` : ''}`);
  }
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  if (!code || !state) throw new Error('登录回调缺少 code 或 state');
  if (state !== expectedState) throw new Error('登录 state 校验失败');
  return { code, state };
}

export function isBusinessTokenFresh(
  expiresAt: number | null,
  now = Date.now(),
  safetyWindowMs = 60_000,
): boolean {
  return typeof expiresAt === 'number' && expiresAt - now > safetyWindowMs;
}
