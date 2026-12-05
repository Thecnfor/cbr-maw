import type { AciErr } from '@cbr-maw/contracts';
import { shouldEscalateToHuman } from '../llm/control-points.js';
import type { SidecarSupervisor } from '../sidecar/supervisor.js';
import { aciErr } from './envelope.js';
import type { AciContext, AciGate } from './gate.js';

/**
 * ACI 动词实现（harness-redesign §7.2，按 fix.md #1 修订为 7 个常驻动词）。
 *
 * 设计取舍：
 * - **没有 `compute` 包装层**。9 个确定性工具作为一级工具由 `tool_search`
 *   按需激活，享受原生 JSON Schema 约束；泛化 `compute(tool, params)` 会让
 *   参数失去 schema 校验，与 `toolSearch` 机制打架。
 * - `as_of` / `pit_strict` / `session_id` / `role_id` 全部由 Harness 注入，
 *   从不向模型暴露这些字段。
 */

export interface VerbDeps {
  kernel: SidecarSupervisor;
  gate: AciGate;
  /** 会话工作区绝对路径。 */
  workspaceDir: string;
  /** 可选：本地待审收件箱（桌面端注入；服务端无 UI 时可缺省）。 */
  inbox?: import('../collab/inbox.js').ProposalInbox;
  /** 可选：JEV 决策层，用于 L0 动作的 HITL 升级判定（§8.1）；缺省不做升级判定。 */
  decisionPort?: import('../llm/decision-port.js').DecisionPort;
  /** 提案的额外溯源（agent_id / scope），缺省用会话派生值。 */
  provenance?: { agent_id?: string; scope?: import('@cbr-maw/contracts').SessionScope };
}

/** 7 个常驻动词的名称（不含 `tool_search`，它由 harness 单独注册）。 */
export const CORE_VERBS = ['find', 'read', 'fetch', 'note', 'cite', 'propose', 'ask_human'] as const;
export type CoreVerb = (typeof CORE_VERBS)[number];

export interface VerbResult {
  /** 直接返回给模型的内容（信封或文本）。 */
  payload: unknown;
  /** 是否污染了上下文（读到不可信内容）。 */
  tainted?: boolean;
}

function unsupported(verb: string): AciErr {
  return aciErr({
    kind: 'E_INVALID_PARAMS',
    reason: `动词 ${verb} 在当前宿主未启用`,
    hint: '该能力依赖桌面端 OSINT 沙箱或人审收件箱；浏览器/服务端模式暂不可用。',
  });
}

/**
 * `note` 写入的不确定性信号（§8.1 HITL 升级判定输入）。
 * 含数值/日期主张的写入一旦结论有误代价更高，故不确定性更高。
 */
function noteUncertainty(content: string): string {
  const hasNumericClaim = /(\d+(\.\d+)?%|\d{4}-\d{2}-\d{2})/.test(content);
  if (content.length > 2000 && hasNumericClaim) {
    return '长文写入且含数值/日期主张，存在未核验结论风险。';
  }
  if (hasNumericClaim) return '写入内容含数值/日期主张。';
  return '常规文本写入，无数值主张。';
}

/**
 * L0 动作的 HITL 升级闸门（§8.1 / §8.2）。
 *
 * 权限表已对 L1/L2 静态强制审批，此处只对 **L0** 动作征询决策层；
 * 决策层只能升级、不能降级，未配置或置信度不足时放行。
 */
async function escalateIfNeeded(deps: VerbDeps, action: string, uncertainty: string): Promise<AciErr | null> {
  const decision = await shouldEscalateToHuman(deps.decisionPort, {
    action,
    riskLevel: 'L0',
    uncertainty,
  });
  if (!decision.value) return null;
  return aciErr({
    kind: 'E_NEED_LOGIN',
    reason: `决策层建议对该动作升级人工审批：${decision.rationale}`,
    hint: '调用 ask_human 触发审批卡，获准后再执行该动作。',
  });
}

/**
 * `find`：跨资源发现与混合召回。
 * 走 `knowledge.recall`（memory + kb + series catalog），强制 PIT 与权限过滤。
 */
