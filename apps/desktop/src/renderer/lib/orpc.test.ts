import { describe, expect, it, vi } from 'vitest';
import { guardRpcNode, rpcDeadlineMs } from './orpc.js';

describe('rpcDeadlineMs', () => {
  it('长任务白名单使用 10 分钟上限', () => {
    expect(rpcDeadlineMs(['monitor', 'sweep'])).toBe(600_000);
    expect(rpcDeadlineMs(['campaigns', 'activate'])).toBe(600_000);
    expect(rpcDeadlineMs(['research', 'experimentsRun'])).toBe(600_000);
    expect(rpcDeadlineMs(['agent', 'dream'])).toBe(600_000);
  });

  it('其余接口使用 60 秒上限', () => {
    expect(rpcDeadlineMs(['system', 'initStatus'])).toBe(60_000);
    expect(rpcDeadlineMs(['agent', 'sessionsList'])).toBe(60_000);
  });
});

describe('guardRpcNode', () => {
  // oRPC 客户端每一层都是「可调用 + 可继续取属性」的函数节点，夹具保持同构。
  interface FakeClient {
    system: {
      quick: () => Promise<number>;
      hung: () => Promise<never>;
      iterable: () => AsyncIterable<number>;
    };
  }

  function makeClient(): FakeClient {
    const iterable = (): AsyncIterable<number> =>
      ({
        async *[Symbol.asyncIterator]() {
          yield 1;
        },
      }) as AsyncIterable<number>;
    return guardRpcNode(
      Object.assign(() => undefined, {
        system: Object.assign(() => undefined, {
          quick: async () => 1,
          hung: () => new Promise<never>(() => undefined),
          iterable,
        }),
      }),
    ) as unknown as FakeClient;
  }

  it('正常调用透传结果并清理计时器', async () => {
    vi.useFakeTimers();
    try {
      const client = makeClient();
      const pending = client.system.quick();
      await vi.advanceTimersByTimeAsync(60_001);
      await expect(pending).resolves.toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('挂起的调用在期限后以超时错误落定', async () => {
    vi.useFakeTimers();
    try {
      const client = makeClient();
      const assertion = expect(client.system.hung()).rejects.toThrow('接口响应超时（system.hung）');
      await vi.advanceTimersByTimeAsync(60_001);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });

  it('非 Promise 返回值（如流式迭代器）不加超时', () => {
    const client = makeClient();
    const iter = client.system.iterable();
    expect(iter).not.toBeUndefined();
    expect(
      typeof (iter as unknown as { [Symbol.asyncIterator]: unknown })[Symbol.asyncIterator],
    ).toBe('function');
  });
});
