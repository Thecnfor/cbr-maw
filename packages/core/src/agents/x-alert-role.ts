import crypto from 'node:crypto';
import type {
  Claim,
  EvidenceItem,
  RiskLevel,
  RoleId,
  RoleRiskCard,
  RoleStreamEvent,
  RunEvent,
  SubjectAction,
} from '@cbr-maw/contracts';
import { ToolLoopAgent, tool } from 'ai';
import { z } from 'zod';
import { toolLabel } from '../agent/chat-helpers.js';
import type { ModelSlot } from '../llm/provider-registry.js';
import type { SlotRouter } from '../llm/slot-router.js';
import type { PromptRegistry } from '../prompts/registry.js';
import type { SidecarSupervisor } from '../sidecar/supervisor.js';
import type { PermissionGate, RolePolicy } from './gate/permission-gate.js';
import type { PaperRunState } from './paper-graph.js';
import { ACTION_ZH, deriveRiskLevel } from './r2-r5-stages.js';
import { runKernelWithRetry, runLlmWithSlotFallback } from './resilient-runner.js';
import { consumeSteeringDirectives } from './steering-store.js';
import { emitTopologyPatch, stageEdge, stageNode, type TopologySink } from './topology-emitter.js';
import { formatRoleEvidenceSummary, runLlrAndHlr } from './x-alert-reflection.js';

export type SubjectRole = 'regulator' | 'institution' | 'investor';

/** 主体短名，用于事件、摘要等面向用户的文案；避免把 role id 直接上屏。 */
export const ROLE_ZH: Record<SubjectRole, string> = {
  regulator: '监管',
  institution: '机构',
  investor: '投资者',
};

const DEFAULT_ACTIONS: Record<SubjectRole, SubjectAction> = {
  regulator: 'Watch',
  institution: 'Hedge',
  investor: 'Hold',
};

const ROLE_PREFERRED_TOOLS: Record<SubjectRole, string[]> = {
  regulator: [
    'risk_measure',
    'systemic_risk',
    'dimension_dispersion',
    'capital_flow',
    'scenario',
    'forecast',
  ],
  institution: ['risk_measure', 'funding_cost', 'capital_flow', 'scenario', 'forecast'],
  investor: ['risk_measure', 'systemic_risk', 'capital_linkage', 'capital_flow', 'scenario', 'forecast'],
};

const ROLE_MI_FOCUS: Record<SubjectRole, string> = {
  regulator: '宏观审慎指标、跨境资本异常流动与系统性风险传染',
  institution: '汇率波动、离岸融资成本、企业债务违约与流动性冲击',
  investor: '资产价格联动、市场情绪、尾部风险与资本流出压力',
};

export interface XAlertRoleDeps {
  kernel: SidecarSupervisor;
  router: SlotRouter;
  gate: PermissionGate;
  registry: PromptRegistry;
  rolesConfig: { roles: Record<string, RolePolicy>; orchestration: Record<string, number> };
  trajectory?: import('../evaluation/trajectory.js').TrajectoryRecorder;
  emit: (
    onEvent: ((ev: RunEvent) => void) | undefined,
    runId: string,
    stage: RunEvent['stage'],
    kind: RunEvent['kind'],
    message: string,
    role?: RoleId,
    detail?: Record<string, unknown>,
  ) => void;
  assertNotAborted: (state: PaperRunState) => void;
  onTopology?: TopologySink;
}

export interface XAlertRoleResult {
  card: RoleRiskCard;
  evidence: EvidenceItem[];
  permissionViolations: number;
  llrSummary?: string;
  hlrSummary?: string;
}

function roleVars(policy: RolePolicy): Record<string, string> {
  const list = (v: unknown) => (Array.isArray(v) ? v.join('、') : String(v ?? ''));
  return {
    objective: String(policy.display_name ? `${policy.display_name}：` : '') + list(policy.tool_permissions),
    focus: Array.isArray((policy as unknown as { focus?: string[] }).focus)
      ? ((policy as unknown as { focus?: string[] }).focus as string[]).join('、')
      : '',
    info_permissions: list(policy.info_permissions),
    tool_permissions: list(policy.tool_permissions),
    thresholds: JSON.stringify(policy.thresholds ?? {}),
    decision_loss_weights: JSON.stringify(policy.decision_loss_weights ?? {}),
    forbidden_actions: '',
    output_style: '',
  };
}

function primarySlotFor(role: SubjectRole): ModelSlot {
  if (role === 'regulator') return 'long_context_causal';
  if (role === 'institution') return 'strict_tool_call';
  return 'multimodal_fast';
}

