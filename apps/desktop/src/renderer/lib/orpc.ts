import { uint8ArrayRpcSerializer } from '@cbr-maw/contracts';
import { createORPCClient } from '@orpc/client';
import { RPCLink } from '@orpc/client/message-port';
import type { RouterClient } from '@orpc/server';
import type { AppRouter } from '../../utility/router.js';

/**
 * RPC 客户端超时保护：MessagePort 桥失效（utilityProcess 崩溃未恢复等）时，
 * 调用会永远挂起，界面只能无限转圈。这里对每次调用加响应上限，
 * 超时统一报「桥接可能已失效，请重启应用」。
 *
 * 长任务白名单（LLM / 全库索引 / 档案激活 / 回测等）放宽到 10 分钟；
 * 其余默认 60 秒——足以识别死桥，又不误伤慢接口。
 */

const RPC_TIMEOUT_MS = 60_000;
const RPC_TIMEOUT_LONG_MS = 600_000;

const LONG_RPC_PATHS: ReadonlySet<string> = new Set([
  'agent.chat',
  'agent.investigate',
  'agent.dream',
  'agent.suggestions',
  'monitor.sweep',
  'monitor.intraday',
  'monitor.stewardRun',
  'knowledge.kbIndex',
  'campaigns.activate',
  'research.backtest',
  'research.experimentsRun',
  'research.validation',
  'research.crisisSeries',
  'collab.brainstormOpen',
  'collab.brainstormPost',
  'collab.brainstormPromote',
  'investigations.brief',
  'investigations.caseFile',
]);

export function rpcDeadlineMs(path: string[]): number {
  return LONG_RPC_PATHS.has(path.join('.')) ? RPC_TIMEOUT_LONG_MS : RPC_TIMEOUT_MS;
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    value instanceof Promise ||
    (typeof value === 'object' && value !== null && typeof (value as { then?: unknown }).then === 'function')
  );
}

/** 对一个「可调用且可继续取属性」的 oRPC 客户端节点加超时守卫。 */
export function guardRpcNode(node: unknown, path: string[] = []): unknown {
  if (typeof node !== 'function') return node;
  return new Proxy(node as (...args: unknown[]) => unknown, {
    get(target, prop, receiver) {
      if (typeof prop === 'symbol') return Reflect.get(target, prop, receiver);
      return guardRpcNode(Reflect.get(target, prop, receiver), [...path, prop]);
    },
    apply(target, thisArg, args) {
      const result = Reflect.apply(target, thisArg, args) as unknown;
      if (!isThenable(result)) return result;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const guard = new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`接口响应超时（${path.join('.')}），桥接可能已失效，请重启应用后重试`)),
          rpcDeadlineMs(path),
        );
      });
      return Promise.race([result, guard]).finally(() => {
        if (timer) clearTimeout(timer);
      });
    },
  });
}

let currentPort: MessagePort | null = null;
let currentClient: RouterClient<AppRouter> | null = null;

function connectPort(): RouterClient<AppRouter> {
  currentPort?.close();
  const { port1, port2 } = new MessageChannel();
  currentPort = port1;
  port1.start();
  window.postMessage({ type: 'cbr:orpc:connect' }, '*', [port2]);
  const link = new RPCLink({ port: port1, customJsonSerializers: [uint8ArrayRpcSerializer] });
  currentClient = guardRpcNode(createORPCClient<RouterClient<AppRouter>>(link)) as RouterClient<AppRouter>;
  return currentClient;
}

if (typeof window !== 'undefined') {
  connectPort();
  window.addEventListener('cbr:bridge:status', (event) => {
    const status = (event as CustomEvent<string>).detail;
    if (status === 'restarting') {
      connectPort();
    }
  });
}

export function getOrpcClient(): RouterClient<AppRouter> {
  if (!currentClient) {
    return connectPort();
  }
  return currentClient;
}

export const orpcClient = new Proxy({} as RouterClient<AppRouter>, {
  get(_target, prop, receiver) {
    return Reflect.get(getOrpcClient(), prop, receiver);
  },
});

if (typeof window !== 'undefined') {
  (window as unknown as { __cbrOrpc?: RouterClient<AppRouter> }).__cbrOrpc = orpcClient;
}
