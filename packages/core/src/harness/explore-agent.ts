import path from 'node:path';
import { SECRET_ENV_KEYS } from '@cbr-maw/contracts';
import type { LanguageModel, Tool } from 'ai';
import { pruneMessages, ToolLoopAgent, tool, toolSearch } from 'ai';
import { z } from 'zod';
import { createDomainTools, DOMAIN_TOOL_NAMES, searchDomainTools } from '../aci/domain-tools.js';
import type { AciContext, AciGate } from '../aci/gate.js';
import { createStageTools, STAGE_VERB_NAMES } from '../aci/investigation-verbs.js';
import {
  type HumanBridge,
  type VerbDeps,
  type VerbResult,
  verbAskHuman,
  verbCite,
  verbFetch,
  verbFind,
  verbInvestigate,
  verbNote,
  verbPropose,
  verbRead,
} from '../aci/verbs.js';
import { getCbrEnv } from '../config/env.js';
import { loadHarnessConfig, type ReasoningEffort } from '../config/harness-config.js';
import {
  chooseUiTemplate,
  type Decision,
  scoreRelevance,
  shouldStopExploring,
  type UiTemplate,
} from '../llm/control-points.js';
import type { DecisionPort } from '../llm/decision-port.js';
import { type RetryProgress, withProgressiveRetry } from '../llm/progressive-retry.js';
import type { PromptRegistry } from '../prompts/registry.js';
import type { SidecarSupervisor } from '../sidecar/supervisor.js';
import type { ResearchUnit } from './session.js';
import type { ThreadStore } from './thread-store.js';
import { createAgentTracer, resolveTraceLevel } from './trace-exporter.js';
import { VirtualWorkspace } from './virtual-workspace.js';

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

export interface ExploreAgentDeps {
  model: LanguageModel;
  kernel: SidecarSupervisor;
  collector?: SidecarSupervisor;
  dataHome?: string;
  osint?: VerbDeps['osint'];
  gate: AciGate;
  registry: PromptRegistry;
  threads: ThreadStore;
  repoRoot: string;
  promptId?: string;
  /** 可选：JEV 决策层，驱动探索停止 / HITL 升级 / 相关性过滤 / UI 模板路由。 */
  decisionPort?: DecisionPort;
  /** 可选：人工动作桥；Copilot 注入后 `ask_human` 会挂起等待点击。 */
  humanBridge?: HumanBridge;
  /** 可选：嵌套协同研判运行器；注入后 `investigate` 可在本轮内直接发起研判。 */
  investigationRunner?: VerbDeps['investigationRunner'];
  stageRunner?: VerbDeps['stageRunner'];
  /** 探索步数硬上限（确定性，不消耗决策层）；默认 8。 */
  maxSteps?: number;
  /** OSINT 抓取相关性保留阈值（0–1）；低于该值的内容不进入主上下文。 */
  relevanceThreshold?: number;
  /** 思考强度：调节探索步数预算。 */
  reasoningEffort?: ReasoningEffort;
}

