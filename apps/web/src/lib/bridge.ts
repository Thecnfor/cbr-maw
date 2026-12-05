/**
 * 业务传输层（harness-redesign §4 / D12）。
 *
 * - **桌面端（唯一交付形态）**：渲染层经 `window.cbrBridge` 与 utilityProcess 的
 *   `MessagePort` 直连，所有 `/api` 请求与响应都不经过 Main；
 * - **纯浏览器 dev**：仅当 `import.meta.env.DEV` 成立时才回退到同源 `fetch`
 *   （Vite 代理到本地服务端）。生产态没有桥就显式失败 `E_BRIDGE_NOT_READY`，
 *   绝不让「看起来能跑」的 HTTP 兜底掩盖业务中心未就绪。
 *
 * 两条路径对上层暴露同一套接口，`lib/api.ts` 无需关心运行宿主。
 */

export interface TransportRequest {
  method: string;
  path: string;
  body?: FormData | string;
}

export interface TransportResponse {
  status: number;
  text: string;
}

export interface Transport {
  request(req: TransportRequest, signal?: AbortSignal): Promise<TransportResponse>;
  /** 流式请求：逐块回调原始文本，结束返回 HTTP 状态码。 */
  stream(
    req: TransportRequest,
    signal: AbortSignal | undefined,
    onChunk: (text: string) => void,
  ): Promise<number>;
}

interface CbrBridge {
  ready(): boolean;
  /** 等待与 utilityProcess 的握手完成；重启期间会挂起到新端口到达。 */
  whenReady?(): Promise<void>;
  send(
    input: { method: string; path: string; body?: FormData | string; key?: string },
    onCancel: (cancel: () => void) => void,
  ): Promise<{ status: number; text: string }>;
  stream(
    input: { method: string; path: string; body?: FormData | string; key?: string },
    onCancel: (cancel: () => void) => void,
    onChunk: (text: string) => void,
  ): Promise<number>;
  cancel(key: string): void;
}

declare global {
  interface Window {
    cbrBridge?: CbrBridge;
  }
}

/** 业务中心未就绪 / 正在重启时抛出的显式错误。 */
export class BridgeUnavailableError extends Error {
  readonly code = 'E_BRIDGE_NOT_READY';

  constructor(message = '业务中心未就绪') {
    super(message);
    this.name = 'BridgeUnavailableError';
  }
}

/** 首屏请求等待握手的上限；超过后显式失败，而不是无限挂起。 */
const BRIDGE_READY_TIMEOUT_MS = 10_000;

function bridgeHandle(): CbrBridge | undefined {
  if (typeof window === 'undefined') return undefined;
  return window.cbrBridge;
}

function timeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const guard = new Promise<T>((_, reject) => {
    timer = setTimeout(() => reject(new BridgeUnavailableError()), ms);
  });
  return Promise.race([promise, guard]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

/**
 * 桌面端首屏：必须先等到 MessagePort 握手完成，再发业务请求。
 *
 * utilityProcess 重启会让当前握手 promise 以「重启中」拒绝；这里在同一请求内
 * 重新等待下一次握手，直到超过总时限，避免一次重启就把首屏请求打挂。
 */
async function waitForBridge(bridge: CbrBridge): Promise<CbrBridge> {
  if (bridge.ready()) return bridge;
  const deadline = Date.now() + BRIDGE_READY_TIMEOUT_MS;
  while (!bridge.ready()) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new BridgeUnavailableError();
    const wait = bridge.whenReady?.();
    if (!wait) throw new BridgeUnavailableError();
    try {
      await timeout(wait, remaining);
    } catch {
      if (Date.now() >= deadline) throw new BridgeUnavailableError();
      // 握手被重启打断：下一轮 while 会取到新的 whenReady promise。
    }
  }
  return bridge;
}

let keySeq = 0;
function nextKey(): string {
  keySeq += 1;
  return `cbr_${keySeq}_${Math.random().toString(36).slice(2, 8)}`;
}

/** 同源 fetch 传输：**仅开发态**使用（浏览器调试或 Vite 代理）。 */
const httpTransport: Transport = {
  async request(req, signal) {
    const res = await fetch(req.path, {
      method: req.method,
      body: req.body as BodyInit | undefined,
      signal,
      headers: typeof req.body === 'string' ? { 'Content-Type': 'application/json' } : undefined,
    });
    return { status: res.status, text: await res.text() };
  },
  async stream(req, signal, onChunk) {
    const res = await fetch(req.path, {
      method: 'POST',
      body: req.body as BodyInit | undefined,
      signal,
      headers: typeof req.body === 'string' ? { 'Content-Type': 'application/json' } : undefined,
    });
    if (!res.body) throw new Error('无法建立流式连接');
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        onChunk(decoder.decode(value, { stream: true }));
      }
    } finally {
      reader.releaseLock();
    }
    return res.status;
  },
};

/** 生产态无桥：任何请求都显式失败，不用 HTTP 兜底掩盖问题。 */
const unavailableTransport: Transport = {
  async request() {
    throw new BridgeUnavailableError();
  },
  async stream() {
    throw new BridgeUnavailableError();
  },
};

/** MessagePort 桥传输（桌面端）。 */
const bridgeTransport: Transport = {
  async request(req, signal) {
    const bridge = await waitForBridge(bridgeHandle() as CbrBridge);
    const key = nextKey();
    const onAbort = () => bridge.cancel(key);
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
    try {
      return await bridge.send({ method: req.method, path: req.path, body: req.body, key }, () => undefined);
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  },
  async stream(req, signal, onChunk) {
    const bridge = await waitForBridge(bridgeHandle() as CbrBridge);
    const key = nextKey();
    const onAbort = () => bridge.cancel(key);
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
    try {
      return await bridge.stream(
        { method: req.method, path: req.path, body: req.body, key },
        () => undefined,
        onChunk,
      );
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  },
};

/** 当前宿主的传输实现：桌面桥 > 开发态 HTTP > 显式失败。 */
export function resolveTransport(): Transport {
  if (bridgeHandle()) return bridgeTransport;
  if (import.meta.env.DEV) return httpTransport;
  return unavailableTransport;
}
