import { describe, expect, it } from 'vitest';
import type { RecallRequest } from '@cbr-maw/contracts';
import { recall } from './recall.js';
import type { SidecarSupervisor } from '../sidecar/supervisor.js';

function fakeKernel(data: Record<string, unknown>): SidecarSupervisor {
  return {
    request: async (method: string) => {
      if (method in data) return data[method];
      throw new Error(`E_METHOD_NOT_FOUND: ${method}`);
    },
  } as unknown as SidecarSupervisor;
}

const baseReq: RecallRequest = {
  query: '汇率',
  scope: 'session',
  as_of: '2020-03-20',
  pit_strict: true,
  sources: ['memory', 'kb', 'series'],
  mode: 'hybrid',
  limit: 10,
};

describe('knowledge recall', () => {
  it('merges memory, kb and series hits with uri handles', async () => {
    const kernel = fakeKernel({
      'memory.search': { hits: [{ id: 'm1', text: '历史记忆', subject: '汇率', available_at: '2020-03-01' }] },
      'kb.search': { hits: [{ chunk_id: 'c1', text: '政策文件', document_id: 'd1', published_at: '2019-06-01' }] },
      'series.suggest': { suggestions: [{ series_id: 'market.fx.usdcny', name: '美元兑人民币', score: 1 }] },
    });
    const hits = await recall({ kernel }, baseReq);
    expect(hits.map((h) => h.uri)).toEqual([
      'series://market.fx.usdcny',
      'mem://m1',
      'kb://c1',
    ]);
  });

  it('drops hits whose available_at is later than as_of', async () => {
    const kernel = fakeKernel({
      'memory.search': {
        hits: [
          { id: 'future', text: '未来记忆', available_at: '2024-01-01' },
          { id: 'past', text: '历史记忆', available_at: '2019-01-01' },
        ],
      },
      'kb.search': { hits: [{ chunk_id: 'c1', text: 'x', published_at: '2024-05-01' }] },
      'series.suggest': { suggestions: [] },
    });
    const hits = await recall({ kernel }, baseReq);
    expect(hits.map((h) => h.uri)).toEqual(['mem://past']);
  });

  it('tolerates a missing source instead of fabricating data', async () => {
    const kernel = fakeKernel({
      'kb.search': { hits: [{ chunk_id: 'c1', text: 'x', published_at: '2019-01-01' }] },
    });
    const hits = await recall({ kernel }, baseReq);
    expect(hits).toHaveLength(1);
    expect(hits[0].kind).toBe('kb');
  });

  it('honours the requested source subset', async () => {
    const kernel = fakeKernel({
      'memory.search': { hits: [{ id: 'm1', text: 'x', available_at: '2019-01-01' }] },
      'kb.search': { hits: [{ chunk_id: 'c1', text: 'y', published_at: '2019-01-01' }] },
    });
    const hits = await recall({ kernel }, { ...baseReq, sources: ['kb'] });
    expect(hits.every((h) => h.kind === 'kb')).toBe(true);
  });

  it('filters series by info_permissions domain prefix', async () => {
    const kernel = fakeKernel({
      'memory.search': { hits: [] },
      'kb.search': { hits: [] },
      'series.suggest': {
        suggestions: [
          { series_id: 'market.cn_equity.csi300', name: '沪深300', score: 1 },
          { series_id: 'market.fx.usdcny', name: '美元兑人民币', score: 0.9 },
          { series_id: 'macro.cpi.cn', name: 'CPI', score: 0.8 },
        ],
      },
    });
    const hits = await recall(
      { kernel, allowedDomains: ['market.cn_equity', 'macro'] },
      { ...baseReq, sources: ['series'] },
    );
    // `market.fx` 不在可见域内应被剔除；`macro` 前缀匹配 `macro.cpi.cn`。
    expect(hits.map((h) => h.uri)).toEqual(['series://market.cn_equity.csi300', 'series://macro.cpi.cn']);
  });

  it('drops tagged memory/kb hits outside the allowed domains', async () => {
    const kernel = fakeKernel({
      'memory.search': {
        hits: [
          { id: 'm1', text: 'x', available_at: '2019-01-01', domain: 'portfolio.exposure' },
          { id: 'm2', text: 'y', available_at: '2019-01-01', domain: 'market.cn_bond' },
        ],
      },
      'kb.search': { hits: [] },
      'series.suggest': { suggestions: [] },
    });
    const hits = await recall({ kernel, allowedDomains: ['market.cn_bond'] }, baseReq);
    expect(hits.map((h) => h.uri)).toEqual(['mem://m2']);
  });
});
