import { getCbrEnv } from '../config/env.js';
import { loadHarnessConfig } from '../config/harness-config.js';
import {
  chooseUiTemplate,
  type Decision,
  shouldStopExploring,
  type UiTemplate,
} from '../llm/control-points.js';
import { type RetryProgress, withProgressiveRetry } from '../llm/progressive-retry.js';
import { buildEvidenceSummary } from './explore-summary.js';
import {
  applyRelevanceFilter,
  buildAciContext,
  buildToolset,
  type ExploreAgentDeps,
} from './explore-toolset.js';
import type { ResearchUnit } from './session.js';
import { createExploreTracer } from './trace-exporter.js';
import { VirtualWorkspace } from './virtual-workspace.js';

export { applyRelevanceFilter, buildAciContext, buildEvidenceSummary, buildToolset, type ExploreAgentDeps };

import { SECRET_ENV_KEYS } from '@cbr-maw/contracts';
import { pruneMessages, ToolLoopAgent } from 'ai';

/**
 * 探索轨道。
 *
 * 拓扑：8 个常驻动词 + `tool_search` + 按需激活的 9 个领域工具。
 * 为什么没有 `compute`：见 `aci/domain-tools.ts` 顶部说明。
 *
 * 关键实现点：
 * - `prepareStep` 注入 ACI context、按上一轮 tool_search 结果设 `activeTools`；
 * - `pruneMessages` 保留末条推理段，不使用 `emptyMessages:'remove'`；
 * - 每步把工具调用写入线程 JSONL，State 只存句柄与摘要；
 * - **控制点接入运行时循环**：`stopWhen` 走 `shouldStopExploring`（async 停止条件），
 *   `fetch` 走 `scoreRelevance` 过滤噪音，`note`/`cite` 走 HITL 升级闸门，
 *   收尾走 `chooseUiTemplate` 选动态 UI 模板——全部由决策层驱动，缺省走保守确定性分支。
 */

/** 描述本轮回答的载荷形状，供 UI 模板路由使用。 */

export interface ExploreTurnInput {
  unit: ResearchUnit;
  roleId: string;
  question: string;
  /** 可选：多轮历史对话消息，用于保持上下文连贯。 */
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  /** 可选：上一轮被污染的上下文标记（由调用方维护）。 */
  tainted?: boolean;
  abortSignal?: AbortSignal;
  /** 每开始一个模型 step 就回调，前端据此开启一张新的过程卡片。 */
  onStepStart?: (step: number) => void | Promise<void>;
  /** 每收到一段增量正文就回调，供 SSE 逐块下发（真流式，而非收尾一次性回放）。 */
  onTextDelta?: (delta: string, step: number) => void | Promise<void>;
  /** 模型可见推理增量（网关不返回 reasoning 时不会触发）。 */
  onReasoningDelta?: (delta: string, step: number) => void | Promise<void>;
  /** 工具开始执行：id 用网关的 toolCallId，前端据此原地更新同一行。 */
  onToolStart?: (call: { id: string; name: string; input: unknown }) => void | Promise<void>;
  /** 工具执行结束：带耗时与成败，前端把「执行中」原地替换为结果。 */
  onToolEnd?: (call: {
    id: string;
    name: string;
    output: unknown;
    ok: boolean;
    durationMs: number;
  }) => void | Promise<void>;
  /** 渐进式重试进度：前端可显示第几次尝试与等待时长。 */
  onRetry?: (progress: RetryProgress) => void | Promise<void>;
}

export interface ExploreTurnOutput {
  text: string;
  toolCalls: Array<{ name: string; input: unknown }>;
  tainted: boolean;
  steps: number;
  /** 本轮消耗的 token（多步累计）；网关不返回时为 0。 */
  usage: { inputTokens: number; outputTokens: number; totalTokens: number };
  /** 决策层为本轮回答选择的动态 UI 模板。 */
  uiTemplate: UiTemplate;
  /** 探索停止判定结果（供轨迹留痕与消融复现）。 */
  stop: Decision<boolean>;
}

/** 描述本轮回答的载荷形状，供 UI 模板路由使用。 */
function describePayloadShape(text: string, toolCalls: Array<{ name: string }>): string {
  const names = toolCalls.map((c) => c.name).join(',');
  return `tools=[${names}] length=${text.length}`;
}

