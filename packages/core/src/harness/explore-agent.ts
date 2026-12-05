import type { LanguageModel, Tool } from 'ai';
import { pruneMessages, ToolLoopAgent, tool, toolSearch } from 'ai';
import { z } from 'zod';
import { createDomainTools, DOMAIN_TOOL_NAMES, searchDomainTools } from '../aci/domain-tools.js';
import type { AciContext, AciGate } from '../aci/gate.js';
import {
  type VerbDeps,
  type VerbResult,
  verbAskHuman,
  verbCite,
  verbFetch,
  verbFind,
  verbNote,
  verbPropose,
  verbRead,
} from '../aci/verbs.js';
import {
  chooseUiTemplate,
  type Decision,
  scoreRelevance,
  shouldStopExploring,
  type UiTemplate,
} from '../llm/control-points.js';
import type { DecisionPort } from '../llm/decision-port.js';
import type { PromptRegistry } from '../prompts/registry.js';
import type { SidecarSupervisor } from '../sidecar/supervisor.js';
import type { ResearchUnit } from './session.js';
import type { ThreadStore } from './thread-store.js';

/**
 * 探索轨道（harness-redesign §6.2 / §8.1）。
 *
 * 拓扑：7 个常驻动词 + `tool_search` + 按需激活的 9 个领域工具。
 * 为什么没有 `compute`：见 `aci/domain-tools.ts` 顶部说明（fix.md #1）。
 *
 * 关键实现点：
 * - `prepareStep` 注入 ACI context、按上一轮 tool_search 结果设 `activeTools`；
 * - `pruneMessages` 保留末条推理段，不使用 `emptyMessages:'remove'`（fix.md #2）；
 * - 每步把工具调用写入线程 JSONL，State 只存句柄与摘要；
 * - **控制点接入运行时循环**：`stopWhen` 走 `shouldStopExploring`（async 停止条件），
 *   `fetch` 走 `scoreRelevance` 过滤噪音，`note`/`cite` 走 HITL 升级闸门，
 *   收尾走 `chooseUiTemplate` 选动态 UI 模板——全部由决策层驱动，缺省走保守确定性分支。
 */

export interface ExploreAgentDeps {
  model: LanguageModel;
  kernel: SidecarSupervisor;
  gate: AciGate;
  registry: PromptRegistry;
  threads: ThreadStore;
  repoRoot: string;
  promptId?: string;
  /** 可选：JEV 决策层，驱动探索停止 / HITL 升级 / 相关性过滤 / UI 模板路由（§8.1）。 */
  decisionPort?: DecisionPort;
  /** 探索步数硬上限（确定性，不消耗决策层）；默认 8。 */
  maxSteps?: number;
  /** OSINT 抓取相关性保留阈值（0–1）；低于该值的内容不进入主上下文。 */
  relevanceThreshold?: number;
}

export interface ExploreTurnInput {
  unit: ResearchUnit;
  roleId: string;
  question: string;
  /** 可选：上一轮被污染的上下文标记（由调用方维护）。 */
  tainted?: boolean;
  abortSignal?: AbortSignal;
  onToolCall?: (name: string, args: unknown) => void;
  onToolResult?: (name: string, result: unknown) => void;
}

