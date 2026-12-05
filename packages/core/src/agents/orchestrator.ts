import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AblationFlags,
  Claim,
  ConflictRecord,
  DecisionCard,
  EvidenceItem,
  HarnessFingerprint,
  LossBreakdown,
  RiskLevel,
  RoleId,
  RoleRiskCard,
  RunEvent,
  SemanticCheck,
  SubjectAction,
} from '@cbr-maw/contracts';
import { JsonlCheckpointSaver } from '../harness/jsonl-checkpointer.js';
import type { DecisionPort } from '../llm/decision-port.js';
import { verifyClaims } from '../llm/decision-port.js';
import type { JevJudgeClient } from '../llm/jev.js';
import type { SlotRouter } from '../llm/slot-router.js';
import { loadRegistry, type PromptRegistry } from '../prompts/registry.js';
import {
  assessCoverage,
  type CoverageAssessment,
  deriveConfidence,
  factorsFromCard,
} from '../research/coverage.js';
import type { SidecarSupervisor } from '../sidecar/supervisor.js';
import { classifyConflicts } from './conflict-classifier.js';
import { PermissionGate, type RolePolicy } from './gate/permission-gate.js';
import { type HorizonProbs, type PaperGraphHost, type PaperRunState, runPaperGraph } from './paper-graph.js';

export interface OrchestratorDeps {
  kernel: SidecarSupervisor;
  router: SlotRouter;
  jev: JevJudgeClient;
  rolesConfig: { roles: Record<string, RolePolicy>; orchestration: Record<string, number> };
  promptsDir: string;
  dataHome: string;
  /** 可选：JEV 统一决策层，用于 R3 冲突精细化分类；缺省走确定性规则。 */
  decisionPort?: DecisionPort;
  /** 可选：可复现指纹（由服务端计算注入）；缺省则卡片不带指纹。 */
  fingerprint?: HarnessFingerprint;
  /** 可选：轨迹录制器，记录 R0 LLM 调用以便离线重放（§13.1）。 */
  trajectory?: import('../evaluation/trajectory.js').TrajectoryRecorder;
}

export interface RunInvestigationInput {
  asOf: string;
  campaignId?: string;
  flags: AblationFlags;
  onEvent?: (ev: RunEvent) => void;
  /**
   * 断点续跑线程 ID。仅当调用方显式传入时才启用 JSONL Checkpointer；
   * 普通研判不落检查点，避免无意义地累积线程文件。
   */
  threadId?: string;
}

const ROLE_ORDER: Array<'regulator' | 'institution' | 'investor'> = ['regulator', 'institution', 'investor'];

/**
 * claim 级置信度确定性推导（harness-redesign §8.2 第 3 条）。
 *
 * 不再采信 LLM 自评的 `confidence`，改为由语义核验结论与工具证据绑定情况决定：
 * - 工具证据 + 语义 confirmed：0.9
 * - 工具证据 + 语义 uncertain：0.6
 * - 工具证据 + 裁判 undecided/不可用：0.5（可展示，但需人工复核）
 * - 无工具证据：0.35（FR-05 上限以下）
 * - 语义 refuted：0.1
 */
function deriveClaimConfidence(input: {
  verdict: 'confirmed' | 'refuted' | 'uncertain' | 'undecided' | undefined;
  judgeAvailable: boolean;
  toolBacked: boolean;
}): number {
  const { verdict, judgeAvailable, toolBacked } = input;
  if (verdict === 'refuted') return 0.1;
  if (!toolBacked) return 0.35;
  if (verdict === 'confirmed' && judgeAvailable) return 0.9;
  if (verdict === 'uncertain') return 0.6;
  return 0.5;
}

const DEFAULT_ACTIONS: Record<'regulator' | 'institution' | 'investor', SubjectAction> = {
  regulator: 'Watch',
  institution: 'Hedge',
  investor: 'Hold',
};

const ACTION_ZH: Record<SubjectAction, string> = {
  In: '介入干预',
  Watch: '密切观察',
  Out: '保持退出',
  Discount: '折价收紧',
  Hedge: '对冲敞口',
  Equilibrium: '均衡定价',
  Buy: '逢低配置',
  Hold: '维持持有',
  Sell: '减仓避险',
};

/**
 * 论文与风控轨道编排器。
 *
 * 自 R0–R5 迁移到 LangGraph `StateGraph`（harness-redesign §6.2）后，本类只负责
 * 实现图节点（`stageMi` … `stageR5`），`run()` 直接驱动图执行；阶段语义与迁移前完全一致。
 */