export async function runXAlertRole(
  deps: XAlertRoleDeps,
  state: PaperRunState,
  role: SubjectRole,
): Promise<XAlertRoleResult> {
  const { runId, asOf, onEvent, mode, flags, cfsiValue, cfsiPercentile } = state;
  const policy = deps.rolesConfig.roles[role] ?? deps.rolesConfig.roles.financing;
  const nodeId = `R0_${role}`;
  const roleStarted = Date.now();
  const baseEvidence = [...state.evidencePool.values()];
  const roleEvidence: EvidenceItem[] = [...baseEvidence];
  const rolePool = new Map(baseEvidence.map((item) => [item.evidence_id, item]));
  let toolCallsCount = 0;
  let permissionViolations = 0;
  let tokensUsed = 0;
  const toolMemo = new Map<string, Record<string, unknown>>();

  const pushNode = (
    status: 'running' | 'retrying' | 'done' | 'failed',
    subtitle?: string,
    retryAttempt?: number,
  ) => {
    emitTopologyPatch(
      deps.onTopology,
      runId,
      [
        stageNode(nodeId, 'R0', 'agent', policy.display_name, status, {
          role,
          subtitle,
          retry_attempt: retryAttempt,
          metrics: { evidence_count: roleEvidence.length, tokens: tokensUsed },
        }),
      ],
      [stageEdge('SUP', nodeId, 'dispatch')],
    );
  };

  pushNode('running', '启动自主分析');

  // 0. 检查是否有实时人工引导指令
  const steerings = state.threadId ? consumeSteeringDirectives(state.threadId, { role, nodeId }) : [];
  const steeringText =
    steerings.length > 0
      ? `\n[人工实时引导指令]\n${steerings.map((s) => `- ${s.instruction}`).join('\n')}`
      : '';
  if (steerings.length > 0) {
    emitTopologyPatch(
      deps.onTopology,
      runId,
      [],
      [stageEdge('SUP', nodeId, 'steering', { label: '人工引导', animated: true })],
    );
    deps.emit(
      onEvent,
      runId,
      'R0',
      'verdict',
      `${policy.display_name} 吸收人工引导：${steerings[0].instruction}`,
      role,
    );
  }

  // 1. ① 感知模块：分主体差异化 MI 检索（受 enable_mi_memory 控制）
  const miNotes: string[] = [];
  if (flags.enable_mi_memory && !flags.weak_evidence) {
    const miSubId = `MI_${role}`;
    emitTopologyPatch(
      deps.onTopology,
      runId,
      [
        stageNode(miSubId, 'MI', 'mi', `${policy.display_name}·情报检索`, 'running', {
          parent_id: nodeId,
          role,
        }),
      ],
      [],
    );
    try {
      const mem = await runKernelWithRetry(
        () =>
          deps.kernel.request<{ hits?: Array<{ title?: string; text?: string; summary?: string }> }>(
            'memory.search',
            {
              query: `${ROLE_MI_FOCUS[role]} ${asOf.slice(0, 10)}`,
              as_of: asOf,
              top_k: 3,
            },
          ),
        { signal: state.abortSignal },
      );
      for (const h of mem?.hits ?? []) {
        const snippet = h.summary ?? h.text ?? h.title;
        if (snippet) miNotes.push(snippet.slice(0, 160));
      }
      emitTopologyPatch(deps.onTopology, runId, [
        stageNode(miSubId, 'MI', 'mi', `${policy.display_name}·情报检索`, 'done', {
          parent_id: nodeId,
          role,
          subtitle: `${miNotes.length} 条相似历史`,
        }),
      ]);
    } catch {
      emitTopologyPatch(deps.onTopology, runId, [
        stageNode(miSubId, 'MI', 'mi', `${policy.display_name}·情报检索`, 'failed', {
          parent_id: nodeId,
          role,
        }),
      ]);
    }
  }

  // 工具执行封装（统一走 PermissionGate + p-retry + 拓扑子节点发射）
  const invokeDomainTool = async (toolName: string, extraParams: Record<string, unknown> = {}) => {
    deps.assertNotAborted(state);
    const perm = deps.gate.canInvokeTool(mode === 'single' ? 'single' : role, toolName);
    if (!perm.allowed) {
      permissionViolations++;
      deps.emit(onEvent, runId, 'R0', 'permission_denied', perm.reason ?? '越权拦截', role);
      return { error: perm.reason ?? 'permission_denied' };
    }

    const toolNodeId = `tool_${role}_${toolName}`;
    const toolNameZh = toolLabel(toolName);
    deps.emit(onEvent, runId, 'R0', 'tool_call', `${policy.display_name} 调用 ${toolNameZh}`, role, {
      tool: toolNameZh,
    });
    emitTopologyPatch(deps.onTopology, runId, [
      stageNode(toolNodeId, 'R0', 'tool', toolNameZh, 'running', { parent_id: nodeId, role }),
    ]);

    try {
      const params =
        toolName === 'knowledge_search'
          ? { query: `跨境金融风险 ${policy.display_name}`, top_k: 3, as_of: asOf, ...extraParams }
          : { as_of: asOf, ...extraParams };
      const inv = await runKernelWithRetry(
        () =>
          deps.kernel.request<{
            evidence?: Omit<EvidenceItem, 'kind'> & {
              data?: {
                results?: Array<{
                  chunk_id: string;
                  text: string;
                  title?: string;
                  source_id?: string;
                  published_at?: string;
                  locator?: string;
                }>;
              };
            };
          }>('tools.invoke', {
            tool: toolName,
            params,
            idempotency_key: `${runId}_${role}_${toolName}`,
          }),
        {
          signal: state.abortSignal,
          notify: {
            onRetry: (info) => {
              emitTopologyPatch(deps.onTopology, runId, [
                stageNode(toolNodeId, 'R0', 'tool', toolNameZh, 'retrying', {
                  parent_id: nodeId,
                  role,
                  retry_attempt: info.attempt,
                  subtitle: `重试 ${info.attempt}/${info.maxAttempts}`,
                }),
              ]);
            },
          },
        },
      );
      toolCallsCount++;
      const kbResults = inv?.evidence?.data?.results;
      if (toolName === 'knowledge_search' && Array.isArray(kbResults)) {
        for (const h of kbResults) {
          const kbId = h.chunk_id || `ev_kb_${crypto.randomBytes(3).toString('hex')}`;
          const item: EvidenceItem = {
            evidence_id: kbId,
            kind: 'kb',
            as_of: asOf,
            title: h.title ?? '知识库文献片段',
            source: h.source_id ?? 'knowledge_base',
            published_at: h.published_at ?? asOf,
            locator: h.locator ?? kbId,
            excerpt: h.text,
          };
          rolePool.set(kbId, item);
          roleEvidence.push(item);
        }
        emitTopologyPatch(deps.onTopology, runId, [
          stageNode(toolNodeId, 'R0', 'tool', toolName, 'done', {
            parent_id: nodeId,
            role,
            subtitle: `${kbResults.length} 条文献`,
          }),
        ]);
        return { ok: true, count: kbResults.length };
      }

      if (inv?.evidence) {
        const item: EvidenceItem = { ...inv.evidence, kind: 'tool' };
        rolePool.set(item.evidence_id, item);
        roleEvidence.push(item);
        emitTopologyPatch(deps.onTopology, runId, [
          stageNode(toolNodeId, 'R0', 'tool', toolName, 'done', {
            parent_id: nodeId,
            role,
            subtitle: typeof item.value === 'number' ? `${item.value} ${item.unit ?? ''}`.trim() : '已取证',
          }),
        ]);
        const out = { ok: true, evidence_id: item.evidence_id, value: item.value, unit: item.unit };
        toolMemo.set(`${toolName}:${JSON.stringify(extraParams ?? {})}`, out);
        return out;
      }
      emitTopologyPatch(deps.onTopology, runId, [
        stageNode(toolNodeId, 'R0', 'tool', toolName, 'done', { parent_id: nodeId, role }),
      ]);
      return { ok: true };
    } catch (err) {
      emitTopologyPatch(deps.onTopology, runId, [
        stageNode(toolNodeId, 'R0', 'tool', toolName, 'failed', {
          parent_id: nodeId,
          role,
          subtitle: err instanceof Error ? err.message.slice(0, 32) : '失败',
        }),
      ]);
      return { error: err instanceof Error ? err.message : String(err) };
    }
  };

  // 2. 取证阶段：autonomous/guided 使用 ToolLoopAgent 自主选工具；strict_paper 或测试夹具走确定性工具序列
  const permitted = new Set(policy.tool_permissions ?? []);
  const canUseToolLoop =
    !flags.weak_evidence &&
    flags.autonomy !== 'strict_paper' &&
    typeof (deps.router as unknown as { resolveLanguageModel?: unknown }).resolveLanguageModel === 'function';

  if (canUseToolLoop) {
    try {
      const { model } = await deps.router.resolveLanguageModel(primarySlotFor(role));
      const allowedList = (ROLE_PREFERRED_TOOLS[role] ?? [])
        .filter((t) => permitted.has(t))
        .concat(permitted.has('knowledge_search') ? ['knowledge_search'] : []);
      const toolset = Object.fromEntries(
        allowedList.map((name) => [
          name,
          tool({
            description: `调用跨境金融内核工具 ${name}（受 PermissionGate 与 as_of=${asOf.slice(0, 10)} 约束）`,
            inputSchema: z.object({ query: z.string().optional(), horizon: z.number().optional() }),
            execute: async (args) => invokeDomainTool(name, args),
          }),
        ]),
      );

      const agent = new ToolLoopAgent({
        id: `xalert_${runId}_${role}`,
        model,
        instructions: `你是${policy.display_name}智能体，关注：${ROLE_MI_FOCUS[role]}。请自主选择必要工具取证后给出简短取证总结（不要编造数值）。${steeringText}`,
        tools: toolset,
        maxRetries: 0,
      });

      const loopRes = await runLlmWithSlotFallback(
        primarySlotFor(role),
        flags.lock_models,
        async () =>
          agent.generate({
            prompt: `时点 ${asOf.slice(0, 10)}，CFSI=${cfsiValue ?? '缺失'}，请自主取证。`,
            abortSignal: state.abortSignal,
          }),
        {
          signal: state.abortSignal,
          maxAttempts: 2,
          notify: {
            onRetry: (info) =>
              pushNode('retrying', `自主取证重试 ${info.attempt}/${info.maxAttempts}`, info.attempt),
          },
        },
      );
      tokensUsed += loopRes.result.usage?.totalTokens ?? 0;
    } catch {
      // 模型不支持 tool-calling 或运行受限，由下方保底取证接管
    }
    if (toolCallsCount === 0) {
      const fallbackTools = (ROLE_PREFERRED_TOOLS[role] ?? [])
        .filter((t) => permitted.has(t))
        .slice(0, 4)
        .concat(permitted.has('knowledge_search') ? ['knowledge_search'] : []);
      for (const t of fallbackTools) await invokeDomainTool(t);
    }
  } else if (!flags.weak_evidence) {
    const toolsToRun = (ROLE_PREFERRED_TOOLS[role] ?? [])
      .filter((t) => permitted.has(t))
      .slice(0, 4)
      .concat(permitted.has('knowledge_search') ? ['knowledge_search'] : []);
    for (const toolName of toolsToRun) {
      await invokeDomainTool(toolName);
    }
  }

  // 3. ③ 浅层反思 (LLR) 与 深层反思 (HLR)：按 signal > tool > kb 优先级富化证据包
  const evidenceSummary = formatRoleEvidenceSummary(roleEvidence);

  const reflection = await runLlrAndHlr({
    router: deps.router,
    kernel: deps.kernel,
    state,
    role,
    policy,
    nodeId,
    miNotes,
    roleEvidence,
    onTopology: deps.onTopology,
    emit: deps.emit,
  });
  tokensUsed += reflection.tokensUsed;
  const { llrSummary, hlrSummary } = reflection;

  // 4. ④ 决策制定：结构化生成 RoleRiskCard（受三级韧性 L1 保护）
  const rolePromptId = role === 'institution' ? 'r0_institution' : `r0_${role}`;
  const roleSystemPrompt = deps.registry.compose(rolePromptId, roleVars(policy));
  const userPrompt = [
    `分析时点 as_of: ${asOf}`,
    `CFSI压力指数: ${cfsiValue ?? '缺失'}`,
    miNotes.length > 0 ? `差异化情报摘要:\n${miNotes.join('\n')}` : '',
    llrSummary ? `浅层反思(LLR): ${llrSummary}` : '',
    hlrSummary ? `深层反思(HLR): ${hlrSummary}` : '',
    steeringText,
    `可用证据包:\n${evidenceSummary || '（当前无可用证据，请如实写入 limitations，不要编造数字）'}`,
    '请严格按 JSON schema 输出你的研判结论，并给出 recommended_action。',
  ]
    .filter(Boolean)
    .join('\n\n');

  const { result: res } = await runLlmWithSlotFallback(
    primarySlotFor(role),
    flags.lock_models,
    (slot) =>
      deps.router.generateJsonStream({
        slot,
        system: roleSystemPrompt,
        user: userPrompt,
        abortSignal: state.abortSignal,
        onFieldDelta: ({ field, delta }) => {
          state.onRoleStream?.({
            run_id: runId,
            stage: 'R0',
            role,
            field,
            delta,
            ts: new Date().toISOString(),
          } satisfies RoleStreamEvent);
        },
      }),
    {
      signal: state.abortSignal,
      maxAttempts: 3,
      notify: {
        onRetry: (info) => {
          pushNode('retrying', `决策重试 ${info.attempt}/${info.maxAttempts}`, info.attempt);
        },
        onFallbackSlot: (from, to) => {
          deps.emit(
            onEvent,
            runId,
            'R0',
            'verdict',
            `${policy.display_name} 槽位 ${from} 降级至 ${to}`,
            role,
          );
        },
      },
    },
  );

  deps.trajectory?.record(
    'llm',
    { slot: primarySlotFor(role), system: roleSystemPrompt, user: userPrompt },
    res.json,
  );
  const llmOut = res.json;
  tokensUsed += res.promptTokens + res.completionTokens;
  deps.assertNotAborted(state);

  const rawClaims = Array.isArray(llmOut.claims) ? (llmOut.claims as Array<Record<string, unknown>>) : [];
  const acceptedClaims: Claim[] = [];
  let rejectedCount = 0;

  for (let i = 0; i < rawClaims.length; i++) {
    const rc = rawClaims[i];
    const evIds = Array.isArray(rc.evidence_ids) ? rc.evidence_ids.map(String) : [];
    const validIds = evIds.filter((id) => rolePool.has(id));
    if (validIds.length === 0) {
      rejectedCount++;
      deps.emit(
        onEvent,
        runId,
        'R0',
        'claim_rejected',
        `${policy.display_name} 1 条无证据草稿主张被拒`,
        role,
      );
      continue;
    }

    const claimType = rc.claim_type === 'numeric' || rc.claim_type === 'text' ? rc.claim_type : 'directional';
    let finalVal = typeof rc.value === 'number' ? rc.value : null;
    let finalUnit = typeof rc.unit === 'string' ? rc.unit : null;

    if (claimType === 'numeric') {
      const toolEv = validIds
        .map((id) => rolePool.get(id))
        .find((e) => e?.kind === 'tool' && typeof e.value === 'number');
      if (!toolEv) {
        rejectedCount++;
        deps.emit(
          onEvent,
          runId,
          'R0',
          'claim_rejected',
          `${policy.display_name} 数值主张未绑定工具证据，已拒绝`,
          role,
        );
        continue;
      }
      finalVal = toolEv.value ?? null;
      finalUnit = toolEv.unit ?? finalUnit;
    }

    acceptedClaims.push({
      claim_id: `${role}_c${i + 1}`,
      role,
      claim_type: claimType,
      subject: String(rc.subject ?? '风险指标'),
      text: String(rc.text ?? ''),
      value: finalVal,
      unit: finalUnit,
      direction: (rc.direction as Claim['direction']) ?? null,
      evidence_ids: validIds,
      confidence: 0,
      status: 'verified',
    });
  }

  const allowedActions = policy.discrete_actions ?? [DEFAULT_ACTIONS[role]];
  const rawAction = String(llmOut.recommended_action ?? DEFAULT_ACTIONS[role]) as SubjectAction;
  const action = allowedActions.includes(rawAction) ? rawAction : DEFAULT_ACTIONS[role];
  const riskLevel = (
    ['low', 'medium', 'high', 'critical'].includes(String(llmOut.risk_level_assessment))
      ? llmOut.risk_level_assessment
      : deriveRiskLevel(cfsiPercentile)
  ) as RiskLevel;

  pushNode('done', `${ACTION_ZH[action] ?? action} · ${acceptedClaims.length} 主张`);

  return {
    permissionViolations,
    evidence: roleEvidence.filter((item) => !baseEvidence.some((b) => b.evidence_id === item.evidence_id)),
    llrSummary,
    hlrSummary,
    card: {
      role,
      display_name: policy.display_name,
      horizon_days: policy.horizon_days,
      risk_level: riskLevel,
      recommended_action: action,
      action_label_zh: ACTION_ZH[action] ?? action,
      action_rationale: String(
        llmOut.decision_loss_comment ??
          llmOut.recommendation ??
          llmOut.action_rationale ??
          llmOut.headline ??
          '基于当前时点可核验证据判定',
      ),
      headline: String(llmOut.headline ?? `${policy.display_name}完成时点研判`),
      claims: acceptedClaims,
      draft_claims_total: rawClaims.length,
      draft_claims_rejected: rejectedCount,
      tool_calls_count: toolCallsCount,
      tokens_used: tokensUsed,
      latency_ms: Date.now() - roleStarted,
      degraded: false,
    },
  };
}
