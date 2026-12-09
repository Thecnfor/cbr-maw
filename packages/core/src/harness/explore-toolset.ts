import type { LanguageModel, Tool } from 'ai';
import { tool, toolSearch } from 'ai';
import { z } from 'zod';
import { createDomainTools, searchDomainTools } from '../aci/domain-tools.js';
import type { AciContext, AciGate } from '../aci/gate.js';
import { createStageTools, type StageRunner } from '../aci/investigation-verbs.js';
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
import { createWorkbenchTools, type WorkbenchRunner } from '../aci/workbench-tools.js';
import { getCbrEnv } from '../config/env.js';
import type { ReasoningEffort } from '../config/harness-config.js';
import { findAttachment, processAttachment } from '../ingest/attachments.js';
import { scoreRelevance } from '../llm/control-points.js';
import type { DecisionPort } from '../llm/decision-port.js';
import { deepSeekDocumentQa } from '../llm/deepseek-ocr.js';
import type { PromptRegistry } from '../prompts/registry.js';
import type { SidecarSupervisor } from '../sidecar/supervisor.js';
import type { ResearchUnit } from './session.js';
import type { ThreadStore } from './thread-store.js';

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
  stageRunner?: StageRunner;
  workbenchRunner?: WorkbenchRunner;
  /** 探索步数硬上限（确定性，不消耗决策层）；默认 8。 */
  maxSteps?: number;
  /** 本轮及本会话近期附件；receipt 是已持久化的真实入库回执。 */
  attachments?: Array<{
    id: string;
    name: string;
    kind: string;
    hint?: string;
    scope?: 'turn' | 'session';
    receipt?: import('../ingest/attachment-receipts.js').AttachmentReceipt | null;
  }>;
  /** 解析运行期环境（含密钥库中的 DeepSeek Key）；缺省读进程环境。 */
  resolveEnv?: () => Promise<Partial<import('@cbr-maw/contracts').CbrEnv>>;
  /** OSINT 抓取相关性保留阈值（0–1）；低于该值的内容不进入主上下文。 */
  relevanceThreshold?: number;
  /** 思考强度：调节探索步数预算。 */
  reasoningEffort?: ReasoningEffort;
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
  const workbenchTools = createWorkbenchTools(deps.workbenchRunner, ctx);

  const attachmentTools = {
    attachment_list: tool({
      description: '列出本轮上传及本会话近期附件；scope=session 的文件可能已经处理过。',
      inputSchema: z.object({}),
      execute: async () => ({
        ok: true,
        attachments: deps.attachments ?? [],
        hint: 'receipt 是真实入库回执，不代表已读正文；有 handle 时直接 read 或 find，不要重复 attachment_process，不要编造 kb://<doc_id>。',
      }),
    }),
    attachment_process: tool({
      description:
        '处理本轮上传的附件：表格/压缩包走本地清洗与 pit.ingest；文本写入记忆库；' +
        'PDF/DOCX/PPT/图片用 DeepSeek OCR 抽取后写入记忆库。返回真实入库行数或抽取字数。',
      inputSchema: z.object({
        attachment_id: z.string(),
        instruction: z.string().optional(),
      }),
      execute: async ({ attachment_id, instruction }) => {
        if (!deps.dataHome) return { ok: false, error: '当前运行环境没有 dataHome，无法读取附件。' };
        if (!deps.collector) return { ok: false, error: '采集器未就绪，无法处理表格/压缩包附件。' };
        return processAttachment(
          {
            dataHome: deps.dataHome,
            kernel: deps.kernel,
            collector: deps.collector,
            resolveEnv: deps.resolveEnv,
          },
          { id: attachment_id, asOf: ctx.asOf, instruction },
        );
      },
    }),
    document_qa: tool({
      description:
        '针对本轮上传的 PDF/Word/PPT/图片/电子书做带版式理解的问答（DeepSeek Files 解析）。' +
        '适合需要结合图表回答的问题；只返回模型答案，涉及数值时必须再用内核工具核验。',
      inputSchema: z.object({
        attachment_id: z.string(),
        question: z.string(),
        rich_layout: z.boolean().optional(),
      }),
      execute: async ({ attachment_id, question, rich_layout }) => {
        if (!deps.dataHome) return { ok: false, error: '当前运行环境没有 dataHome。' };
        const filePath = findAttachment(deps.dataHome, attachment_id);
        if (!filePath) return { ok: false, error: `未找到附件 ${attachment_id}` };
        const env = deps.resolveEnv ? await deps.resolveEnv() : getCbrEnv();
        try {
          const res = await deepSeekDocumentQa({
            filePath,
            question,
            env,
            richLayout: rich_layout ?? false,
          });
          return { ok: true, answer: res.answer, file_id: res.fileId };
        } catch (err) {
          return {
            ok: false,
            error: `文档问答失败：${err instanceof Error ? err.message : String(err)}`,
            hint: '可先调用 attachment_process 抽取文字，再用 find/read 检索。',
          };
        }
      },
    }),
  };

  return {
    ...coreVerbs,
    ...stageTools,
    ...workbenchTools,
    ...attachmentTools,
    tool_search: searchTool,
    ...domainTools,
  } as Record<string, Tool>;
}