export async function runExploreTurn(
  deps: ExploreAgentDeps,
  input: ExploreTurnInput,
): Promise<ExploreTurnOutput> {
  const ctx = buildAciContext(input.unit, input.roleId, input.tainted ?? false);
  const tools = buildToolset(deps, ctx);
  const toolCalls: Array<{ name: string; input: unknown }> = [];

  const wsSummary = new VirtualWorkspace(ctx.workspaceDir).listSummary(input.roleId);
  const baseInstructions = deps.registry.compose(deps.promptId ?? 'summarize');
  const instructions = wsSummary
    ? `${baseInstructions}\n\n## 当前虚拟工作区文件（ws://）\n${wsSummary}`
    : baseInstructions;
  const harnessCfg = loadHarnessConfig(deps.repoRoot);
  const effort = deps.reasoningEffort ?? harnessCfg.explore.default_reasoning_effort;
  const baseSteps = deps.maxSteps ?? harnessCfg.explore.max_steps;
  const rawMaxSteps =
    effort === 'low'
      ? Math.max(2, Math.floor(baseSteps / 2))
      : effort === 'high'
        ? Math.min(24, Math.ceil(baseSteps * 1.5))
        : baseSteps;
  const maxSteps = deps.stageRunner ? Math.max(12, rawMaxSteps) : rawMaxSteps;
  const env = getCbrEnv();
  const { level: traceLevel, handle: tracerHandle } = createExploreTracer({
    dataHome: deps.dataHome,
    workspaceDir: ctx.workspaceDir,
    sessionId: input.unit.sessionId,
    env,
    secrets: SECRET_ENV_KEYS.map((k) => env[k]).filter((v): v is string => Boolean(v)),
  });
  // 记录最近一次停止判定，供返回与线程留痕（`stopWhen` 在每步结束后同步求值）。
  let stopDecision: Decision<boolean> = {
    value: false,
    decided: false,
    confidence: null,
    rationale: '尚未评估。',
  };

  const agent = new ToolLoopAgent({
    id: `explore_${input.unit.sessionId}`,
    model: deps.model,
    instructions,
    tools,
    experimental_telemetry: tracerHandle.tracer
      ? ({
          isEnabled: true,
          tracer: tracerHandle.tracer,
          functionId: 'explore-agent',
          recordInputs: traceLevel === 'full',
          recordOutputs: traceLevel === 'full',
          metadata: {
            sessionId: input.unit.sessionId,
            roleId: input.roleId,
            asOf: input.unit.asOf,
            pitStrict: input.unit.pitStrict,
          },
        } as never)
      : undefined,
    // 重试由本文件的渐进式策略统一负责；关掉 SDK 默认重试，避免两层退避叠加。
    maxRetries: 0,
    // 异步停止条件：步数硬上限之外的「证据是否充分」由决策层判断；
    // 未配置决策层时保守继续，直到步数上限或模型自然收敛。
    stopWhen: async ({ steps }) => {
      if (steps.length === 0) return false;
      if (steps.length >= maxSteps) {
        stopDecision = {
          value: true,
          decided: true,
          confidence: 1,
          rationale: `达到最大探索步数（${maxSteps}），强制收敛。`,
        };
        return true;
      }
      const last = steps[steps.length - 1];
      // 最后一步还在调工具、或还没产出正文时不能停：否则模型只留下一句
      // 「我先检索一下」就结束，用户看到的是没有结论的残句。
      if (last?.finishReason === 'tool-calls' || !last?.text?.trim()) return false;
      stopDecision = await shouldStopExploring(deps.decisionPort, {
        question: input.question,
        evidenceSummary: buildEvidenceSummary(steps),
        step: steps.length,
        maxSteps,
      });
      return stopDecision.value;
    },
    prepareStep: ({ steps, messages }) => {
      // 领域工具已标记 deferLoading: true，由 ai@7 原生 toolSearch 自动按需激活；
      // 首步没有历史消息，直接返回空对象保留全部工具定义，只在已有步骤时裁剪历史。
      if (steps.length === 0) return {};
      return {
        // 用当前完整消息状态做裁剪：只拼 steps.response 会丢掉原始用户问题，
        // 模型后续步骤就会忘记自己在回答什么。保留末条推理段。
        messages: pruneMessages({
          messages,
          toolCalls: 'before-last-2-messages',
        }),
      };
    },
  });

  // 一旦向用户吐过正文，失败就不能整轮重试（流式内容无法回滚），
  // 只允许在「还没有任何增量」时做渐进式重试。
  let textEmitted = false;

  const runOnce = async () => {
    toolCalls.length = 0;
    stopDecision = {
      value: false,
      decided: false,
      confidence: null,
      rationale: '尚未评估。',
    };

    let providerError: unknown;
    let currentStep = 0;

    const streamInput =
      input.history && input.history.length > 0
        ? {
            messages: [
              ...input.history.map((m) => ({ role: m.role, content: m.content })),
              { role: 'user' as const, content: input.question },
            ],
          }
        : { prompt: input.question };

    const stream = await agent.stream({
      ...streamInput,
      abortSignal: input.abortSignal,
      onToolExecutionStart: async ({ toolCall }) => {
        toolCalls.push({ name: toolCall.toolName, input: toolCall.input });
        await input.onToolStart?.({
          id: toolCall.toolCallId,
          name: toolCall.toolName,
          input: toolCall.input,
        });
      },
      onToolExecutionEnd: async ({ toolCall, toolExecutionMs, toolOutput }) => {
        const ok = toolOutput.type === 'tool-result';
        await input.onToolEnd?.({
          id: toolCall.toolCallId,
          name: toolCall.toolName,
          output: ok ? toolOutput.output : toolOutput.error,
          ok,
          durationMs: toolExecutionMs,
        });
      },
    });

    let text = '';
    try {
      // 消费完整事件流而不是 textStream：既能拿到文本增量，也能捕获
      // 网关在流内下发的 error 事件，避免只得到「No output generated」。
      for await (const part of stream.stream) {
        if (part.type === 'error') {
          providerError = part.error;
          continue;
        }
        if (part.type === 'start-step') {
          currentStep += 1;
          await input.onStepStart?.(currentStep);
          continue;
        }
        if (part.type === 'reasoning-delta') {
          if (part.text) await input.onReasoningDelta?.(part.text, currentStep);
          continue;
        }
        if (part.type !== 'text-delta') continue;
        const delta = part.text;
        if (!delta) continue;
        text += delta;
        textEmitted = true;
        await input.onTextDelta?.(delta, currentStep);
      }

      const [steps, usage] = await Promise.all([stream.steps, stream.usage]);
      return {
        text,
        steps: (steps ?? []) as Array<{ toolResults?: Array<{ output?: unknown }> }>,
        usage: {
          inputTokens: usage?.inputTokens ?? 0,
          outputTokens: usage?.outputTokens ?? 0,
          totalTokens: usage?.totalTokens ?? 0,
        },
      };
    } catch (error) {
      // 网关的原始错误（限流/鉴权/超时）比 SDK 的聚合错误更适合做重试分类。
      throw providerError ?? error;
    }
  };

  let text = '';
  let rawSteps: Awaited<ReturnType<typeof runOnce>>['steps'] = [];
  let usage: Awaited<ReturnType<typeof runOnce>>['usage'] = {
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
  };
  try {
    const out = await withProgressiveRetry(runOnce, {
      signal: input.abortSignal,
      allowRetry: () => !textEmitted,
      onRetry: input.onRetry,
    });
    text = out.text;
    rawSteps = out.steps;
    usage = out.usage;
    tracerHandle.recordSpan('explore.turn', {
      sessionId: input.unit.sessionId,
      roleId: input.roleId,
      steps: rawSteps.length,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      tools: toolCalls.map((c) => c.name).join(','),
      'ai.response.text': text,
    });
  } catch (err) {
    tracerHandle.recordSpan(
      'explore.turn',
      { sessionId: input.unit.sessionId, roleId: input.roleId },
      false,
      err instanceof Error ? err.message : String(err),
    );
    throw err;
  } finally {
    await tracerHandle.shutdown();
  }
  const steps = rawSteps.length;

  // 循环若因模型自然收敛（未触发停止条件求值）而结束，补一次停止判定，
  // 保证线程留痕与返回值里的判定始终有据可查。
  if (steps > 0 && !stopDecision.decided) {
    stopDecision = await shouldStopExploring(deps.decisionPort, {
      question: input.question,
      evidenceSummary: buildEvidenceSummary(rawSteps),
      step: steps,
      maxSteps,
    });
  }

  // 动态 UI 模板路由：决策层择优，缺省走启发式。
  const uiTemplate = (
    await chooseUiTemplate(deps.decisionPort, {
      intent: input.question,
      payloadShape: describePayloadShape(text, toolCalls),
    })
  ).value;

  // 线程留痕：只存摘要与句柄，不存正文。
  await deps.threads.append(input.unit.sessionId, input.unit.threadId, {
    ts: new Date().toISOString(),
    kind: 'user',
    summary: input.question.slice(0, 400),
  });
  await deps.threads.append(input.unit.sessionId, input.unit.threadId, {
    ts: new Date().toISOString(),
    kind: 'assistant',
    summary: text.slice(0, 400),
    handles: toolCalls.length > 0 ? [`run://${input.unit.sessionId}/${Date.now().toString(36)}`] : [],
    data: {
      toolCalls: toolCalls.map((c) => c.name),
      ui_template: uiTemplate,
      stop: stopDecision,
    },
  });

  const tainted = (input.tainted ?? false) || toolCalls.some((c) => c.name === 'fetch');

  return { text, toolCalls, tainted, steps, usage, uiTemplate, stop: stopDecision };
}
