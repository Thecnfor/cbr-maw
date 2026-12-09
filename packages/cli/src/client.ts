import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { uint8ArrayRpcSerializer } from '@cbr-maw/contracts';
import {
  createCoreRuntime,
  createInMemoryUiBridge,
  FileSecretStore,
  getCbrEnv,
  loadDotEnv,
  resolveDataHome,
  resolveIpcSocketPath,
} from '@cbr-maw/core';
import { type AppRouter, appRouter } from '@cbr-maw/core/rpc';
import { createORPCClient } from '@orpc/client';
import { RPCLink } from '@orpc/client/fetch';
import { createRouterClient, type RouterClient } from '@orpc/server';

export interface CbrConnection {
  mode: 'live-desktop' | 'headless';
  dataHome: string;
  repoRoot: string;
  socketPath: string;
  client: RouterClient<AppRouter>;
  close: () => Promise<void>;
}

/** 从当前目录向上查找包含 `configs/roles.json` 的仓库根目录。 */
export function detectRepoRoot(startDir: string = process.cwd()): string {
  const envRoot = getCbrEnv().CBR_REPO_ROOT;
  if (envRoot && fs.existsSync(path.join(envRoot, 'configs', 'roles.json'))) {
    return path.resolve(envRoot);
  }
  let dir = path.resolve(startDir);
  for (let i = 0; i < 8; i += 1) {
    if (fs.existsSync(path.join(dir, 'configs', 'roles.json'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return path.resolve(startDir);
}

async function isSocketAlive(sockPath: string): Promise<boolean> {
  if (process.platform !== 'win32' && !fs.existsSync(sockPath)) {
    return false;
  }
  return await new Promise<boolean>((resolve) => {
    const conn = net.connect(sockPath);
    const timer = setTimeout(() => {
      conn.destroy();
      resolve(false);
    }, 300);
    conn.once('connect', () => {
      clearTimeout(timer);
      conn.end();
      resolve(true);
    });
    conn.once('error', () => {
      clearTimeout(timer);
      resolve(false);
    });
  });
}

function createUdsFetch(sockPath: string): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url =
      typeof input === 'string' ? new URL(input) : input instanceof URL ? input : new URL(input.url);
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
    const headers: Record<string, string> = {};
    const rawHeaders = init?.headers ?? (input instanceof Request ? input.headers : undefined);
    if (rawHeaders) {
      new Headers(rawHeaders).forEach((value, key) => {
        headers[key] = value;
      });
    }
    const bodyBuf =
      init?.body !== undefined && init?.body !== null
        ? Buffer.from(await new Response(init.body).arrayBuffer())
        : input instanceof Request && input.body
          ? Buffer.from(await input.arrayBuffer())
          : null;
    if (bodyBuf && !headers['content-length']) {
      headers['content-length'] = String(bodyBuf.byteLength);
    }

    return await new Promise<Response>((resolve, reject) => {
      const req = http.request(
        {
          socketPath: sockPath,
          path: `${url.pathname}${url.search}`,
          method,
          headers,
        },
        (res) => {
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              res.on('data', (chunk: Buffer) => controller.enqueue(new Uint8Array(chunk)));
              res.on('end', () => controller.close());
              res.on('error', (err) => controller.error(err));
            },
          });
          const resHeaders = new Headers();
          for (const [k, v] of Object.entries(res.headers)) {
            if (Array.isArray(v)) {
              for (const item of v) resHeaders.append(k, item);
            } else if (typeof v === 'string') {
              resHeaders.set(k, v);
            }
          }
          resolve(
            new Response(stream, {
              status: res.statusCode ?? 500,
              statusText: res.statusMessage,
              headers: resHeaders,
            }),
          );
        },
      );
      req.on('error', reject);
      if (init?.signal) {
        if (init.signal.aborted) {
          req.destroy(new Error('Aborted'));
          return;
        }
        init.signal.addEventListener('abort', () => req.destroy(new Error('Aborted')), { once: true });
      }
      if (bodyBuf) req.write(bodyBuf);
      req.end();
    });
  }) as typeof fetch;
}

/**
 * 双模连接 CBR 业务内核：
 * 1. 若桌面端正在运行且 UDS/Named Pipe 可达，直连活着的桌面 `utilityProcess`（零 DuckDB 锁冲突 + 支持实时 UI 联动）；
 * 2. 否则原地拉起无头 `CoreRuntime`（`createRouterClient(appRouter)`），与桌面端共享同一套 oRPC 契约。
 */
export async function connectCbr(
  opts: { dataHome?: string; repoRoot?: string; forceHeadless?: boolean } = {},
): Promise<CbrConnection> {
  const repoRoot = detectRepoRoot(opts.repoRoot);
  loadDotEnv(repoRoot);
  const env = getCbrEnv();
  const dataHome = resolveDataHome(opts.dataHome ?? env.CBR_DATA_HOME);
  const socketPath = resolveIpcSocketPath(dataHome, env);

  if (!opts.forceHeadless && env.CBR_IPC_SOCKET !== '0' && (await isSocketAlive(socketPath))) {
    const link = new RPCLink({
      url: 'http://cbr-local.ipc',
      fetch: createUdsFetch(socketPath),
      customJsonSerializers: [uint8ArrayRpcSerializer],
    });
    const client = createORPCClient<RouterClient<AppRouter>>(link);
    return {
      mode: 'live-desktop',
      dataHome,
      repoRoot,
      socketPath,
      client,
      close: async () => undefined,
    };
  }

  const runtime = createCoreRuntime({
    repoRoot,
    dataHome,
    secretStore: new FileSecretStore(dataHome),
  });
  const client = createRouterClient(appRouter, {
    context: { runtime, uiBridge: createInMemoryUiBridge() },
  });
  return {
    mode: 'headless',
    dataHome,
    repoRoot,
    socketPath,
    client,
    close: async () => {
      await runtime.shutdown();
    },
  };
}
