/**
 * 桌面端业务桥协议（harness-redesign §4 / D12）。
 *
 * **业务数据流不经过 Main**：Renderer 与 utilityProcess 之间用一条 `MessagePort`
 * 直连，Main 只负责把两个端口分别交给两端、守护 utilityProcess 生命周期，
 * 以及代理 `safeStorage` 密钥访问（该能力只在 Main 进程可用）。
 *
 * 该模块被 main / utility / preload 三处共同打包，因此只依赖结构化克隆安全的
 * 纯数据，不引入任何进程内对象。
 */

import type { SecretStore } from '@cbr-maw/core';

/** Main 通过 `webContents.mainFrame.send` 把业务端口交给渲染层的通道名。 */
export const BRIDGE_PORT_CHANNEL = 'cbr:bridge:port';

/**
 * Renderer 主动请求业务端口的通道。
 *
 * 每次握手 Main 都新建一条 `MessageChannelMain`：渲染层 reload、utilityProcess
 * 崩溃重启后都重新走一遍，绝不重复 transfer 同一个端口。
 */
export const BRIDGE_REQUEST_CHANNEL = 'cbr:bridge:request';

/** Main 向渲染层广播业务中心状态（启动中 / 重启中）。 */
export const BRIDGE_STATUS_CHANNEL = 'cbr:bridge:status';

export type BridgeStatus = 'restarting';

export interface BridgeFile {
  name: string;
  type: string;
  dataBase64: string;
}

/**
 * 请求体。`form` 用于文件上传：渲染层把 `File` 序列化成 base64，
 * utilityProcess 侧再还原成 Node 的 `FormData`。
 */
export type BridgeBody =
  | { kind: 'none' }
  | { kind: 'text'; value: string }
  | { kind: 'form'; fields: Array<{ name: string; value: string }>; file?: BridgeFile };

export interface BridgeRequest {
  kind: 'req';
  id: number;
  method: string;
  path: string;
  body: BridgeBody;
}

export interface BridgeCancel {
  id: number;
  kind: 'cancel';
}

export type BridgeReply =
  | { id: number; kind: 'response'; status: number; text: string }
  | { id: number; kind: 'chunk'; text: string }
  | { id: number; kind: 'end'; status: number }
  | { id: number; kind: 'error'; message: string };

export type BridgeMessage = BridgeRequest | BridgeCancel | BridgeReply;

/**
 * Node 侧端口结构：`MessagePortMain`（Main 进程）与 utilityProcess 里收到的
 * worker 风格 `MessagePort` 收发接口一致，统一按 `on('message')` 处理。
 */
export interface NodePortLike {
  postMessage(message: unknown, transfer?: unknown[]): void;
  on(event: 'message', listener: (...args: unknown[]) => void): void;
  off(event: 'message', listener: (...args: unknown[]) => void): void;
  start(): void;
  close(): void;
}

/** 渲染层收到的原生 DOM `MessagePort`。 */
export interface DomPortLike {
  postMessage(message: unknown, transfer?: unknown[]): void;
  onmessage: ((event: { data: unknown }) => void) | null;
  start?(): void;
  close(): void;
}

/** 最小端口抽象：兼容 `MessagePortMain`、worker `MessagePort` 与 DOM `MessagePort`。 */
export interface BridgePort {
  postMessage(message: unknown): void;
  onMessage(handler: (data: unknown) => void): () => void;
  close(): void;
}

export function fromNodePort(port: NodePortLike): BridgePort {
  // `MessagePortMain` 的监听器收到 `MessageEvent`（带 `data`/`ports`），
  // 而 utilityProcess 里的 worker 风格 `MessagePort` 直接收到消息本身，
  // 这里统一归一化成「消息数据」。
  const handler = (...args: unknown[]) => {
    const first = args[0];
    const data =
      first !== null && typeof first === 'object' && 'data' in first && 'ports' in first
        ? (first as { data: unknown }).data
        : first;
    onData(data);
  };
  let onData: (data: unknown) => void = () => undefined;
  port.start();
  return {
    postMessage: (message) => port.postMessage(message),
    onMessage: (cb) => {
      onData = cb;
      port.on('message', handler);
      return () => {
        port.off('message', handler);
      };
    },
    close: () => port.close(),
  };
}

export function fromDomPort(port: DomPortLike): BridgePort {
  port.start?.();
  return {
    postMessage: (message) => port.postMessage(message),
    onMessage: (cb) => {
      const handler = (event: { data: unknown }) => cb(event.data);
      port.onmessage = handler;
      return () => {
        port.onmessage = null;
      };
    },
    close: () => port.close(),
  };
}

export interface BridgeResponse {
  status: number;
  text: string;
}

export interface BridgeRequestInput {
  method: string;
  path: string;
  /**
   * 渲染层可直接传 `FormData` / 字符串；preload 会序列化成 `BridgeBody`。
   * utilityProcess 侧只认 `BridgeBody`。
   */
  body?: BridgeBody | FormData | string;
  /**
   * 调用方持有的取消令牌。`contextBridge` 不传递 `AbortSignal`，
   * 因此由调用方生成令牌并在中止时调用 `cancel(key)`。
   */
  key?: string;
}

