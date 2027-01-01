import { uint8ArrayRpcSerializer } from '@cbr-maw/contracts';
import {
  createCoreRuntime,
  createInMemoryUiBridge,
  getCbrEnv,
  resolveIpcSocketPath,
  type SecretStore,
} from '@cbr-maw/core';
import { createORPCClient } from '@orpc/client';
import { RPCLink } from '@orpc/client/message-port';
import type { RouterClient } from '@orpc/server';
import { RPCHandler } from '@orpc/server/message-port';
import type { MainHostRouter } from '../main/host-router.js';
import { startUdsRpcServer, type UdsRpcServerHandle } from './ipc-server.js';
import { appRouter } from './router.js';

const env = getCbrEnv();
const repoRoot = env.CBR_REPO_ROOT ?? '';
const dataHome = env.CBR_DATA_HOME ?? '';

if (!repoRoot || !dataHome) {
  console.error('[utility] 缺少 CBR_REPO_ROOT / CBR_DATA_HOME 环境变量');
  process.exit(1);
}
if (!process.parentPort) {
  console.error('[utility] 未在 utilityProcess 中运行（缺少 process.parentPort）');
  process.exit(1);
}

type NodePortLike = Parameters<RPCHandler<never>['upgrade']>[0];

const hostPort = await new Promise<NodePortLike>((resolve, reject) => {
  const onHello = (event: { data: unknown; ports?: unknown[] }) => {
    const msg = event.data as { kind?: string } | null;
    if (msg?.kind !== 'hello') return;
    const ports = (event.ports ?? []) as NodePortLike[];
    if (ports.length < 1) {
      reject(new Error('hello 未携带 hostPort'));
      return;
    }
    resolve(ports[0]);
  };
  process.parentPort?.on('message', onHello);
});

(hostPort as unknown as { start?: () => void }).start?.();
const mainClient = createORPCClient<RouterClient<MainHostRouter>>(new RPCLink({ port: hostPort }));

const secretCache = new Map<string, string | null>();
const secretStore: SecretStore = {
  async get(key) {
    if (secretCache.has(key)) return secretCache.get(key) ?? null;
    const val = await mainClient.secrets.get({ key });
    secretCache.set(key, val);
    return val;
  },
  async set(key, value) {
    await mainClient.secrets.set({ key, value });
    secretCache.set(key, value);
  },
  async delete(key) {
    await mainClient.secrets.delete({ key });
    secretCache.set(key, null);
  },
};

const runtime = createCoreRuntime({
  repoRoot,
  dataHome,
  secretStore,
  osint: {
    capturePage: (url, opts) => mainClient.osint.capturePage({ url, ...opts }),
    captureXhr: (url, opts) => mainClient.osint.captureXhr({ url, ...opts }),
    sessionFetch: (input) => mainClient.osint.sessionFetch(input),
    renderBundle: (input) => mainClient.osint.renderBundle(input),
    openLogin: async (url, timeoutMs) => {
      await mainClient.osint.openLogin({ url, timeoutMs });
    },
  },
  desktopNotifier: (msg) => {
    void mainClient.notify.show(msg).catch(() => undefined);
  },
  resolveProxy: async (url) => {
    try {
      const { proxy } = await mainClient.network.resolveProxy({ url });
      return proxy;
    } catch {
      return null;
    }
  },
});

const uiBridge = createInMemoryUiBridge((cmd) => mainClient.ui.dispatch(cmd));
const rpcHandler = new RPCHandler(appRouter, {
  customJsonSerializers: [uint8ArrayRpcSerializer],
});

let udsServer: UdsRpcServerHandle | null = null;
if (env.CBR_IPC_SOCKET !== '0') {
  udsServer = startUdsRpcServer({
    sockPath: resolveIpcSocketPath(dataHome, env),
    runtime,
    uiBridge,
  });
}

runtime.monitor.start();
runtime.steward.start();

let shuttingDown = false;
process.parentPort.on('message', (event) => {
  const msg = event.data as { kind?: string } | null;
  if (msg?.kind === 'shutdown') {
    void shutdown();
    return;
  }
  if (msg?.kind === 'renderer-port') {
    const ports = (event.ports ?? []) as NodePortLike[];
    if (ports[0]) {
      rpcHandler.upgrade(ports[0], { context: { runtime, uiBridge } });
      (ports[0] as unknown as { start?: () => void }).start?.();
    }
  }
});

process.parentPort.postMessage({ kind: 'ready' });

async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  try {
    if (udsServer) {
      await udsServer.close();
      udsServer = null;
    }
    await runtime.shutdown();
    process.exit(0);
  } catch (error) {
    console.error('[utility] 关闭后台服务失败：', error);
    process.exit(1);
  }
}

process.on('uncaughtException', (err) => {
  console.error('[utility] 未捕获异常：', err);
});
process.on('unhandledRejection', (reason) => {
  console.error('[utility] 未处理的 Promise 拒绝：', reason);
});