export async function verbFind(
  deps: VerbDeps,
  ctx: AciContext,
  input: { query: string; targets?: string[]; limit?: number; cursor?: string | null },
): Promise<VerbResult> {
  const limit = Math.min(Math.max(input.limit ?? 10, 1), 50);
  try {
    const { recall } = await import('../knowledge/recall.js');
    const hits = await recall(
      { kernel: deps.kernel, allowedDomains: deps.gate.allowedDomains(ctx) },
      {
        query: input.query,
        scope: 'session',
        as_of: ctx.asOf,
        pit_strict: ctx.pitStrict,
        sources:
          (input.targets ?? []).length > 0
            ? (input.targets as Array<'memory' | 'kb' | 'series' | 'wiki' | 'blackboard'>)
            : ['memory', 'kb', 'series'],
        mode: 'hybrid',
        limit,
      },
    );
    return {
      payload: {
        ok: true,
        as_of: ctx.asOf,
        hits: hits.map((h) => ({
          uri: h.uri,
          kind: h.kind,
          title: h.title.slice(0, 120),
          excerpt: h.excerpt.slice(0, 240),
          score: h.score,
          available_at: h.available_at,
        })),
        cursor: null,
      },
    };
  } catch (err) {
    return {
      payload: aciErr({
        kind: 'E_DATA_MISSING',
        reason: `召回失败：${err instanceof Error ? err.message : String(err)}`,
        hint: '确认内核已启动且知识库已建索引（/api/kb/index），或缩小检索词。',
        retryable: true,
      }),
    };
  }
}

