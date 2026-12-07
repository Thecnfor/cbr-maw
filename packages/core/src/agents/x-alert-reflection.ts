import type { EvidenceItem, RoleId, RunEvent } from '@cbr-maw/contracts';
import { recordReflectionMemory } from '../collab/reflection-memory.js';
import type { SlotRouter } from '../llm/slot-router.js';
import type { SidecarSupervisor } from '../sidecar/supervisor.js';
import type { RolePolicy } from './gate/permission-gate.js';
import type { PaperRunState } from './paper-state.js';
import { runLlmWithSlotFallback } from './resilient-runner.js';
import { emitTopologyPatch, stageNode, type TopologySink } from './topology-emitter.js';
import type { SubjectRole } from './x-alert-role.js';

export function formatRoleEvidenceSummary(roleEvidence: EvidenceItem[]): string {
  const priorityOrder: Record<string, number> = { signal: 0, tool: 1, kb: 2 };
  const ordered = [...roleEvidence].sort(
    (a, b) => (priorityOrder[a.kind] ?? 3) - (priorityOrder[b.kind] ?? 3),
  );
  return ordered
    .map((e) => {
      if (e.kind === 'tool') {
        const detail = (e as unknown as { data?: unknown }).data
          ? ` | 明细=${JSON.stringify((e as unknown as { data?: unknown }).data).slice(0, 280)}`
          : '';
        return `[${e.evidence_id}] 工具=${e.tool}, 数值=${e.value ?? 'N/A'} ${e.unit ?? ''}, as_of=${e.as_of}${detail}`;
      }
      const pub = (e as unknown as { published_at?: string }).published_at ?? e.as_of;
      return `[${e.evidence_id}] 来源=${e.source ?? e.kind} (${pub}), 摘要=${(e.excerpt ?? e.title ?? '').slice(0, 360)}`;
    })
    .join('\n');
}

export async function runLlrAndHlr(opts: {
  router: SlotRouter;
  kernel?: SidecarSupervisor;
  state: PaperRunState;
  role: SubjectRole;
  policy: RolePolicy;
  nodeId: string;
  miNotes: string[];
  roleEvidence: EvidenceItem[];
  onTopology?: TopologySink;
  emit?: (
    onEvent: ((ev: RunEvent) => void) | undefined,
    runId: string,
    stage: RunEvent['stage'],
    kind: RunEvent['kind'],
    message: string,
    role?: RoleId,
  ) => void;
}): Promise<{ llrSummary?: string; hlrSummary?: string; tokensUsed: number }> {
  const { router, state, role, policy, nodeId, miNotes, roleEvidence, onTopology } = opts;
  const { runId, asOf, flags, cfsiValue } = state;
  let tokensUsed = 0;
  let llrSummary: string | undefined;
  let hlrSummary: string | undefined;

  const evidenceSummary = roleEvidence
    .map((e) =>
      e.kind === 'tool'
        ? `[${e.evidence_id}] 工具=${e.tool}, 数值=${e.value ?? 'N/A'} ${e.unit ?? ''}, as_of=${e.as_of}`
        : `[${e.evidence_id}] 来源=${e.source ?? e.kind}, 摘要=${(e.excerpt ?? e.title ?? '').slice(0, 360)}`,
    )
    .join('\n');

  if (flags.enable_llr_reflection) {
    const llrId = `LLR_${role}`;
    emitTopologyPatch(onTopology, runId, [
      stageNode(llrId, 'R0', 'llr', `${policy.display_name}·浅层反思`, 'running', {
        parent_id: nodeId,
        role,
      }),
    ]);
    try {
      const { result } = await runLlmWithSlotFallback(
        'reflection',
        flags.lock_models,
        (slot) =>
          router.generateJsonStream({
            slot,
            system: `你是${policy.display_name}浅层反思模块(LLR)。请对短/中/长期风险变动进行归因，输出 JSON: { "reasoning": string, "horizon_trend": string }。`,
            user: `时点 ${asOf}，CFSI=${cfsiValue ?? '缺失'}\n历史相似情报:\n${miNotes.join('\n') || '无'}\n当前证据:\n${evidenceSummary || '无'}`,
            abortSignal: state.abortSignal,
          }),
        { signal: state.abortSignal, maxAttempts: 2 },
      );
      tokensUsed += result.promptTokens + result.completionTokens;
      llrSummary = String(result.json.reasoning ?? result.json.action_rationale ?? '').slice(0, 300);
      emitTopologyPatch(onTopology, runId, [
        stageNode(llrId, 'R0', 'llr', `${policy.display_name}·浅层反思`, 'done', {
          parent_id: nodeId,
          role,
          subtitle: llrSummary ? llrSummary.slice(0, 24) : '完成归因',
        }),
      ]);
    } catch {
      emitTopologyPatch(onTopology, runId, [
        stageNode(llrId, 'R0', 'llr', `${policy.display_name}·浅层反思`, 'failed', {
          parent_id: nodeId,
          role,
        }),
      ]);
    }
  }

  if (flags.enable_hlr_reflection) {
    const hlrId = `HLR_${role}`;
    emitTopologyPatch(onTopology, runId, [
      stageNode(hlrId, 'R0', 'hlr', `${policy.display_name}·深层反思`, 'running', {
        parent_id: nodeId,
        role,
      }),
    ]);
    try {
      const { result } = await runLlmWithSlotFallback(
        'reflection',
        flags.lock_models,
        (slot) =>
          router.generateJsonStream({
            slot,
            system: `你是${policy.display_name}深层反思模块(HLR)。请复盘历史预警得失并提出策略改进，输出 JSON: { "improvement": string, "summary": string }。`,
            user: `时点 ${asOf}\n浅层反思:${llrSummary ?? '未开启'}\n历史情报:${miNotes.join('\n') || '无'}`,
            abortSignal: state.abortSignal,
          }),
        { signal: state.abortSignal, maxAttempts: 2 },
      );
      tokensUsed += result.promptTokens + result.completionTokens;
      hlrSummary = String(result.json.improvement ?? result.json.summary ?? result.json.headline ?? '').slice(
        0,
        300,
      );
      emitTopologyPatch(onTopology, runId, [
        stageNode(hlrId, 'R0', 'hlr', `${policy.display_name}·深层反思`, 'done', {
          parent_id: nodeId,
          role,
          subtitle: hlrSummary ? hlrSummary.slice(0, 24) : '完成复盘',
        }),
      ]);
    } catch {
      emitTopologyPatch(onTopology, runId, [
        stageNode(hlrId, 'R0', 'hlr', `${policy.display_name}·深层反思`, 'failed', {
          parent_id: nodeId,
          role,
        }),
      ]);
    }
  }

  if (opts.kernel && (llrSummary || hlrSummary)) {
    await recordReflectionMemory(opts.kernel, {
      sessionId: runId,
      runId,
      role,
      asOf,
      pitStrict: flags.autonomy === 'strict_paper',
      llrSummary,
      hlrSummary,
      evidenceUris: roleEvidence.map((e) => `ev://${e.evidence_id}`),
    });
  }

  return { llrSummary, hlrSummary, tokensUsed };
}