export interface BridgeClientInput {
  method: string;
  path: string;
  body?: BridgeBody;
  key?: string;
}

export interface BridgeClient {
  send(input: BridgeClientInput, onCancel: (cancel: () => void) => void): Promise<BridgeResponse>;
  /** 流式请求：逐块回调原始文本，结束返回 HTTP 状态码。 */
  stream(
    input: BridgeClientInput,
    onCancel: (cancel: () => void) => void,
    onChunk: (text: string) => void,
  ): Promise<number>;
  /** 按令牌取消尚未结束的请求。 */
  cancel(key: string): void;
  close(): void;
}

/** 渲染层/utility 侧共用的请求客户端。 */
export function createBridgeClient(port: BridgePort): BridgeClient {
  let seq = 0;
  const pending = new Map<
    number,
    {
      resolve: (r: BridgeResponse) => void;
      reject: (e: Error) => void;
      onChunk?: (text: string) => void;
      cancel?: () => void;
      /** 非流式响应也走 chunk 分块，这里按序累积成完整正文。 */
      text: string;
    }
  >();
  const keys = new Map<string, number>();

  const off = port.onMessage((data) => {
    const msg = data as BridgeReply | null;
    if (!msg || typeof msg.id !== 'number') return;
    const entry = pending.get(msg.id);
    if (!entry) return;

    if (msg.kind === 'chunk') {
      entry.text += msg.text;
      entry.onChunk?.(msg.text);
      return;
    }
    pending.delete(msg.id);
    if (msg.kind === 'error') {
      entry.reject(new Error(msg.message));
      return;
    }
    if (msg.kind === 'end') {
      entry.resolve({ status: msg.status, text: entry.text });
      return;
    }
    entry.resolve({ status: msg.status, text: msg.text });
  });

  const send = (message: BridgeMessage) => port.postMessage(message);

  const register = (
    input: BridgeClientInput,
    entry: {
      resolve: (r: BridgeResponse) => void;
      reject: (e: Error) => void;
      onChunk?: (text: string) => void;
      cancel?: () => void;
    },
    onCancel: (cancel: () => void) => void,
  ): void => {
    const id = ++seq;
    const cancel = () => {
      if (!pending.delete(id)) return;
      if (input.key) keys.delete(input.key);
      send({ id, kind: 'cancel' });
      entry.reject(new Error('请求已取消'));
    };
    entry.cancel = cancel;
    if (input.key) keys.set(input.key, id);
    pending.set(id, { ...entry, text: '' });
    onCancel(cancel);
    send({ id, kind: 'req', method: input.method, path: input.path, body: input.body ?? { kind: 'none' } });
  };

  const client: BridgeClient = {
    send(input, onCancel) {
      return new Promise<BridgeResponse>((resolve, reject) => {
        register(input, { resolve, reject }, onCancel);
      });
    },
    stream(input, onCancel, onChunk) {
      return new Promise<number>((resolve, reject) => {
        register(
          input,
          {
            resolve: (r: BridgeResponse) => resolve(r.status),
            reject,
            onChunk,
          },
          onCancel,
        );
      });
    },
    cancel(key) {
      const id = keys.get(key);
      if (id === undefined) return;
      pending.get(id)?.cancel?.();
    },
    close() {
      off();
      for (const entry of pending.values()) entry.reject(new Error('业务桥已断开'));
      pending.clear();
      keys.clear();
      port.close();
    },
  };
  return client;
}

export interface BridgeDispatchResult {
  status: number;
  /** 非流式响应正文。 */
  text?: string;
  /** 流式响应：逐块下发（SSE 等）。 */
  stream?: AsyncIterable<string>;
}

export type BridgeDispatch = (req: BridgeRequest, signal: AbortSignal) => Promise<BridgeDispatchResult>;

export interface BridgeServer {
  close(): void;
}

export interface BridgeServerOptions {
  /**
   * 单条 `chunk` 消息的最大字符数。非流式响应也统一分块下发，
   * 避免一次结构化克隆超大 JSON 造成渲染层长任务或内存尖峰；
   * 超出上限时按此值切分，而不是退化成单条巨型消息。
   */
  maxChunk?: number;
}

const DEFAULT_MAX_CHUNK = 64 * 1024;

/** 把一段文本切成不超过 `maxChunk` 的块，保证 `end` 之前一定先发完正文。 */
function splitChunk(text: string, maxChunk: number): string[] {
  if (text.length <= maxChunk) return [text];
  const chunks: string[] = [];
  for (let i = 0; i < text.length; i += maxChunk) chunks.push(text.slice(i, i + maxChunk));
  return chunks;
}