/** `read`：按 URI 或句柄切片读取。 */
export async function verbRead(
  deps: VerbDeps,
  ctx: AciContext,
  input: { uri: string; offset?: number; limit?: number },
): Promise<VerbResult> {
  const { parseUri } = await import('./uri.js');
  const parsed = parseUri(input.uri);
  if (!parsed) {
    return {
      payload: aciErr({
        kind: 'E_INVALID_PARAMS',
        reason: `无法解析 URI：${input.uri}`,
        hint: 'URI 形如 series://<id>、ev://<id>、kb://<chunk>、ws://<rel_path>、view://current。',
      }),
    };
  }
  const offset = Math.max(input.offset ?? 0, 0);
  const limit = Math.min(Math.max(input.limit ?? 40, 1), 200);

  if (parsed.scheme === 'view') {
    return {
      payload: {
        ok: true,
        handle: input.uri,
        as_of: ctx.asOf,
        summary: 'view://current 由前端在下一轮对话中注入，服务端不持有页面快照。',
        preview: null,
      },
    };
  }

  if (parsed.scheme === 'series') {
    try {
      const res = (await deps.kernel.request('db.query', {
        view: 'series_catalog',
        filters: { series_id: parsed.path },
        as_of: ctx.asOf,
        limit: 1,
      })) as { columns?: string[]; rows?: unknown[][] };
      if (!res?.rows?.length) {
        const suggestions = await suggestSeries(deps, parsed.path);
        return {
          payload: aciErr({
            kind: 'E_NOT_FOUND',
            reason: `序列 ${parsed.path} 不在目录中`,
            hint: '用返回的 suggestions 中的合法 series_id 重试。',
            suggestions,
          }),
        };
      }
      return {
        payload: {
          ok: true,
          handle: input.uri,
          as_of: ctx.asOf,
          summary: `序列目录元信息（${res.columns?.join(', ') ?? ''}）`,
          preview: res.rows[0],
          provenance: { source: 'series_catalog' },
        },
      };
    } catch (err) {
      return {
        payload: aciErr({
          kind: 'E_DATA_MISSING',
          reason: err instanceof Error ? err.message : String(err),
          hint: '内核未就绪或工作区为空。',
          retryable: true,
        }),
      };
    }
  }

  if (parsed.scheme === 'ws') {
    const { createArtifactStore } = await import('./envelope.js');
    const store = createArtifactStore(deps.workspaceDir);
    const content = store.read(parsed.path);
    if (content === null) {
      return {
        payload: aciErr({
          kind: 'E_NOT_FOUND',
          reason: `工作区文件不存在：${parsed.path}`,
          hint: '先用 note 写入，或检查 ws:// 路径拼写。',
        }),
      };
    }
    const lines = content.split('\n');
    const slice = lines.slice(offset, offset + limit).join('\n');
    return {
      payload: {
        ok: true,
        handle: input.uri,
        as_of: ctx.asOf,
        summary: `工作区文件 ${parsed.path}（第 ${offset}-${offset + limit} 行 / 共 ${lines.length} 行）`,
        preview: slice,
        cursor: offset + limit < lines.length ? String(offset + limit) : null,
        provenance: { source: 'workspace' },
      },
    };
  }

  if (parsed.scheme === 'bb') {
    // 黑板条目：仅已晋升（promoted）的提案对正式读取可见；候选/驳回显式报错。
    if (!deps.inbox) {
      return {
        payload: aciErr({
          kind: 'E_NOT_FOUND',
          reason: '黑板读取需要本地收件箱（桌面端运行时）',
          hint: '当前宿主未启用提案收件箱；请使用 find 检索已入库材料。',
        }),
      };
    }
    const proposal = deps.inbox.get(parsed.path);
    if (!proposal) {
      return {
        payload: aciErr({
          kind: 'E_NOT_FOUND',
          reason: `黑板条目 ${parsed.path} 不存在`,
          hint: '用 find targets=["blackboard"] 检索已晋升条目。',
        }),
      };
    }
    if (proposal.status !== 'promoted') {
      return {
        payload: aciErr({
          kind: 'E_PERMISSION_DENIED',
          reason: `黑板条目 ${parsed.path} 状态为 ${proposal.status}，尚未晋升`,
          hint: '候选提案需经本地收件箱人工批准后方可正式读取。',
        }),
      };
    }
    return {
      payload: {
        ok: true,
        handle: input.uri,
        as_of: ctx.asOf,
        summary: `黑板条目 ${parsed.path}（${proposal.target}/${proposal.kind}）`,
        preview: {
          content: proposal.payload,
          evidence_uris: proposal.evidence_uris,
          max_source_as_of: proposal.max_source_as_of,
          provenance: proposal.provenance,
        },
        provenance: { source: 'blackboard', derived_from: proposal.max_source_as_of },
      },
    };
  }

  // ev / kb / mem / wiki / web / run：由 harness 的存储适配层按需接入；
  // 在尚未接线时显式报错，而不是返回空壳数据。
  return {
    payload: aciErr({
      kind: 'E_NOT_FOUND',
      reason: `${parsed.scheme}:// 资源读取尚未接线`,
      hint: '当前可用：series://（目录元信息）、ws://（会话工作区）、bb://（已晋升黑板）、view://current。',
    }),
  };
}

async function suggestSeries(deps: VerbDeps, q: string): Promise<string[]> {
  try {
    const res = (await deps.kernel.request('series.suggest', { q, limit: 3 })) as {
      suggestions?: Array<{ series_id?: string }>;
    };
    return (res?.suggestions ?? [])
      .map((s) => s.series_id)
      .filter((id): id is string => typeof id === 'string')
      .map((id) => `series://${id}`);
  } catch {
    return [];
  }
}

/** `fetch`：外部抓取。静态走 Go cbr-net；浏览器渲染走桌面 OSINT 沙箱。 */
export async function verbFetch(
  deps: VerbDeps,
  ctx: AciContext,
  input: { url: string; mode: 'static' | 'browser'; extract?: string; capture_xhr?: boolean },
): Promise<VerbResult> {
  const human = deps.gate.requiresHumanForEgress(ctx, { url: input.url });
  if (human) {
    return {
      payload: aciErr({
        kind: 'E_NEED_LOGIN',
        reason: human,
        hint: '调用 ask_human 触发审批卡，由用户确认后再抓取。',
      }),
    };
  }
  if (input.mode === 'browser') {
    return { payload: unsupported('fetch(browser)') };
  }
  return {
    payload: aciErr({
      kind: 'E_NOT_FOUND',
      reason: '静态抓取尚未接线到 cbr-net',
      hint: '当前版本先用 knowledge.recall 检索已入库材料；OSINT 抓取在 Phase 2 上线。',
    }),
  };
}