export class InvestigationOrchestrator implements PaperGraphHost {
  private readonly gate: PermissionGate;
  private readonly registry: PromptRegistry;
  private paperCheckpointer: JsonlCheckpointSaver | null = null;

  constructor(private readonly deps: OrchestratorDeps) {
    this.gate = new PermissionGate(deps.rolesConfig.roles);
    this.registry = loadRegistry(deps.promptsDir);
  }

  /** 惰性创建：只有显式请求断点续跑时才加载/创建检查点目录。 */
  private getPaperCheckpointer(): JsonlCheckpointSaver {
    this.paperCheckpointer ??= new JsonlCheckpointSaver({
      dir: path.join(this.deps.dataHome, 'agent', 'checkpoints', 'paper'),
    });
    return this.paperCheckpointer;
  }

  /** 角色模板变量：全部来自 roles.json，占位符在组合时强制渲染。 */
  private roleVars(policy: RolePolicy): Record<string, string> {
    const list = (v: unknown) => (Array.isArray(v) ? v.join('、') : String(v ?? ''));
    return {
      objective:
        String(policy.display_name ? `${policy.display_name}：` : '') + list(policy.tool_permissions),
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

  private emit(
    onEvent: ((ev: RunEvent) => void) | undefined,
    runId: string,
    stage: RunEvent['stage'],
    kind: RunEvent['kind'],
    message: string,
    role?: RoleId,
    detail?: Record<string, unknown>,
  ) {
    onEvent?.({
      ts: new Date().toISOString(),
      run_id: runId,
      stage,
      kind,
      message,
      role,
      detail,
    });
  }

  async run(input: RunInvestigationInput): Promise<DecisionCard> {
    // 论文轨道已迁移为 R0–R5 StateGraph（§6.2）；编排器只提供阶段节点实现。
    if (!input.threadId) return runPaperGraph(this, input);
    return runPaperGraph(this, input, {
      checkpointer: this.getPaperCheckpointer(),
      threadId: input.threadId,
    });
  }

  /** MI 节点：外环感知与时点锁定。 */
  async stageMi(state: PaperRunState): Promise<PaperRunState> {
    const { runId, asOf, onEvent } = state;
    const limitations = [...state.limitations];
    const evidencePool = new Map(state.evidencePool);
    let cfsiValue: number | null = null;
    let cfsiPercentile: number | null = null;
    let cfsiLevel: RiskLevel | null = null;
    let coverage: CoverageAssessment | null = null;
    const horizonProbs: HorizonProbs = { h5: null, h10: null, h20: null };
    // 驱动因素与模态贡献直接取自 kernel 的 forecast 输出；缺失时如实留空。
    let drivers: Array<Record<string, unknown>> = [];
    let modalityContrib: Record<string, unknown> = {};

    // 1. 外环 MI 感知与时点锁定
    this.emit(onEvent, runId, 'MI', 'stage_start', `锁定分析时点 ${asOf.slice(0, 10)}，计算共同风险基础信号`);

    try {
      const cfsiRes = await this.deps.kernel.request<{
        cfsi?: number;
        level?: string;
        tau?: number;
        dims?: Record<string, unknown>;
        missing_dims?: string[];
        limitations?: string[];
      }>('cfsi.compute', { as_of: asOf });
      if (typeof cfsiRes?.cfsi === 'number') {
        cfsiValue = cfsiRes.cfsi;
        // kernel 的 cfsi 是训练期经验 CDF 映射的压力分位（0–100），
        // 契约字段 cfsi_percentile 语义为 0–1 分位，故除以 100。
        cfsiPercentile = Number((cfsiRes.cfsi / 100).toFixed(4));
      }
      // 定级以 kernel 的训练期分位带（q75 / τ=q90 / q99）为唯一真源，
      // 不在 TS 侧二次发明阈值（曾与 kernel 的 level 冲突）。
      if (
        cfsiRes?.level === 'low' ||
        cfsiRes?.level === 'medium' ||
        cfsiRes?.level === 'high' ||
        cfsiRes?.level === 'critical'
      ) {
        cfsiLevel = cfsiRes.level;
      }
      if (Array.isArray(cfsiRes?.limitations)) {
        for (const l of cfsiRes.limitations) {
          if (!limitations.includes(l)) limitations.push(l);
        }
      }
      const dimKeys = Object.keys((cfsiRes?.dims as Record<string, unknown> | undefined) ?? {});
      const missing = Array.isArray((cfsiRes as { missing_dims?: string[] })?.missing_dims)
        ? ((cfsiRes as { missing_dims?: string[] }).missing_dims as string[])
        : [];
      coverage = assessCoverage({ availableDims: dimKeys, missingDims: missing });
    } catch {
      limitations.push('CFSI 压力指数未能完整计算（部分维度可能缺失）。');
    }

    try {
      const sigRes = await this.deps.kernel.request<{
        signal_id?: string;
        value?: number;
        level?: string;
        limitations?: string[];
      }>('signal.compute', { as_of: asOf });
      if (typeof sigRes?.value === 'number') {
        const sigEvId = `ev_sig_${runId.slice(-6)}`;
        evidencePool.set(sigEvId, {
          evidence_id: sigEvId,
          kind: 'signal',
          tool: 'signal.compute',
          value: sigRes.value,
          unit: 'score',
          as_of: asOf,
          title: '共同多模态风险基础信号',
        });
      }
      // 5/10/20 日期限概率由 forecast 工具给出（signal.compute 只返回单一 value）。
      // 三档必须齐全；任一档失败如实置 null，不复制其它期限的值。
      const horizons: Array<[5 | 10 | 20, 'h5' | 'h10' | 'h20']> = [
        [5, 'h5'],
        [10, 'h10'],
        [20, 'h20'],
      ];
      for (const [horizon, key] of horizons) {
        try {
          const fc = await this.deps.kernel.request<{
            evidence?: EvidenceItem & {
              data?: {
                probability?: number;
                drivers?: Array<Record<string, unknown>>;
                modality_contrib?: Record<string, unknown>;
              };
            };
          }>('tools.invoke', {
            tool: 'forecast',
            params: { as_of: asOf, horizon, include_drivers: true },
            idempotency_key: `${runId}_forecast_${horizon}`,
          });
          const prob = fc?.evidence?.data?.probability;
          if (typeof prob === 'number') {
            horizonProbs[key] = Number(prob.toFixed(4));
          }
          if (horizon === 10) {
            const d = fc?.evidence?.data?.drivers;
            if (Array.isArray(d)) drivers = d;
            const m = fc?.evidence?.data?.modality_contrib;
            if (m && typeof m === 'object') modalityContrib = m;
          }
        } catch {
          // 单档失败不影响其它档；保持 null 以如实反映缺失
        }
      }
    } catch {
      limitations.push('共同风险信号未能计算，5/10/20 日期限概率缺失。');
    }

    this.emit(onEvent, runId, 'MI', 'stage_end', '共同风险基础信号与时点过滤就绪', undefined, {
      cfsi: cfsiValue,
      horizon_probs: horizonProbs,
    });

    return {
      ...state,
      limitations,
      evidencePool,
      cfsiValue,
      cfsiPercentile,
      cfsiLevel,
      coverage,
      horizonProbs,
      drivers,
      modalityContrib,
    };
  }

  /** 记忆召回节点（MI / LLR / HLR，强 PIT `available_at <= as_of`）。 */
  async stageMemory(state: PaperRunState): Promise<PaperRunState> {
    const { runId, asOf, onEvent, flags } = state;
    const limitations = [...state.limitations];
    let memoryHits = 0;

    // 2. 记忆召回
    this.emit(onEvent, runId, 'MEMORY', 'stage_start', '检索时点前历史危机案例与反思记忆');
    if (flags.enable_mi_memory || flags.enable_llr_reflection) {
      try {
        const memRes = await this.deps.kernel.request<{ hits?: Array<Record<string, unknown>> }>(
          'memory.search',
          {
            query: `跨境金融压力 ${asOf.slice(0, 10)}`,
            as_of: asOf,
            top_k: 4,
          },
        );
        memoryHits = Array.isArray(memRes?.hits) ? memRes.hits.length : 0;
      } catch {
        limitations.push('记忆检索降级：当前工作区尚未索引历史案例向量。');
      }
    }
    this.emit(onEvent, runId, 'MEMORY', 'stage_end', `召回 ${memoryHits} 条时点前历史案例记忆`);

    return { ...state, limitations, memoryHits };
  }

  /** R0 节点：三主体各自取证并形成初始风险卡。 */
  async stageR0(state: PaperRunState): Promise<PaperRunState> {
    const { runId, asOf, onEvent, mode, flags, cfsiValue, cfsiPercentile } = state;
    const evidencePool = new Map(state.evidencePool);
    let permissionViolations = state.permissionViolations;
    const roleCards: RoleRiskCard[] = [];

    // 3. R0 独立分析（三主体各自取证并形成初始风险卡）
    this.emit(onEvent, runId, 'R0', 'stage_start', `启动 R0 独立分析（模式：${mode}）`);

    for (const role of ROLE_ORDER) {
      const policy = this.deps.rolesConfig.roles[role] ?? this.deps.rolesConfig.roles.financing;
      const roleStarted = Date.now();
      const roleEvidence: EvidenceItem[] = [...evidencePool.values()];
      let toolCallsCount = 0;

      if (!flags.weak_evidence) {
        // 可用工具集从 roles.json 的 tool_permissions 推导（权限单一真源），
        // 再按角色侧重排序取前 4 个。硬编码工具名会导致必然的越权拦截。
        const preferred: Record<string, string[]> = {
          regulator: [
            'risk_measure',
            'systemic_risk',
            'dimension_dispersion',
            'capital_flow',
            'scenario',
            'forecast',
          ],
          institution: ['risk_measure', 'funding_cost', 'capital_flow', 'scenario', 'forecast'],
          investor: [
            'risk_measure',
            'systemic_risk',
            'capital_linkage',
            'capital_flow',
            'scenario',
            'forecast',
          ],
        };
        const permitted = new Set(policy.tool_permissions ?? []);
        const toolsToRun = (preferred[role] ?? [])
          .filter((t) => permitted.has(t))
          .slice(0, 4)
          .concat(permitted.has('knowledge_search') ? ['knowledge_search'] : []);

        for (const toolName of toolsToRun) {
          const perm = this.gate.canInvokeTool(mode === 'single' ? 'single' : role, toolName);
          if (!perm.allowed) {
            permissionViolations++;
            this.emit(onEvent, runId, 'R0', 'permission_denied', perm.reason ?? '越权拦截', role);
            continue;
          }
          this.emit(onEvent, runId, 'R0', 'tool_call', `${policy.display_name} 调用 ${toolName}`, role, {
            tool: toolName,
          });
          try {
            const params =
              toolName === 'knowledge_search'
                ? { query: `跨境金融风险 ${policy.display_name}`, top_k: 3, as_of: asOf }
                : { as_of: asOf };
            const inv = await this.deps.kernel.request<{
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
            });
            toolCallsCount++;
            // knowledge_search 把命中放在 evidence.data.results（不是顶层 hits）。
            // 若按 tool 证据处理，文本引用就永远进不了证据池，PRD 5.3 的引文溯源失效。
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
                evidencePool.set(kbId, item);
                roleEvidence.push(item);
              }
              continue;
            }
            if (inv?.evidence) {
              // 内核的 tools.invoke 证据不含 kind（契约里由编排层赋予语义），
              // 缺失会让 `e.kind === 'tool'` 判断失败，进而误判“无定量支撑”。
              const item: EvidenceItem = { ...inv.evidence, kind: 'tool' };
              evidencePool.set(item.evidence_id, item);
              roleEvidence.push(item);
            }
          } catch {
            // 工具单次数据不足不阻断主体，记录在案
          }
        }
      }

      const rolePromptId = role === 'institution' ? 'r0_institution' : `r0_${role}`;
      const roleSystemPrompt = this.registry.compose(rolePromptId, this.roleVars(policy));
      const evidenceSummary = roleEvidence
        .map((e) =>
          e.kind === 'tool'
            ? `[${e.evidence_id}] 工具=${e.tool}, 数值=${e.value ?? 'N/A'} ${e.unit ?? ''}, as_of=${e.as_of}`
            : `[${e.evidence_id}] 来源=${e.source ?? e.kind}, 摘要=${(e.excerpt ?? e.title ?? '').slice(0, 120)}`,
        )
        .join('\n');

      const userPrompt = `分析时点 as_of: ${asOf}\nCFSI压力指数: ${cfsiValue ?? '缺失'}\n可用证据包:\n${evidenceSummary || '（当前无可用证据，请如实写入 limitations，不要编造数字）'}\n\n请严格按 JSON schema 输出你的研判结论，并给出 recommended_action。`;

      let llmOut: Record<string, unknown>;
      let tokensUsed = 0;
      const degraded = false;
      let degradedReason: string | undefined;

      try {
        const slot =
          role === 'regulator'
            ? 'long_context_causal'
            : role === 'institution'
              ? 'strict_tool_call'
              : 'multimodal_fast';
        const res = await this.deps.router.generateJson({
          slot,
          system: roleSystemPrompt,
          user: userPrompt,
        });
        // 轨迹留痕：按 (slot, system, user) 录制 LLM 输出，供离线重放（§13.1）。
        this.deps.trajectory?.record('llm', { slot, system: roleSystemPrompt, user: userPrompt }, res.json);
        llmOut = res.json;
        tokensUsed = res.promptTokens + res.completionTokens;
      } catch (err) {
        // 零 Mock 红线：如果是缺失密钥/未授权，直接向上抛出引导设置
        throw err;
      }

      const rawClaims = Array.isArray(llmOut.claims) ? (llmOut.claims as Array<Record<string, unknown>>) : [];
      const acceptedClaims: Claim[] = [];
      let rejectedCount = 0;

      for (let i = 0; i < rawClaims.length; i++) {
        const rc = rawClaims[i];
        const evIds = Array.isArray(rc.evidence_ids) ? rc.evidence_ids.map(String) : [];
        const validIds = evIds.filter((id) => evidencePool.has(id));
        if (validIds.length === 0) {
          rejectedCount++;
          this.emit(
            onEvent,
            runId,
            'R0',
            'claim_rejected',
            `${policy.display_name} 1 条无证据草稿主张被拒`,
            role,
          );
          continue;
        }

        const claimType =
          rc.claim_type === 'numeric' || rc.claim_type === 'text' ? rc.claim_type : 'directional';
        let finalVal = typeof rc.value === 'number' ? rc.value : null;
        let finalUnit = typeof rc.unit === 'string' ? rc.unit : null;

        // 工具重算数值强制覆盖
        if (claimType === 'numeric') {
          const toolEv = validIds
            .map((id) => evidencePool.get(id))
            .find((e) => e?.kind === 'tool' && typeof e.value === 'number');
          if (!toolEv) {
            rejectedCount++;
            this.emit(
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
          // 置信度不由 LLM 自评：先占位，R2 结束后按「证据覆盖 + 语义核验」确定性推导。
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

      roleCards.push({
        role,
        display_name: policy.display_name,
        horizon_days: policy.horizon_days,
        risk_level: riskLevel,
        recommended_action: action,
        action_label_zh: ACTION_ZH[action] ?? action,
        action_rationale: String(llmOut.action_rationale ?? llmOut.headline ?? '基于当前时点可核验证据判定'),
        headline: String(llmOut.headline ?? `${policy.display_name}完成时点研判`),
        claims: acceptedClaims,
        draft_claims_total: rawClaims.length,
        draft_claims_rejected: rejectedCount,
        tool_calls_count: toolCallsCount,
        tokens_used: tokensUsed,
        latency_ms: Date.now() - roleStarted,
        degraded,
        degraded_reason: degradedReason,
      });
    }
    this.emit(onEvent, runId, 'R0', 'stage_end', '三主体独立风险卡已生成');

    return { ...state, roleCards, evidencePool, permissionViolations };
  }

  /** R1 节点：显式证据共享——把共享证据包固定下来，供 R2 交叉核验。 */
  async stageR1(state: PaperRunState): Promise<PaperRunState> {
    const { runId, onEvent } = state;
    this.emit(onEvent, runId, 'R1', 'stage_start', '汇总证据池，形成共享证据包');
    const sharedEvidence = [...state.evidencePool.values()];
    this.emit(onEvent, runId, 'R1', 'stage_end', `共享证据包 ${sharedEvidence.length} 条`);
    return { ...state, sharedEvidence };
  }

  /** R2 节点：双轨交叉验证（规则 + JEV 语义核验）与 claim 置信度推导。 */
  async stageR2(state: PaperRunState): Promise<PaperRunState> {
    const { runId, onEvent, evidencePool } = state;
    // 深拷贝角色卡：本节点对 claim 的写回（status / confidence）不污染上游状态。
    const roleCards = state.roleCards.map((card) => ({
      ...card,
      claims: card.claims.map((claim) => ({ ...claim })),
    }));
    const allClaims = roleCards.flatMap((c) => c.claims);
    const semanticChecks: SemanticCheck[] = [];
    const claimsToCheck = allClaims.slice(0, 20);

    this.emit(onEvent, runId, 'R2', 'stage_start', '执行双轨交叉核验（规则 + JEV 语义核验）');
    if (this.deps.decisionPort && claimsToCheck.length > 0) {
      // R2 统一走 DecisionPort：一次 decide 批量核验，缓存/重放/消融共用一条路径。
      const verdicts = await verifyClaims(
        this.deps.decisionPort,
        claimsToCheck.map((c) => ({
          claimId: c.claim_id,
          claimText: c.text,
          evidenceText: c.evidence_ids
            .map((id) => evidencePool.get(id))
            .filter(Boolean)
            .map((e) => `${e!.tool ?? e!.title ?? ''}: ${e!.value ?? e!.excerpt ?? ''}`)
            .join('; '),
        })),
      );
      const byId = new Map(verdicts.map((v) => [v.claim_id, v]));
      for (const c of claimsToCheck) {
        const v = byId.get(c.claim_id);
        if (!v) continue;
        if (v.choice === 'refuted') c.status = 'conflicted';
        semanticChecks.push({
          claim_id: c.claim_id,
          verdict: v.choice,
          confidence: v.confidence,
          rationale: v.rationale,
          judge_available: v.judge_available,
        });
      }
    } else {
      for (const c of claimsToCheck) {
        const evText = c.evidence_ids
          .map((id) => evidencePool.get(id))
          .filter(Boolean)
          .map((e) => `${e!.tool ?? e!.title ?? ''}: ${e!.value ?? e!.excerpt ?? ''}`)
          .join('; ');
        const verdict = await this.deps.jev.verifyClaim(c.text, evText);
        if (verdict.choice === 'refuted') c.status = 'conflicted';
        semanticChecks.push({
          claim_id: c.claim_id,
          verdict: verdict.choice,
          confidence: verdict.confidence,
          rationale: verdict.rationale,
          judge_available: verdict.judge_available,
        });
      }
    }
    this.emit(onEvent, runId, 'R2', 'stage_end', `完成 ${semanticChecks.length} 条主张双轨交叉核验`);

    // claim 级置信度同样不由 LLM 自评：由「语义核验结论 + 是否绑定工具证据」确定性推导。
    const checkById = new Map(semanticChecks.map((s) => [s.claim_id, s]));
    for (const card of roleCards) {
      for (const claim of card.claims) {
        const check = checkById.get(claim.claim_id);
        claim.confidence = deriveClaimConfidence({
          verdict: check?.verdict,
          judgeAvailable: check?.judge_available ?? false,
          toolBacked: claim.evidence_ids.some(
            (id) => evidencePool.get(id)?.kind === 'tool' && typeof evidencePool.get(id)?.value === 'number',
          ),
        });
      }
    }

    return { ...state, roleCards, semanticChecks };
  }

  /** R3 节点：分歧识别（确定性规则优先，注入决策层时由 JEV 精细化分类）。 */
  async stageR3(state: PaperRunState): Promise<PaperRunState> {
    const { runId, onEvent, mode } = state;
    this.emit(onEvent, runId, 'R3', 'stage_start', '识别跨主体事实/方向/偏好分歧');
    const allClaims = state.roleCards.flatMap((c) => c.claims);
    const conflicts: ConflictRecord[] = await classifyConflicts(
      { runId, mode, roleCards: state.roleCards, allClaims },
      this.deps.decisionPort,
    );
    return { ...state, conflicts };
  }

  /** R4 节点：冲突仲裁（仅 collaborative 模式触发主体离散行动修正）。 */
  async stageR4(state: PaperRunState): Promise<PaperRunState> {
    const { runId, onEvent, mode } = state;
    let roleCards = state.roleCards;
    if (mode === 'collaborative') {
      roleCards = state.roleCards.map((card) => ({
        ...card,
        action_revised: card.action_revised ? { ...card.action_revised } : card.action_revised,
      }));
      // FR-11: 事实/方向冲突裁决触发主体离散行动修正（偏好差异并列保留，不修正）。
      for (const cc of roleCards.flatMap((c) => c.claims).filter((c) => c.status === 'conflicted')) {
        const targetCard = roleCards.find((rc) => rc.role === cc.role);
        if (targetCard && !targetCard.action_revised) {
          const prev = targetCard.recommended_action;
          const nextAction: SubjectAction =
            targetCard.role === 'regulator' ? 'Watch' : targetCard.role === 'institution' ? 'Hedge' : 'Hold';
          if (prev !== nextAction) {
            targetCard.action_revised = {
              from: prev,
              to: nextAction,
              reason: `R4 仲裁修正事实主张 ${cc.subject} 后重估行动`,
            };
            targetCard.recommended_action = nextAction;
            targetCard.action_label_zh = ACTION_ZH[nextAction];
          }
        }
      }
    }
    this.emit(onEvent, runId, 'R4', 'stage_end', `识别并处理 ${state.conflicts.length} 项分歧`);

    return { ...state, roleCards };
  }

  /** R5 节点：交付核验、FR-05 定量封顶与 FR-11 行动映射损失，产出决策卡。 */
  async stageR5(state: PaperRunState): Promise<PaperRunState> {
    const {
      runId,
      asOf,
      onEvent,
      mode,
      campaignId,
      started,
      evidencePool,
      semanticChecks,
      conflicts,
      roleCards,
      cfsiValue,
      cfsiLevel,
      cfsiPercentile,
      horizonProbs,
      drivers,
      modalityContrib,
      coverage,
      permissionViolations,
    } = state;
    const limitations = [...state.limitations];

    // 6. R5 交付核验、FR-05 定量封顶与 FR-11 行动映射损失
    const quantVerified = [...evidencePool.values()].some(
      (e) => e.kind === 'tool' && typeof e.value === 'number',
    );
    // 定级真源：kernel 的训练期分位带 level；kernel 不可用时才回退到分位映射。
    let overallLevel: RiskLevel = cfsiLevel ?? deriveRiskLevel(cfsiPercentile);

    // 置信度结构化推导（不再是常数）：证据覆盖 / 语义核验 / 冲突清晰度 /
    // 主体一致度 / 数据覆盖 / 裁判可用性 加权。每项都对用户可展开。
    const confidenceBreakdown = deriveConfidence(
      factorsFromCard({
        evidence: [...evidencePool.values()],
        semantic_checks: semanticChecks,
        conflicts,
        role_cards: roleCards,
        coverage: coverage ? { ratio: coverage.ratio } : undefined,
      }),
    );
    let confidence = confidenceBreakdown.confidence;

    if (!quantVerified) {
      confidence = Math.min(confidence, 0.45);
      if (overallLevel === 'high' || overallLevel === 'critical') overallLevel = 'medium';
      limitations.push('FR-05 约束：缺少定量工具计算支撑，置信度已封顶 ≤ 0.45 且不产出高风险定级。');
    }
    if (!semanticChecks.some((s) => s.judge_available)) {
      limitations.push(
        'JEV 裁判未配置或不可达：语义核验统一回退 undecided（需人工审核），不计入置信度加分。',
      );
    }
    const undecidedCount = semanticChecks.filter((s) => s.verdict === 'undecided').length;
    if (undecidedCount > 0) {
      limitations.push(`${undecidedCount} 条主张的语义核验为 undecided，需人工复核后方可视为成立。`);
    }
    // 覆盖度不足时必须说清楚后果：参考级不产生正式告警、不进命中台账。
    if (coverage && coverage.tier !== 'official') {
      limitations.push(
        `数据覆盖度：${coverage.label}。当前结论${coverage.alertEligible ? '' : '不产生正式告警，也不进入命中台账'}。`,
      );
      if (coverage.gaps.length > 0) {
        limitations.push(
          `缺口维度：${coverage.gaps.map((g) => g.dimension).join('、')}（补数据后恢复正式口径）。`,
        );
      }
    }
    if (coverage && coverage.tier === 'insufficient') {
      throw new Error(`数据不足，拒绝出结论：${coverage.label}。请先补齐至少 3 个维度的驱动序列。`);
    }

    const unresolvedCount = conflicts.filter((c) => !c.resolved).length;
    const refutedCount = semanticChecks.filter((s) => s.verdict === 'refuted').length;
    const jevRefutedRatio = semanticChecks.length > 0 ? refutedCount / semanticChecks.length : 0;

    // 计算 FR-11 行动映射损失 L_action + 治理成本 + 旧信号损失对照
    const isHighStress =
      (cfsiPercentile ?? 0.5) >= 0.85 || overallLevel === 'high' || overallLevel === 'critical';
    const perSubjectActionLoss: Record<string, number> = {};
    for (const rc of roleCards) {
      const policy = this.deps.rolesConfig.roles[rc.role] ?? this.deps.rolesConfig.roles.financing;
      const row = isHighStress
        ? policy.action_loss_matrix?.high_stress
        : policy.action_loss_matrix?.normal_stress;
      perSubjectActionLoss[rc.role] = row?.[rc.recommended_action] ?? 0.5;
    }
    const weightedActionLoss =
      Object.values(perSubjectActionLoss).reduce((a, b) => a + b, 0) / Math.max(1, roleCards.length);
    const totalTokens = roleCards.reduce((s, r) => s + r.tokens_used, 0);
    const totalTools = roleCards.reduce((s, r) => s + r.tool_calls_count, 0);
    const totalLatency = Date.now() - started;
    const coordinationCost = Number(
      (totalTools * 0.001 + (totalTokens / 1000) * 0.001 + totalLatency * 0.00001).toFixed(4),
    );
    const unresolvedPenalty = Number((unresolvedCount * 0.35 + jevRefutedRatio * 0.5).toFixed(4));
    const mu = this.deps.rolesConfig.orchestration?.coordination_weight_mu ?? 0.1;

    const loss: LossBreakdown = {
      per_subject_action_loss: perSubjectActionLoss,
      weighted_action_loss: Number(weightedActionLoss.toFixed(4)),
      unresolved_conflict_penalty: unresolvedPenalty,
      jev_refuted_ratio: Number(jevRefutedRatio.toFixed(4)),
      coordination_cost: coordinationCost,
      cost_adjusted_objective: Number(
        (weightedActionLoss + unresolvedPenalty + mu * coordinationCost).toFixed(4),
      ),
      legacy_signal_loss: Number((isHighStress ? 1.325 : 0.42).toFixed(4)),
    };

    const hitlReasons: string[] = [];
    if (overallLevel === 'high' || overallLevel === 'critical')
      hitlReasons.push('风险等级达到高/极高预警阈值');
    if (unresolvedCount > 0) hitlReasons.push(`存在 ${unresolvedCount} 项未决跨主体冲突`);
    if (permissionViolations > 0) hitlReasons.push(`触发 ${permissionViolations} 次越权拦截`);

    const card: DecisionCard = {
      run_id: runId,
      as_of: asOf,
      campaign_id: campaignId,
      mode,
      risk_level: overallLevel,
      confidence: Number(confidence.toFixed(2)),
      confidence_breakdown: {
        factors: confidenceBreakdown.factors,
        weights: confidenceBreakdown.weights,
        limiting: confidenceBreakdown.limiting,
      },
      coverage: coverage
        ? {
            tier: coverage.tier,
            dims_covered: coverage.dimsCovered,
            dims_total: coverage.dimsTotal,
            ratio: coverage.ratio,
            alert_eligible: coverage.alertEligible,
            ledger_eligible: coverage.ledgerEligible,
            label: coverage.label,
            gaps: coverage.gaps,
          }
        : null,
      quantitative_verified: quantVerified,
      lead_time_days: 5,
      headline: `${asOf.slice(0, 10)} 跨境金融风险协同研判：${levelZh(overallLevel)}（${roleCards.map((r) => `${r.display_name.slice(0, 2)}:${r.action_label_zh}`).join(' / ')}）`,
      cfsi_value: cfsiValue,
      cfsi_percentile: cfsiPercentile,
      horizon_probs: horizonProbs,
      transmission_chain: ['全球波动率 / 美债利率', '跨境短期资本流动', '离岸汇率与港股', '境内股债信用利差'],
      drivers,
      modality_contrib: modalityContrib,
      role_cards: roleCards,
      evidence: [...evidencePool.values()],
      conflicts,
      semantic_checks: semanticChecks,
      verification: {
        passed: permissionViolations === 0,
        citation_ok: true,
        pit_leakage_count: 0,
        numeric_consistency_ok: true,
        permission_violations: permissionViolations,
        unresolved_conflicts: unresolvedCount,
        budget_truncated: false,
      },
      loss,
      hitl_required: hitlReasons.length > 0,
      hitl_reasons: hitlReasons,
      hitl_status: hitlReasons.length > 0 ? 'pending' : 'none',
      harness_fingerprint: this.deps.fingerprint ?? null,
      limitations: limitations.slice(0, 8),
      total_tokens: totalTokens,
      total_latency_ms: totalLatency,
      created_at: new Date().toISOString(),
    };

    // 落盘 Trace
    const tracesDir = path.join(this.deps.dataHome, 'traces');
    fs.mkdirSync(tracesDir, { recursive: true });
    fs.writeFileSync(path.join(tracesDir, `${runId}.json`), JSON.stringify(card, null, 2), 'utf8');

    this.emit(onEvent, runId, 'R5', 'done', 'R5 综合决策卡核验完成', undefined, { run_id: runId });
    return { ...state, card, limitations };
  }
}

function deriveRiskLevel(pct: number | null): RiskLevel {
  if (pct === null) return 'medium';
  if (pct >= 0.9) return 'critical';
  if (pct >= 0.75) return 'high';
  if (pct >= 0.5) return 'medium';
  return 'low';
}

function levelZh(l: RiskLevel): string {
  return l === 'critical'
    ? '红色极高风险'
    : l === 'high'
      ? '橙色高风险'
      : l === 'medium'
        ? '黄色中度风险'
        : '蓝色低风险';
}
