import { expect, it, vi } from 'vitest';
import { SlotRouter } from './slot-router.js';

it('免密平台不会让未配置密钥的当前模型通过诊断', async () => {
  const router = new SlotRouter({ get: async () => null } as never, {
    provider: 'deepseek',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    lockModels: true,
  });
  const probe = vi.spyOn(router, 'testProviderConnection');
  const result = await router.testConnection();
  expect(probe).toHaveBeenCalledWith({ modelId: 'deepseek-chat' });
  expect(result.ok).toBe(false);
  expect(result.error).toContain('密钥');
});

it('使用当前选中的模型探测，并返回成功结果和耗时', async () => {
  const router = new SlotRouter({ get: async () => null } as never, {
    provider: 'deepseek',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    lockModels: true,
  });
  const registry = router.getRegistry();
  router.setRegistry({ ...registry, activeModelId: 'deepseek-reasoner' });
  const probe = vi.spyOn(router, 'testProviderConnection').mockResolvedValue({
    providerId: 'deepseek', model: 'deepseek-reasoner', ok: true, latencyMs: 123,
  });
  expect(await router.testConnection()).toMatchObject({
    model: 'deepseek-reasoner', ok: true, latencyMs: 123,
  });
  expect(probe).toHaveBeenCalledWith({ modelId: 'deepseek-reasoner' });
});