export interface ExploreTurnOutput {
  text: string;
  toolCalls: Array<{ name: string; input: unknown }>;
  tainted: boolean;
  steps: number;
  /** 决策层为本轮回答选择的动态 UI 模板（§8.1）。 */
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
 * OSINT 抓取相关性过滤（§8.1）：决策层给出 0–1 相关性，低于阈值的内容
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

/** 构建 7 个常驻动词 + tool_search + 领域工具的工具集。 */
export function buildToolset(deps: ExploreAgentDeps, ctx: AciContext): Record<string, Tool> {
  const verbDeps: VerbDeps = {
    kernel: deps.kernel,
    gate: deps.gate,
    workspaceDir: ctx.workspaceDir,
    decisionPort: deps.decisionPort,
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
      description: '按 URI 或句柄切片读取（series:// 目录元信息、ws:// 工作区文件、view://current）。',
      inputSchema: z.object({
        uri: z.string(),
        offset: z.number().int().min(0).optional(),
        limit: z.number().int().min(1).max(200).optional(),
      }),
      execute: async (args) => (await verbRead(verbDeps, ctx, args)).payload,
    }),
    fetch: tool({
      description: '发起外部抓取（static 走 cbr-net，browser 走桌面 OSINT 沙箱）。当前版本多为未接线。',
      inputSchema: z.object({
        url: z.string().url(),
        mode: z.enum(['static', 'browser']),
        extract: z.string().optional(),
        capture_xhr: z.boolean().optional(),
      }),
      execute: async (args) =>
        applyRelevanceFilter(deps, args.extract ?? args.url, await verbFetch(verbDeps, ctx, args)),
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
      description: '触发桌面端 HITL 审批卡（写操作 / need_login / L2 高风险动作）。',
      inputSchema: z.object({
        reason: z.string(),
        action_preview: z.string(),
        risk_level: z.enum(['L1', 'L2']),
      }),
      execute: async (args) => (await verbAskHuman(verbDeps, ctx, args)).payload,
    }),
  };

  const domainTools = createDomainTools({ kernel: deps.kernel, gate: deps.gate }, ctx, deps.repoRoot);

  const searchTool = toolSearch({
    search: ({ query }: { query: string }) => searchDomainTools(query, 5),
    maxResults: 5,
  });

  return {
    ...coreVerbs,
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

  // 初始只常驻 7 动词 + tool_search；领域工具通过 tool_search 在后续 step 激活。
  let activeTools: string[] = [
    'find',
    'read',
    'fetch',
    'note',
    'cite',
    'propose',
    'ask_human',
    'tool_search',
  ];
  const discovered = new Set<string>();

  const instructions = deps.registry.compose(deps.promptId ?? 'summarize');
  const maxSteps = deps.maxSteps ?? 8;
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
    // 异步停止条件（§8.1）：步数硬上限之外的「证据是否充分」由决策层判断；
    // 未配置决策层时保守继续，直到步数上限或模型自然收敛。
    stopWhen: async ({ steps }) => {
      if (steps.length === 0) return false;
      stopDecision = await shouldStopExploring(deps.decisionPort, {
        question: input.question,
        evidenceSummary: buildEvidenceSummary(steps),
        step: steps.length,
        maxSteps,
      });
      return stopDecision.value;
    },
    prepareStep: ({ steps }) => {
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
        'tool_search',
        ...discovered,
      ];
      return {
        activeTools,
        // 保留末条消息的推理段；不使用 emptyMessages:'remove'，避免破坏推理模型缓存。
        messages: pruneMessages({
          messages: steps.flatMap((s) => s.response.messages ?? []),
          toolCalls: 'before-last-2-messages',
        }),
      };
    },
  });

  const result = await agent.generate({
    prompt: input.question,
    abortSignal: input.abortSignal,
    onStepEnd: (step: {
      toolCalls?: Array<{ toolName: string; input: unknown }>;
      toolResults?: Array<{ toolName: string; output: unknown }>;
    }) => {
      for (const call of step.toolCalls ?? []) {
        toolCalls.push({ name: call.toolName, input: call.input });
        input.onToolCall?.(call.toolName, call.input);
      }
      for (const res of step.toolResults ?? []) {
        input.onToolResult?.(res.toolName, res.output);
      }
    },
  });

  const text = typeof result.text === 'string' ? result.text : '';
  const rawSteps = Array.isArray((result as { steps?: unknown[] }).steps)
    ? ((result as { steps?: unknown[] }).steps ?? [])
    : [];
  const steps = rawSteps.length;

  // 循环若因模型自然收敛（未触发停止条件求值）而结束，补一次停止判定，
  // 保证线程留痕与返回值里的判定始终有据可查。
  if (steps > 0 && !stopDecision.decided) {
    stopDecision = await shouldStopExploring(deps.decisionPort, {
      question: input.question,
      evidenceSummary: buildEvidenceSummary(rawSteps as Array<{ toolResults?: Array<{ output?: unknown }> }>),
      step: steps,
      maxSteps,
    });
  }

  // 动态 UI 模板路由（§8.1）：决策层择优，缺省走启发式。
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

  return { text, toolCalls, tainted, steps, uiTemplate, stop: stopDecision };
}
