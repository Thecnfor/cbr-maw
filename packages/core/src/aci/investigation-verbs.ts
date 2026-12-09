import type { AnalysisMode, DecisionCard } from '@cbr-maw/contracts';
import { type Tool, tool } from 'ai';
import { z } from 'zod';
import { aciErr } from './envelope.js';
import type { AciContext } from './gate.js';

/**
 * 侧边工作台主智能体（Supervisor）专用的五阶段协同研判工具。
 *
 * 主智能体可在每一步自主思考（输出 ```openui-lang 阶段思考卡）后，按需调用对应阶段：
 * 1. stage_perceive：计算 CFSI 与 5/10/20 日信号、检索三层历史记忆
 * 2. stage_dispatch_roles：后台并发召唤监管 / 机构 / 投资者子智能体（不阻塞主助手）
 * 3. stage_await_roles：仅在需要子智能体结论时等待它们收尾
 * 4. stage_crosscheck：证据共享与双轨交叉核验（R1 + R2）
 * 5. stage_arbitrate：分歧识别、工具重算与监管反馈（R3 + R4）
 * 6. stage_finalize：交付核验与记忆写回（R5），产出最终 DecisionCard
 */

export type StageVerbAction =
  | 'perceive'
  | 'dispatch_roles'
  | 'await_roles'
  | 'crosscheck'
  | 'arbitrate'
  | 'finalize';

export interface StageRunnerInput {
  sessionId: string;
  action: StageVerbAction;
  asOf: string;
  mode?: AnalysisMode;
  roles?: Array<'regulator' | 'institution' | 'investor'>;
  skipArbitration?: boolean;
  note?: string;
}

export interface StageRunnerResult {
  ok: boolean;
  stage: string;
  summary: string;
  evidence_uris: string[];
  status?: 'running' | 'done';
  data?: Record<string, unknown>;
  card?: DecisionCard | null;
}

export type StageRunner = (input: StageRunnerInput) => Promise<StageRunnerResult>;

export function createStageTools(runner: StageRunner | undefined, ctx: AciContext): Record<string, Tool> {
  const exec = async (
    action: StageVerbAction,
    args: Omit<StageRunnerInput, 'sessionId' | 'action' | 'asOf'> & { as_of?: string },
  ) => {
    if (!runner) {
      return aciErr({
        kind: 'E_NOT_FOUND',
        reason: '当前环境未挂载分阶段研判运行器',
        hint: '请改用 investigate 或其他查询工具。',
      });
    }
    try {
      return await runner({
        sessionId: ctx.sessionId,
        action,
        asOf: args.as_of ?? ctx.asOf,
        mode: args.mode,
        roles: args.roles,
        skipArbitration: args.skipArbitration,
        note: args.note,
      });
    } catch (err) {
      return aciErr({
        kind: 'E_DATA_MISSING',
        reason: err instanceof Error ? err.message : String(err),
        hint: '检查内核或模型配置，勿编造缺失数据。',
        retryable: true,
      });
    }
  };

  return {
    stage_perceive: tool({
      description:
        '阶段1（感知与记忆）：计算时点 CFSI 压力与期限预测，检索三层历史记忆，返回 ev:// 句柄与感知摘要。',
      inputSchema: z.object({
        as_of: z.string().optional(),
        mode: z.enum(['collaborative', 'independent', 'single']).optional(),
        note: z.string().optional(),
      }),
      execute: async (args) => exec('perceive', args),
    }),
    stage_dispatch_roles: tool({
      description:
        '阶段2（召唤子智能体）：在后台并发派遣监管、机构、投资者子智能体取证分析，立即返回任务句柄，不阻塞主助手继续思考。' +
        '召唤后应立刻用 OpenUI 询问用户是否前往研判页观察协同过程；真正需要角色结论时再调用 stage_await_roles（stage_crosscheck 也会自动等待）。' +
        '也可指定 roles 仅召唤特定主体补查。',
      inputSchema: z.object({
        as_of: z.string().optional(),
        roles: z.array(z.enum(['regulator', 'institution', 'investor'])).optional(),
        note: z.string().optional(),
      }),
      execute: async (args) => exec('dispatch_roles', args),
    }),
    stage_await_roles: tool({
      description:
        '等待后台子智能体全部完成并返回各角色结论。仅在确实需要子智能体结果时调用；若只是想让主助手先思考，可暂不等待。',
      inputSchema: z.object({
        note: z.string().optional(),
      }),
      execute: async (args) => exec('await_roles', args),
    }),
    stage_crosscheck: tool({
      description: '阶段3（共享与核验）：汇总各主体证据池并执行双轨交叉核验（R1 + R2）。',
      inputSchema: z.object({
        as_of: z.string().optional(),
        note: z.string().optional(),
      }),
      execute: async (args) => exec('crosscheck', args),
    }),
    stage_arbitrate: tool({
      description:
        '阶段4（分歧协调与监管反馈）：识别跨主体分歧并调用权威工具重算协调（R3 + R4）；无分歧时可设 skipArbitration=true 直接跳过。',
      inputSchema: z.object({
        as_of: z.string().optional(),
        skipArbitration: z.boolean().optional(),
        note: z.string().optional(),
      }),
      execute: async (args) => exec('arbitrate', args),
    }),
    stage_finalize: tool({
      description: '阶段5（交付核验）：执行四项硬门槛校验并生成最终决策卡（R5），同步写回反思记忆。',
      inputSchema: z.object({
        as_of: z.string().optional(),
        note: z.string().optional(),
      }),
      execute: async (args) => exec('finalize', args),
    }),
  };
}
