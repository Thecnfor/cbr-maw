import { call } from '@orpc/server';
import { expect, it, vi } from 'vitest';
import type { CoreRuntime } from '../runtime/context.js';
import { appRouter } from './router.js';

it.each(['P1', 'P3'] as const)('%s 通过桌面路由运行三组实验并导出报告', async (preset) => {
  const run = vi.fn(async () => ({
    role_cards: [],
    loss: {
      weighted_action_loss: 0.25, unresolved_conflict_penalty: 0,
      coordination_cost: 0.1, legacy_signal_loss: 0.3,
    },
  }));
  const runtime = { orchestrator: { run }, experimentStore: new Map() } as unknown as CoreRuntime;
  const context = { runtime };
  const report = await call(appRouter.research.experimentsRun, {
    preset,
    arms: ['single', 'independent', 'collaborative'],
    weak_evidence: false,
    enable_mi_memory: true,
    lock_models: false,
    dates: ['2024-08-05', '2022-03-16', '2020-03-19'],
  }, { context });
  expect(run).toHaveBeenCalledTimes(9);
  expect(report.preset).toBe(preset);
  expect(report.results.map((row) => row.runs_ok)).toEqual([3, 3, 3]);
  const csv = await call(appRouter.research.experimentsExport, {
    id: report.experiment_id, format: 'csv',
  }, { context });
  expect(csv.content).toContain('0.25');
});