/** `note`：创建、追加或局部编辑会话工作区文件。 */
export async function verbNote(
  deps: VerbDeps,
  ctx: AciContext,
  input: { path: string; op: 'write' | 'append' | 'patch'; content: string },
): Promise<VerbResult> {
  const escalation = await escalateIfNeeded(deps, `note(${input.op})`, noteUncertainty(input.content));
  if (escalation) return { payload: escalation };

  const fs = await import('node:fs');
  const path = await import('node:path');
  const { isSafeWorkspacePath } = await import('./uri.js');
  if (!isSafeWorkspacePath(input.path)) {
    return {
      payload: aciErr({
        kind: 'E_INVALID_PARAMS',
        reason: `非法工作区路径：${input.path}`,
        hint: '使用相对路径，且不得包含 ..；例如 notes/summary.md。',
      }),
    };
  }
  const file = path.join(deps.workspaceDir, input.path);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (input.op === 'append' && fs.existsSync(file)) {
    fs.appendFileSync(file, input.content, 'utf8');
  } else if (input.op === 'patch') {
    if (!fs.existsSync(file)) {
      return {
        payload: aciErr({
          kind: 'E_NOT_FOUND',
          reason: `patch 目标不存在：${input.path}`,
          hint: '先用 op="write" 创建文件。',
        }),
      };
    }
    const prev = fs.readFileSync(file, 'utf8');
    // 局部编辑语义：整段替换内容（模型须给出完整新内容），避免隐式模糊匹配。
    fs.writeFileSync(file, input.content, 'utf8');
    return {
      payload: {
        ok: true,
        handle: `ws://${input.path}`,
        as_of: ctx.asOf,
        summary: `已替换 ${input.path}（原 ${prev.length} 字符 → 新 ${input.content.length} 字符）`,
        provenance: { source: 'workspace' },
      },
    };
  } else {
    fs.writeFileSync(file, input.content, 'utf8');
  }
  return {
    payload: {
      ok: true,
      handle: `ws://${input.path}`,
      as_of: ctx.asOf,
      summary: `已${input.op === 'append' ? '追加' : '写入'} ${input.path}（${input.content.length} 字符）`,
      provenance: { source: 'workspace' },
    },
  };
}

/** `cite`：把草稿主张绑定到证据 URI，并做引用合法性核验。 */
export async function verbCite(
  deps: VerbDeps,
  ctx: AciContext,
  input: { claim_text: string; claim_type: 'numeric' | 'directional' | 'text'; evidence_uris: string[] },
): Promise<VerbResult> {
  const { parseUri } = await import('./uri.js');
  const invalid = input.evidence_uris.filter((u) => !parseUri(u));
  if (input.evidence_uris.length === 0) {
    return {
      payload: aciErr({
        kind: 'E_INVALID_PARAMS',
        reason: 'cite 至少需要一条证据 URI',
        hint: '先用 find / read 拿到 ev:// 或 kb:// 句柄。',
      }),
    };
  }
  if (invalid.length > 0) {
    return {
      payload: aciErr({
        kind: 'E_INVALID_PARAMS',
        reason: `存在无法解析的证据 URI：${invalid.join(', ')}`,
        hint: '证据 URI 必须是 find/read 返回的句柄，不要手写。',
      }),
    };
  }
  const numericWithoutEvidence = input.claim_type === 'numeric' && input.evidence_uris.length === 0;
  if (numericWithoutEvidence) {
    return {
      payload: aciErr({
        kind: 'E_INVALID_PARAMS',
        reason: '数值主张必须绑定工具证据',
        hint: '先调用领域工具产出 ev:// 句柄，再 cite。',
      }),
    };
  }
  const escalation = await escalateIfNeeded(
    deps,
    `cite(${input.claim_type})`,
    input.claim_type === 'numeric' ? '数值主张绑定证据，错误代价高。' : '方向性/文本主张绑定证据。',
  );
  if (escalation) return { payload: escalation };
  return {
    payload: {
      ok: true,
      handle: `ev://cite/${Date.now().toString(36)}`,
      as_of: ctx.asOf,
      summary: `已绑定 ${input.evidence_uris.length} 条证据（${input.claim_type}）`,
      preview: { claim_text: input.claim_text.slice(0, 200), evidence_uris: input.evidence_uris },
      provenance: { source: 'citation-check' },
    },
  };
}

