import { contextBridge, ipcRenderer } from 'electron';
import {
  BRIDGE_PORT_CHANNEL,
  BRIDGE_REQUEST_CHANNEL,
  BRIDGE_STATUS_CHANNEL,
  type BridgeBody,
  type BridgeClient,
  type BridgeRequestInput,
  createBridgeClient,
  type DomPortLike,
  fromDomPort,
} from '../shared/bridge.js';

contextBridge.exposeInMainWorld('cbrDesktop', {
  platform: process.platform,
  minimize: () => ipcRenderer.invoke('cbr:window:minimize'),
  maximize: () => ipcRenderer.invoke('cbr:window:maximize'),
  close: () => ipcRenderer.invoke('cbr:window:close'),
  hasKey: () => ipcRenderer.invoke('cbr:secrets:hasKey'),
  // OSINT 抓取执行（安全域 B，只能由 Main 创建 BrowserWindow）。
  captureOsint: (url: string) => ipcRenderer.invoke('cbr:osint:capture', url),
  captureOsintXhr: (url: string) => ipcRenderer.invoke('cbr:osint:xhr', url),
  loginOsint: (url: string) => ipcRenderer.invoke('cbr:osint:login', url),
});

// 原生菜单动作转成普通 DOM 事件，渲染层用 addEventListener 订阅即可。
ipcRenderer.on('cbr:menu', (_event, action: string) => {
  window.dispatchEvent(new CustomEvent('cbr:menu', { detail: action }));
});

/**
 * 业务桥（harness-redesign §4 / D12）。
 *
 * 显式握手：preload 加载后主动发送 `cbr:bridge:request`，Main 每次新建一条
 * `MessageChannelMain` 并把渲染层端口 `send` 过来。reload、utilityProcess
 * 崩溃重启后都会重新握手，因此这里收到新端口时先关闭旧客户端再重建。
 * 渲染层所有 `/api` 请求都走这条 MessagePort 直连，**不经过 Main**。
 */
let client: BridgeClient | null = null;
let resolveReady: (() => void) | null = null;
let rejectReady: ((err: Error) => void) | null = null;

function newReadyPromise(): Promise<void> {
  const promise = new Promise<void>((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });
  // 没有任何等待者时，reset 的拒绝不应升级成 unhandledRejection。
  promise.catch(() => undefined);
  return promise;
}

let readyPromise = newReadyPromise();

function markReady(): void {
  const resolve = resolveReady;
  resolveReady = null;
  rejectReady = null;
  resolve?.();
}

/**
 * 断开旧客户端并回到「等待握手」状态。
 * 已挂起的 `whenReady()` 等待者会收到显式拒绝，让调用方在同一请求内
 * 重新等待下一次握手（而不是静默挂起到超时）。
 */
function resetClient(): void {
  client?.close();
  client = null;
  const reject = rejectReady;
  resolveReady = null;
  rejectReady = null;
  reject?.(new Error('业务中心重启中'));
  readyPromise = newReadyPromise();
}

ipcRenderer.on(BRIDGE_PORT_CHANNEL, (event) => {
  // 结构化克隆后，端口在渲染层是原生 DOM `MessagePort`。
  const port = (event.ports ?? [])[0] as DomPortLike | undefined;
  if (!port) return;
  // 首轮握手没有旧客户端可关闭，直接建新客户端并唤醒等待者。
  if (client) resetClient();
  client = createBridgeClient(fromDomPort(port));
  markReady();
  window.dispatchEvent(new CustomEvent('cbr:bridge:status', { detail: 'ready' }));
});

ipcRenderer.on(BRIDGE_STATUS_CHANNEL, (_event, payload: { status?: string } | null) => {
  const status = payload?.status ?? 'unknown';
  if (status === 'restarting') resetClient();
  window.dispatchEvent(new CustomEvent('cbr:bridge:status', { detail: status }));
});

// 主动请求业务端口；Main 可能还没拉起 utilityProcess，就绪后会补发握手。
ipcRenderer.send(BRIDGE_REQUEST_CHANNEL);

/** 把 `FormData` / 字符串请求体序列化成桥协议可传输的结构；已编码的直接透传。 */
async function toBridgeBody(body: BridgeBody | FormData | string | undefined): Promise<BridgeBody> {
  if (body === undefined) return { kind: 'none' };
  if (typeof body === 'string') return { kind: 'text', value: body };
  if (typeof body === 'object' && 'kind' in body && typeof (body as BridgeBody).kind === 'string') {
    return body as BridgeBody;
  }

  const fields: Array<{ name: string; value: string }> = [];
  let file: { name: string; type: string; dataBase64: string } | undefined;
  for (const [name, value] of (body as FormData).entries()) {
    if (typeof value === 'string') {
      fields.push({ name, value });
      continue;
    }
    if (value instanceof File) {
      const buf = await value.arrayBuffer();
      file = { name: value.name, type: value.type, dataBase64: toBase64(buf) };
    }
  }
  return { kind: 'form', fields, file };
}

function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  // 分块转换，避免大文件一次性展开撑爆调用栈。
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

contextBridge.exposeInMainWorld('cbrBridge', {
  ready: () => client !== null,
  /** 首屏请求应等待握手完成，而不是先走 HTTP 兜底。 */
  whenReady: () => (client !== null ? Promise.resolve() : readyPromise),
  send: async (
    input: BridgeRequestInput,
    onCancel: (cancel: () => void) => void,
  ): Promise<{ status: number; text: string }> => {
    if (!client) throw new Error('业务桥尚未就绪');
    return client.send(
      { method: input.method, path: input.path, body: await toBridgeBody(input.body), key: input.key },
      onCancel,
    );
  },
  stream: async (
    input: BridgeRequestInput,
    onCancel: (cancel: () => void) => void,
    onChunk: (text: string) => void,
  ): Promise<number> => {
    if (!client) throw new Error('业务桥尚未就绪');
    return client.stream(
      { method: input.method, path: input.path, body: await toBridgeBody(input.body), key: input.key },
      onCancel,
      onChunk,
    );
  },
  cancel: (key: string) => {
    client?.cancel(key);
  },
});