/** utilityProcess 侧的业务服务端：把端口上的请求分发到 Hono app。 */
export function createBridgeServer(
  port: BridgePort,
  dispatch: BridgeDispatch,
  options: BridgeServerOptions = {},
): BridgeServer {
  const maxChunk = Math.max(1, options.maxChunk ?? DEFAULT_MAX_CHUNK);
  const controllers = new Map<number, AbortController>();
  const pending = new Set<number>();

  const off = port.onMessage((data) => {
    const msg = data as BridgeRequest | BridgeCancel | null;
    if (!msg || typeof msg.id !== 'number') return;

    if (msg.kind === 'cancel') {
      const controller = controllers.get(msg.id);
      if (controller) controller.abort();
      return;
    }

    const controller = new AbortController();
    controllers.set(msg.id, controller);
    pending.add(msg.id);
    void (async () => {
      try {
        const result = await dispatch(msg, controller.signal);
        if (result.stream) {
          for await (const chunk of result.stream) {
            if (controller.signal.aborted) break;
            for (const part of splitChunk(chunk, maxChunk)) {
              port.postMessage({ id: msg.id, kind: 'chunk', text: part } as BridgeReply);
            }
          }
          port.postMessage({ id: msg.id, kind: 'end', status: result.status } as BridgeReply);
        } else {
          for (const part of splitChunk(result.text ?? '', maxChunk)) {
            port.postMessage({ id: msg.id, kind: 'chunk', text: part } as BridgeReply);
          }
          port.postMessage({ id: msg.id, kind: 'end', status: result.status } as BridgeReply);
        }
      } catch (err) {
        port.postMessage({
          id: msg.id,
          kind: 'error',
          message: err instanceof Error ? err.message : String(err),
        } as BridgeReply);
      } finally {
        controllers.delete(msg.id);
        pending.delete(msg.id);
      }
    })();
  });

  return {
    close() {
      off();
      for (const id of pending) controllers.get(id)?.abort();
      port.close();
    },
  };
}

// ---------------------------------------------------------------------------
// 密钥代理（safeStorage 只在 Main 进程可用）
// ---------------------------------------------------------------------------

export interface SecretRequest {
  id: number;
  op: 'get' | 'set' | 'delete';
  key: string;
  value?: string;
}

export interface SecretReply {
  id: number;
  value?: string;
  error?: string;
}

export type SecretMessage = SecretRequest | SecretReply;

/**
 * utilityProcess 侧的 `SecretStore`：把读写请求经密钥通道代理给 Main，
 * 由 Main 用 `safeStorage` 完成真正的加解密。
 */
export function createSecretProxyStore(port: BridgePort): SecretStore {
  let seq = 0;
  const pending = new Map<number, { resolve: (v: string | null) => void; reject: (e: Error) => void }>();
  /**
   * 内存缓存：密钥读取在本进程内是高频调用（每次模型请求都要取一次）。
   * 写穿透——`set` / `delete` 只有在 Main 侧成功后才会更新缓存，
   * 失败时清空对应键，避免把旧值或错误信息当成密钥继续使用。
   */
  const cache = new Map<string, string | null>();

  const off = port.onMessage((data) => {
    const msg = data as SecretReply | null;
    if (!msg || typeof msg.id !== 'number') return;
    const entry = pending.get(msg.id);
    if (!entry) return;
    pending.delete(msg.id);
    if (msg.error) {
      entry.reject(new Error(msg.error));
      return;
    }
    entry.resolve(msg.value ?? null);
  });

  const call = (op: SecretRequest['op'], key: string, value?: string): Promise<string | null> =>
    new Promise<string | null>((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      const req: SecretRequest = { id, op, key };
      if (value !== undefined) req.value = value;
      port.postMessage(req);
    });

  return {
    async get(key) {
      if (cache.has(key)) return cache.get(key) ?? null;
      const value = await call('get', key);
      cache.set(key, value);
      return value;
    },
    async set(key, value) {
      try {
        await call('set', key, value);
        cache.set(key, value);
      } catch (err) {
        cache.delete(key);
        throw err;
      }
    },
    async delete(key) {
      try {
        await call('delete', key);
        cache.set(key, null);
      } catch (err) {
        cache.delete(key);
        throw err;
      }
    },
    close: () => {
      off();
      cache.clear();
      port.close();
    },
  } as SecretStore & { close(): void };
}

export interface SecretServer {
  close(): void;
}

/** Main 侧的密钥服务端：处理 utilityProcess 的密钥读写请求。 */
export function createSecretServer(port: BridgePort, store: SecretStore): SecretServer {
  const off = port.onMessage((data) => {
    const msg = data as SecretRequest | null;
    if (!msg || typeof msg.id !== 'number') return;
    void (async () => {
      try {
        if (msg.op === 'get') {
          port.postMessage({ id: msg.id, value: await store.get(msg.key) });
        } else if (msg.op === 'set') {
          await store.set(msg.key, msg.value ?? '');
          port.postMessage({ id: msg.id, value: null });
        } else {
          await store.delete(msg.key);
          port.postMessage({ id: msg.id, value: null });
        }
      } catch (err) {
        port.postMessage({
          id: msg.id,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    })();
  });

  return {
    close() {
      off();
      port.close();
    },
  };
}