export interface ExploreTurnInput {
  unit: ResearchUnit;
  roleId: string;
  question: string;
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

/** 证据摘要上限，避免把整段工具返回塞进决策层状态。 */
const EVIDENCE_SUMMARY_LIMIT = 4000;
/** 单条工具返回截断长度。 */
const TOOL_OUTPUT_SLICE = 600;

function safeStringify(value: unknown): string {
  if (typeof value === 'string') return value;
  try {
    const text = JSON.stringify(value);
    return text ?? String(value);
  } catch {
    return String(value);
  }
}

/** 把已完成步骤的工具返回压缩成决策层可读的证据摘要。 */
export function buildEvidenceSummary(steps: Array<{ toolResults?: Array<{ output?: unknown }> }>): string {
  const parts: string[] = [];
  let length = 0;
  for (const step of steps) {
    for (const res of step.toolResults ?? []) {
      const text = safeStringify(res.output);
      if (!text) continue;
      const slice = text.slice(0, TOOL_OUTPUT_SLICE);
      parts.push(slice);
      length += slice.length;
      if (length >= EVIDENCE_SUMMARY_LIMIT) break;
    }
    if (length >= EVIDENCE_SUMMARY_LIMIT) break;
  }
  const summary = parts.join('\n').slice(0, EVIDENCE_SUMMARY_LIMIT);
  return summary.length > 0 ? summary : '暂无工具证据。';
}

/** 抓取结果中可参与相关性评分的正文。 */
function extractFetchText(payload: unknown): string {
  if (!payload || typeof payload !== 'object') return '';
  const record = payload as Record<string, unknown>;
  for (const key of ['content', 'text', 'body', 'preview']) {
    const value = record[key];
    if (typeof value === 'string' && value.length > 0) return value;
  }
  return '';
}

/**
 * OSINT 抓取相关性过滤：决策层给出 0–1 相关性，低于阈值的内容
 * 不进入主上下文，只回传「已过滤」句柄，避免噪音挤占上下文。
 */
export async function applyRelevanceFilter(
  deps: ExploreAgentDeps,
  query: string,
  res: VerbResult,
): Promise<unknown> {
  const payload = res.payload as { ok?: boolean; handle?: string; as_of?: string } | undefined;
  if (payload?.ok !== true) return res.payload;
  const text = extractFetchText(payload);
  if (!text) return res.payload;

  const decision = await scoreRelevance(deps.decisionPort, { query, text });
  if (decision.value >= (deps.relevanceThreshold ?? 0.5)) return res.payload;

  return {
    ok: true,
    handle: payload.handle ?? null,
    as_of: payload.as_of ?? '',
    filtered: true,
    summary: `抓取内容相关性偏低（${decision.rationale}），已过滤，不进入主上下文。`,
    provenance: { source: 'osint-relevance-filter' },
  };
}

/** 描述本轮回答的载荷形状，供 UI 模板路由使用。 */
function describePayloadShape(text: string, toolCalls: Array<{ name: string }>): string {
  const names = toolCalls.map((c) => c.name).join(',');
  return `tools=[${names}] length=${text.length}`;
}

export function buildAciContext(unit: ResearchUnit, roleId: string, tainted: boolean): AciContext {
  return {
    sessionId: unit.sessionId,
    roleId,
    asOf: unit.asOf,
    pitStrict: unit.pitStrict,
    tainted,
    workspaceDir: unit.workspaceDir,
  };
}

/** 构建 8 个常驻动词 + tool_search + 领域工具的工具集。 */
export function buildToolset(deps: ExploreAgentDeps, ctx: AciContext): Record<string, Tool> {
  const verbDeps: VerbDeps = {
    kernel: deps.kernel,
    collector: deps.collector,
    dataHome: deps.dataHome,
    osint: deps.osint,
    gate: deps.gate,
    workspaceDir: ctx.workspaceDir,
    decisionPort: deps.decisionPort,
    humanBridge: deps.humanBridge,
    investigationRunner: deps.investigationRunner,
  };

  const coreVerbs = {
    find: tool({
      description: '跨资源发现与混合召回（memory / kb / series）。返回 URI 句柄，不要手写 ID。',
      inputSchema: z.object({
        query: z.string(),
        targets: z.array(z.enum(['memory', 'kb', 'series', 'wiki', 'blackboard'])).optional(),
        limit: z.number().int().min(1).max(50).optional(),
        cursor: z.string().nullable().optional(),
      }),
      execute: async (args) => (await verbFind(verbDeps, ctx, args)).payload,
    }),
    read: tool({
      description: '按 URI 或链接分片读取（series://、kb://、web://snap/、ws://、view://current）。',
      inputSchema: z.object({
        uri: z.string(),
        offset: z.number().int().min(0).optional(),
        limit: z.number().int().min(1).max(200).optional(),
        cursor: z.string().nullable().optional(),
      }),
      execute: async (args) => (await verbRead(verbDeps, ctx, args)).payload,
    }),
    fetch: tool({
      description: '受控外部发现与抓取（传 url 抓单页，传 query 主动搜索并抓取，传 source_ids 刷新台账）。',
      inputSchema: z.object({
        url: z.string().url().optional(),
        query: z.string().optional(),
        source_ids: z.array(z.string()).optional(),
        max_urls: z.number().int().min(1).max(5).optional(),
        mode: z.enum(['auto', 'static', 'browser']).default('auto'),
        extract: z.string().optional(),
        follow_attachments: z.boolean().optional(),
        capture_xhr: z.boolean().optional(),
      }),
      execute: async (args) =>
        applyRelevanceFilter(
          deps,
          args.extract ?? args.query ?? args.url ?? 'fetch',
          await verbFetch(verbDeps, ctx, args),
        ),
    }),
    note: tool({
      description: '创建、追加或局部编辑会话工作区文件（ws://）。',
      inputSchema: z.object({
        path: z.string(),
        op: z.enum(['write', 'append', 'patch']),
        content: z.string(),
      }),
      execute: async (args) => (await verbNote(verbDeps, ctx, args)).payload,
    }),
    cite: tool({
      description: '把草稿主张绑定到 ev:// / kb:// / web:// 证据并核验引用合法性。',
      inputSchema: z.object({
        claim_text: z.string(),
        claim_type: z.enum(['numeric', 'directional', 'text']),
        evidence_uris: z.array(z.string()),
      }),
      execute: async (args) => (await verbCite(verbDeps, ctx, args)).payload,
    }),
    propose: tool({
      description: '向正式黑板或本地 L2 Wiki / Skill 收件箱提交带溯源提案。',
      inputSchema: z.object({
        target: z.enum(['blackboard', 'wiki', 'skill']),
        kind: z.string(),
        payload: z.unknown(),
        evidence_uris: z.array(z.string()),
      }),
      execute: async (args) => (await verbPropose(verbDeps, ctx, args)).payload,
    }),
    ask_human: tool({
      description:
        '请求人工确认并等待点击（L1 本地写 / L2 高风险）。必须带上 action_catalog 里的 action_id；不要声称动作已执行。',
      inputSchema: z.object({
        reason: z.string(),
        action_preview: z.string(),
        risk_level: z.enum(['L1', 'L2']),
        action_id: z.string().optional(),
      }),
      execute: async (args) => (await verbAskHuman(verbDeps, ctx, args)).payload,
    }),
    investigate: tool({
      description:
        '在当前对话内发起三主体协同研判（监管 / 机构 / 投资者并行取证与交叉核验）。' +
        '需求不明确时先向用户确认时点与协作模式；返回 run:// 句柄与结构化摘要。',
      inputSchema: z.object({
        as_of: z.string().optional(),
        mode: z.enum(['collaborative', 'independent', 'single']).optional(),
        weak_evidence: z.boolean().optional(),
        scope: z.string().optional(),
        note: z.string().optional(),
      }),
      execute: async (args) => (await verbInvestigate(verbDeps, ctx, args)).payload,
    }),
  };

  const domainTools = createDomainTools({ kernel: deps.kernel, gate: deps.gate }, ctx, deps.repoRoot);

  const searchTool = toolSearch({
    search: ({ query }: { query: string }) => searchDomainTools(query, 5),
    maxResults: 5,
  });

  const stageTools = createStageTools(deps.stageRunner, ctx);

  return {
    ...coreVerbs,
    ...stageTools,
    tool_search: searchTool,
    ...domainTools,
  } as Record<string, Tool>;
}

export async function runExploreTurn(
  deps: ExploreAgentDeps,
  input: ExploreTurnInput,
): Promise<ExploreTurnOutput> {
  const ctx = buildAciContext(input.unit, input.roleId, input.tainted ?? false);
  const tools = buildToolset(deps, ctx);
  const toolCalls: Array<{ name: string; input: unknown }> = [];

  // 初始只常驻 8 动词 + tool_search；领域工具通过 tool_search 在后续 step 激活。
  let activeTools: string[] = [
    'find',
    'read',
    'fetch',
    'note',
    'cite',
    'propose',
    'ask_human',
    'investigate',
    ...STAGE_VERB_NAMES,
    'tool_search',
  ];
  const discovered = new Set<string>();

  const wsSummary = new VirtualWorkspace(ctx.workspaceDir).listSummary(input.roleId);
  const baseInstructions = deps.registry.compose(deps.promptId ?? 'summarize');
  const instructions = wsSummary
    ? `${baseInstructions}\n\n## 当前虚拟工作区文件（ws://）\n${wsSummary}`
    : baseInstructions;
  const harnessCfg = loadHarnessConfig(deps.repoRoot);
  const effort = deps.reasoningEffort ?? harnessCfg.explore.default_reasoning_effort;
  const baseSteps = deps.maxSteps ?? harnessCfg.explore.max_steps;
  const maxSteps =
    effort === 'low'
      ? Math.max(2, Math.floor(baseSteps / 2))
      : effort === 'high'
        ? Math.min(24, Math.ceil(baseSteps * 1.5))
        : baseSteps;
  const env = getCbrEnv();
  const traceLevel = resolveTraceLevel(env.CBR_AGENT_TRACE, env.CBR_PROFILE);
  const tracerHandle = createAgentTracer({
    dataHome: deps.dataHome ?? path.dirname(path.dirname(ctx.workspaceDir)),
    sessionId: input.unit.sessionId,
    runId: `run_${Date.now().toString(36)}`,
    level: traceLevel,
    traceDir: env.CBR_AGENT_TRACE_DIR,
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
      // 扫描历史里的 tool_search 结果，把命中的领域工具放进下一步 activeTools。
      for (const step of steps) {
        for (const result of step.toolResults ?? []) {
          const output = result.output as { tools?: Array<{ name?: string }> } | undefined;
          for (const t of output?.tools ?? []) {
            if (t.name && DOMAIN_TOOL_NAMES.includes(t.name)) discovered.add(t.name);
          }
        }
      }
      activeTools = [
        'find',
        'read',
        'fetch',
        'note',
        'cite',
        'propose',
        'ask_human',
        'investigate',
        ...STAGE_VERB_NAMES,
        'tool_search',
        ...discovered,
      ];
      // 首步没有历史消息：此时返回 messages 会把原始 prompt 覆盖成空数组，
      // 触发「messages must not be empty」。只在已有步骤时裁剪历史。
      if (steps.length === 0) return { activeTools };
      return {
        activeTools,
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

    const stream = await agent.stream({
      prompt: input.question,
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

  const {
    text,
    steps: rawSteps,
    usage,
  } = await withProgressiveRetry(runOnce, {
    signal: input.abortSignal,
    allowRetry: () => !textEmitted,
    onRetry: input.onRetry,
  });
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