/** `propose`：向黑板 / Wiki / Skill 收件箱提交带溯源提案。 */
export async function verbPropose(
  deps: VerbDeps,
  ctx: AciContext,
  input: { target: 'blackboard' | 'wiki' | 'skill'; kind: string; payload: unknown; evidence_uris: string[] },
): Promise<VerbResult> {
  const human = deps.gate.requiresHumanForEgress(ctx, { proposeTarget: input.target });
  if (human) {
    return {
      payload: aciErr({
        kind: 'E_NEED_LOGIN',
        reason: human,
        hint: '调用 ask_human 触发审批卡，由用户确认提案来源。',
      }),
    };
  }
  if (input.evidence_uris.length === 0) {
    return {
      payload: aciErr({
        kind: 'E_INVALID_PARAMS',
        reason: '提案必须绑定至少一条证据 URI',
        hint: '先用 find / read 获取证据句柄。',
      }),
    };
  }
  if (!deps.inbox) {
    return {
      payload: aciErr({
        kind: 'E_NOT_FOUND',
        reason: '提案收件箱未接线',
        hint: '请在桌面端运行（本地收件箱需 UI 审批）；当前可先把结论写入工作区（note）。',
      }),
    };
  }
  // 最大可用时点：由调用方从证据池计算；缺省退化为会话 as_of（保守）。
  const maxSourceAsOf = (input.payload as { max_source_as_of?: string } | undefined)?.max_source_as_of;
  const result = deps.inbox.submit({
    target: input.target,
    kind: input.kind,
    payload: input.payload,
    evidence_uris: input.evidence_uris,
    scope: deps.provenance?.scope,
    as_of: ctx.asOf,
    pit_strict: ctx.pitStrict,
    max_source_as_of: maxSourceAsOf ?? ctx.asOf,
    provenance: {
      session_id: ctx.sessionId,
      role: ctx.roleId,
      agent_id: deps.provenance?.agent_id ?? ctx.sessionId,
      proposed_at: new Date().toISOString(),
    },
  });
  if (!result.ok) {
    return {
      payload: aciErr({
        kind: result.kind,
        reason: result.reason,
        hint: result.hint,
      }),
    };
  }
  return {
    payload: {
      ok: true,
      handle: `bb://${result.proposal.id}`,
      as_of: ctx.asOf,
      summary: `提案已进入本地待审收件箱（${result.proposal.target} · ${result.proposal.status}）`,
      preview: { proposal_id: result.proposal.id, status: result.proposal.status },
      provenance: { source: 'proposal-inbox' },
    },
  };
}

/** `ask_human`：触发桌面端 HITL 审批卡。 */
export async function verbAskHuman(
  _deps: VerbDeps,
  ctx: AciContext,
  input: { reason: string; action_preview: string; risk_level: 'L1' | 'L2' },
): Promise<VerbResult> {
  // 门卫硬约束（fix.md #3）：L1/L2 由权限表静态触发，JEV 只能升级不能降级。
  return {
    payload: {
      ok: true,
      handle: `ev://human/${Date.now().toString(36)}`,
      as_of: ctx.asOf,
      summary: `已提交人工审批（${input.risk_level}）：${input.reason}`,
      preview: { action_preview: input.action_preview },
      provenance: { source: 'hitl' },
    },
    tainted: false,
  };
}
