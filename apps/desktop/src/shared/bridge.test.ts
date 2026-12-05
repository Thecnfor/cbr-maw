import { MessageChannel } from 'node:worker_threads';
import { describe, expect, it } from 'vitest';
import {
  createBridgeClient,
  createBridgeServer,
  createSecretProxyStore,
  createSecretServer,
  fromNodePort,
  type BridgePort,
} from './bridge.js';

/** 用 worker 的 MessageChannel 模拟 Renderer ↔ utilityProcess 的端口对。 */
function pair(): { client: BridgePort; server: BridgePort } {
  const { port1, port2 } = new MessageChannel();
  return { client: fromNodePort(port1), server: fromNodePort(port2) };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('desktop bridge protocol', () => {
  it('round-trips a non-streaming request with status and body', async () => {
    const { client, server } = pair();
    const seen: Array<{ method: string; path: string }> = [];
    const srv = createBridgeServer(server, async (req) => {
      seen.push({ method: req.method, path: req.path });
      return { status: 200, text: '{"ok":true}' };
    });
    const bridge = createBridgeClient(client);

    const res = await bridge.send({ method: 'GET', path: '/api/x' }, () => undefined);

    expect(res).toEqual({ status: 200, text: '{"ok":true}' });
    expect(seen).toEqual([{ method: 'GET', path: '/api/x' }]);
    srv.close();
  });

  it('streams chunks and resolves with the final status', async () => {
    const { client, server } = pair();
    const srv = createBridgeServer(server, async () => ({
      status: 200,
      stream: (async function* () {
        yield 'event: a\ndata: 1\n\n';
        yield 'event: b\ndata: 2\n\n';
      })(),
    }));
    const bridge = createBridgeClient(client);

    const chunks: string[] = [];
    const status = await bridge.stream(
      { method: 'POST', path: '/api/y' },
      () => undefined,
      (text) => chunks.push(text),
    );

    expect(status).toBe(200);
    expect(chunks.join('')).toContain('event: a');
    expect(chunks.join('')).toContain('event: b');
    srv.close();
  });

  it('cancels an in-flight request and aborts the server-side dispatch', async () => {
    const { client, server } = pair();
    let aborted = false;
    const srv = createBridgeServer(server, async (_req, signal) => {
      await new Promise<void>((resolve) => {
        signal.addEventListener('abort', () => resolve(), { once: true });
      });
      aborted = true;
      return { status: 200, text: 'late' };
    });
    const bridge = createBridgeClient(client);

    let cancel: (() => void) | undefined;
    const promise = bridge.send({ method: 'GET', path: '/api/z', key: 'k1' }, (c) => {
      cancel = c;
    });
    await sleep(20);
    cancel?.();

    await expect(promise).rejects.toThrow('请求已取消');
    await sleep(20);
    expect(aborted).toBe(true);
    srv.close();
  });

  it('chunks large non-streaming responses and reassembles them client-side', async () => {
    const { client, server } = pair();
    const chunkSizes: number[] = [];
    // 包一层服务端端口，记录每条 chunk 消息的长度，验证确实分块而不是单条巨型消息。
    const tap: BridgePort = {
      postMessage(message) {
        const msg = message as { kind?: string; text?: string };
        if (msg.kind === 'chunk') chunkSizes.push(msg.text?.length ?? 0);
        server.postMessage(message);
      },
      onMessage: (handler) => server.onMessage(handler),
      close: () => server.close(),
    };
    const srv = createBridgeServer(
      tap,
      async () => ({ status: 200, text: 'x'.repeat(30) }),
      { maxChunk: 8 },
    );
    const bridge = createBridgeClient(client);

    const res = await bridge.send({ method: 'GET', path: '/api/large' }, () => undefined);

    expect(res).toEqual({ status: 200, text: 'x'.repeat(30) });
    expect(chunkSizes.length).toBeGreaterThan(1);
    expect(Math.max(...chunkSizes)).toBeLessThanOrEqual(8);
    srv.close();
  });

  it('proxies secret reads and writes to the main-side store', async () => {
    const { client, server } = pair();
    const store = new Map<string, string>();
    const srv = createSecretServer(server, {
      async get(key) {
        return store.get(key) ?? null;
      },
      async set(key, value) {
        store.set(key, value);
      },
      async delete(key) {
        store.delete(key);
      },
    });
    const proxy = createSecretProxyStore(client);

    await expect(proxy.get('DEEPSEEK_API_KEY')).resolves.toBeNull();
    await proxy.set('DEEPSEEK_API_KEY', 'sk-test');
    await expect(proxy.get('DEEPSEEK_API_KEY')).resolves.toBe('sk-test');

    // 写穿透缓存：Main 侧被外部改写后，进程内读取仍命中缓存，直到下一次 set/delete。
    store.set('DEEPSEEK_API_KEY', 'sk-rotated');
    await expect(proxy.get('DEEPSEEK_API_KEY')).resolves.toBe('sk-test');

    await proxy.set('DEEPSEEK_API_KEY', 'sk-next');
    await expect(proxy.get('DEEPSEEK_API_KEY')).resolves.toBe('sk-next');
    expect(store.get('DEEPSEEK_API_KEY')).toBe('sk-next');

    await proxy.delete('DEEPSEEK_API_KEY');
    await expect(proxy.get('DEEPSEEK_API_KEY')).resolves.toBeNull();
    expect(store.has('DEEPSEEK_API_KEY')).toBe(false);
    srv.close();
  });
});
