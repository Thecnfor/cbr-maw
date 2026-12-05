import { createCbrApp } from '@cbr-maw/server';
import {
  type BridgePort,
  type BridgeRequest,
  type BridgeServer,
  createBridgeServer,
  createSecretProxyStore,
  fromNodePort,
  type NodePortLike,
} from '../shared/bridge.js';

/**
 * utilityProcess 入口：**唯一业务与编排中心**（harness-redesign §4 / D12）。
 *
 * Main 通过 `utilityProcess.postMessage` 送来两条端口：
 * - `ports[0]`：密钥通道，代理 Main 的 `safeStorage`（该能力只在 Main 可用）；
 * - `ports[1]`：业务通道，与 Renderer 的 `MessagePort` 直连。
 *
 * 业务数据流不经过 Main：所有 `/api` 请求都在本进程内由 Hono app 处理，
 * Main 只保留窗口、菜单、`safeStorage`、utilityProcess 守护与安全域 B 生命周期。
 */

const repoRoot = process.env.CBR_REPO_ROOT ?? '';
const dataHome = process.env.CBR_DATA_HOME ?? '';

if (!repoRoot || !dataHome) {
  console.error('[utility] 缺少 CBR_REPO_ROOT / CBR_DATA_HOME 环境变量');
  process.exit(1);
}
if (!process.parentPort) {
  console.error('[utility] 未在 utilityProcess 中运行（缺少 process.parentPort）');
  process.exit(1);
}

const secretPort = await new Promise<BridgePort>((resolve, reject) => {
  const onHello = (event: { data: unknown; ports?: unknown[] }) => {
    const msg = event.data as { kind?: string } | null;
    if (msg?.kind !== 'hello') return;
    const ports = (event.ports ?? []) as Array<NodePortLike>;
    if (ports.length < 1) {
      reject(new Error('hello 未携带密钥端口'));
      return;
    }
    resolve(fromNodePort(ports[0]));
  };
  process.parentPort?.on('message', onHello);
});

const secretStore = createSecretProxyStore(secretPort);

const app = createCbrApp({
  repoRoot,
  dataHome,
  secretStore,
  // 系统通知只能由 Main 弹出：转发给 Main，由其用 Notification 呈现。
  desktopNotifier: (msg) => {
    process.parentPort?.postMessage({ kind: 'notify', ...msg });
  },
});

/**
 * 业务端口按每次渲染层握手动态替换：Main 新建一条 `MessageChannelMain` 后
 * 经控制通道把 utility 侧端口送过来，这里先关闭旧 server，再在新端口上重建。
 * 这样 reload / utilityProcess 重启都不会复用已失效的 MessagePort。
 */
let server: BridgeServer | null = null;

function bindBusinessPort(port: NodePortLike): void {
  server?.close();
  server = createBridgeServer(fromNodePort(port), (req, signal) => dispatch(app, req, signal), {
    // 非流式响应也分块下发；64 KiB 上限避免单条结构化克隆消息过大。
    maxChunk: 64 * 1024,
  });
}

/** 把桥协议请求翻译成 Hono `app.fetch`，并把 SSE 响应拆成可逐块下发的流。 */
async function dispatch(
  cbrApp: ReturnType<typeof createCbrApp>,
  req: BridgeRequest,
  signal: AbortSignal,
): Promise<{ status: number; text?: string; stream?: AsyncIterable<string> }> {
  const url = new URL(req.path, 'http://utility.local');
  const headers: Record<string, string> = {};
  let body: string | FormData | undefined;

  if (req.body.kind === 'text') {
    body = req.body.value;
    headers['Content-Type'] = 'application/json';
  } else if (req.body.kind === 'form') {
    const form = new FormData();
    for (const field of req.body.fields) form.append(field.name, field.value);
    if (req.body.file) {
      const buf = Buffer.from(req.body.file.dataBase64, 'base64');
      form.append(
        'file',
        new Blob([buf], { type: req.body.file.type || 'application/octet-stream' }),
        req.body.file.name,
      );
    }
    body = form;
  }

  const res = await cbrApp.app.fetch(new Request(url, { method: req.method, headers, body, signal }));
  const status = res.status;
  const contentType = res.headers.get('content-type') ?? '';
  if (contentType.includes('text/event-stream') && res.body) {
    return { status, stream: readText(res.body) };
  }
  return { status, text: await res.text() };
}

async function* readText(body: ReadableStream<Uint8Array>): AsyncIterable<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      yield decoder.decode(value, { stream: true });
    }
    yield decoder.decode();
  } finally {
    reader.releaseLock();
  }
}

let shuttingDown = false;
process.parentPort.on('message', (event) => {
  const msg = event.data as { kind?: string } | null;
  if (msg?.kind === 'shutdown') {
    void shutdown();
    return;
  }
  if (msg?.kind === 'renderer-port') {
    const ports = (event.ports ?? []) as Array<NodePortLike>;
    if (ports[0]) bindBusinessPort(ports[0]);
  }
});

// 控制监听已就绪，通知 Main 可以开始（或重新）握手。
process.parentPort.postMessage({ kind: 'ready' });

async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  server?.close();
  server = null;
  await app.shutdown();
  process.exit(0);
}

process.on('uncaughtException', (err) => {
  console.error('[utility] 未捕获异常：', err);
});
process.on('unhandledRejection', (reason) => {
  console.error('[utility] 未处理的 Promise 拒绝：', reason);
});
