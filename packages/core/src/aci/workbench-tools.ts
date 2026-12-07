import { type Tool, tool } from 'ai';
import { z } from 'zod';
import { aciErr } from './envelope.js';
import type { AciContext } from './gate.js';

export interface WorkbenchRunner {
  collectSources?: (sourceIds?: string[]) => Promise<Record<string, unknown>>;
  refreshSituation?: (asOf: string) => Promise<Record<string, unknown>>;
  runValidation?: (asOf: string) => Promise<Record<string, unknown>>;
  runAblation?: (input: {
    preset: 'P1' | 'P2' | 'P3';
    arms: Array<'single' | 'independent' | 'collaborative'>;
    dates: string[];
  }) => Promise<Record<string, unknown>>;
  activateCrisis?: (campaignId: string) => Promise<Record<string, unknown>>;
  runBrainstorm?: (topic: string, asOf: string) => Promise<Record<string, unknown>>;
}

export function createWorkbenchTools(
  runner: WorkbenchRunner | undefined,
  ctx: AciContext,
): Record<string, Tool> {
  if (!runner) return {};

  const wrap = async (fn: (() => Promise<Record<string, unknown>>) | undefined, name: string) => {
    if (!fn) {
      return aciErr({ kind: 'E_NOT_FOUND', reason: `工作台能力 ${name} 未挂载`, hint: '请检查运行时挂载。' });
    }
    try {
      return await fn();
    } catch (err) {
      return aciErr({
        kind: 'E_DATA_MISSING',
        reason: err instanceof Error ? err.message : String(err),
        hint: '请先采集或补齐相关数据源后重试。',
        retryable: true,
      });
    }
  };

  return {
    collect_sources: tool({
      description:
        '触发 Go 采集器并发抓取最新行情/新闻并经 DataPipeline 写入当前工作区 DuckDB 与 LanceDB。缺数据时优先调用。',
      inputSchema: z.object({ source_ids: z.array(z.string()).optional() }),
      execute: async ({ source_ids }) => wrap(() => runner.collectSources!(source_ids), 'collect_sources'),
    }),
    refresh_situation: tool({
      description: '计算指定时点的市场态势（CFSI 压力指数、六维拆解、5/10/20 日预警概率与待处理事项）。',
      inputSchema: z.object({ as_of: z.string().optional() }),
      execute: async ({ as_of }) =>
        wrap(() => runner.refreshSituation!(as_of ?? ctx.asOf), 'refresh_situation'),
    }),
    run_validation: tool({
      description:
        '运行策略研究三层评价指标（第一层预警表现 eval.prediction、第二层可信度、第三层决策价值）与历史危机回放汇总。',
      inputSchema: z.object({ as_of: z.string().optional() }),
      execute: async ({ as_of }) => wrap(() => runner.runValidation!(as_of ?? ctx.asOf), 'run_validation'),
    }),
    run_ablation: tool({
      description: '运行论文消融实验（collaborative / independent / single 三臂对照）并保存报告。',
      inputSchema: z.object({
        preset: z.enum(['P1', 'P2', 'P3']).default('P1'),
        arms: z
          .array(z.enum(['single', 'independent', 'collaborative']))
          .default(['collaborative', 'independent', 'single']),
        dates: z.array(z.string()).min(1),
      }),
      execute: async (input) => wrap(() => runner.runAblation!(input), 'run_ablation'),
    }),
    activate_crisis: tool({
      description:
        '激活并切换到指定历史危机档案工作区（如 jpy-carry-2024 / fed-hike-2022 / covid-liquidity-2020 / cny-break7-2019 / trade-friction-2018）。',
      inputSchema: z.object({ campaign_id: z.string() }),
      execute: async ({ campaign_id }) => wrap(() => runner.activateCrisis!(campaign_id), 'activate_crisis'),
    }),
    run_brainstorm: tool({
      description: '开启蜂群多角色沙箱头脑风暴并自动生成 hypothesis 级讨论记录。',
      inputSchema: z.object({ topic: z.string(), as_of: z.string().optional() }),
      execute: async ({ topic, as_of }) =>
        wrap(() => runner.runBrainstorm!(topic, as_of ?? ctx.asOf), 'run_brainstorm'),
    }),
  };
}
