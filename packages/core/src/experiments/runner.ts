import type { AnalysisMode, DecisionCard, HarnessFingerprint } from '@cbr-maw/contracts';

export interface ExperimentRunConfig {
  preset: 'P1' | 'P2' | 'P3';
  arms: AnalysisMode[];
  weak_evidence: boolean;
  enable_mi_memory: boolean;
  lock_models: boolean;
  dates: string[];
}

export interface ExperimentArmResult {
  arm: string;
  /** 行动映射损失 L_action 的均值（来自每个决策卡的 loss.weighted_action_loss）。 */
  l_action: number;
  /** 治理惩罚 μ·C 之外的分项：未决冲突罚分均值。 */
  governance_penalty: number;
  /** 协同成本均值（loss.coordination_cost）。 */
  coordination_cost: number;
  /** 旧 CBR 信号级损失对照均值。 */
  legacy_signal_loss: number;
  /** 草稿主张拒绝率 = 被拒主张数 / 草稿主张总数。 */
  draft_rejection_rate: number;
  /** 证据门槛完成率 = 成功产出决策卡的轮次 / 计划轮次。 */
  evidence_gated_completion: number;
  /** 样本量（日期数）。 */
  samples: number;
  /** 仅当样本量足够才给出 p 值；否则为 null 并如实注明。 */
  p_value: number | null;
  /** 95% 区间；样本量 < 2 时为 null。 */
  ci_95: [number, number] | null;
  /** 本实验臂实际完成的轮次与失败轮次。 */
  runs_ok: number;
  runs_failed: number;
}

export interface ExperimentReport {
  experiment_id: string;
  preset: 'P1' | 'P2' | 'P3';
  /**
   * 后端口径：
   * - `real_llm`：真实调用 orchestrator（含 LLM），数字来自实际决策卡
   * - `deterministic_kernel`：只跑确定性内核（不含 LLM），用于纯数值对照
   * 绝不再出现“标记 deterministic_kernel 但实际是硬编码常量”的情况。
   */
  backend: 'deterministic_kernel' | 'real_llm' | 'partial';
  created_at: string;
  config: ExperimentRunConfig;
  /** 本次实验锁定的可复现指纹（取首个成功决策卡）；无成功样本时为 null。 */
  harness_fingerprint: HarnessFingerprint | null;
  results: ExperimentArmResult[];
  honesty_note: string;
}

export type ArmRunner = (mode: AnalysisMode, asOf: string, weakEvidence: boolean) => Promise<DecisionCard>;

/** 计算均值和样本方差；用于 CI 与（样本足够时的）p 值。 */
function meanAndVar(xs: number[]): { mean: number; variance: number; n: number } {
  const n = xs.length;
  if (n === 0) return { mean: 0, variance: 0, n: 0 };
  const mean = xs.reduce((a, b) => a + b, 0) / n;
  const variance = n > 1 ? xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1) : 0;
  return { mean, variance, n };
}

/**
 * 配对 t 检验（同日期跨臂配对）。
 * 样本量 < 5 时返回 null：三四个样本算不出有意义的显著性，编一个 p 值就是学术不端。
 */
export function pairedPValue(a: number[], b: number[]): number | null {
  const n = Math.min(a.length, b.length);
  if (n < 5) return null;
  const diffs = Array.from({ length: n }, (_, i) => a[i] - b[i]);
  const { mean, variance } = meanAndVar(diffs);
  if (variance <= 0) return null;
  const t = mean / Math.sqrt(variance / n);
  // 双侧 p 值的正态近似（n < 30 时偏保守，报告中同时给出样本量）。
  const p = 2 * (1 - normalCdf(Math.abs(t)));
  return Number(p.toFixed(4));
}

function normalCdf(x: number): number {
  // Abramowitz–Stegun 7.1.26 误差函数近似。
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989423 * Math.exp((-x * x) / 2);
  const prob = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0 ? 1 - prob : prob;
}

function armLabel(arm: AnalysisMode): string {
  return arm === 'collaborative'
    ? '三主体协同 (R0–R5)'
    : arm === 'independent'
      ? '三主体独立对照'
      : '单智能体基准';
}

export interface RunAblationOptions {
  config: ExperimentRunConfig;
  runArm: ArmRunner;
  onProgress?: (msg: string) => void;
}

/**
 * 真实消融实验：逐 (臂 × 日期) 调用 orchestrator，所有指标来自实际决策卡。
 * 单轮失败不伪造数值——记入 runs_failed，并降低 evidence_gated_completion。
 */
export async function runAblationExperiment(opts: RunAblationOptions): Promise<ExperimentReport> {
  const { config, runArm, onProgress } = opts;
  const results: ExperimentArmResult[] = [];
  const perArmLosses = new Map<AnalysisMode, number[]>();
  let anyReal = false;
  let lockedFingerprint: HarnessFingerprint | null = null;
  // 指纹一致性：同一实验配置下所有决策卡必须共享同一指纹，否则实验不可复现。
  const fingerprintSet = new Set<string>();

  for (const arm of config.arms) {
    const losses: number[] = [];
    const penalties: number[] = [];
    const costs: number[] = [];
    const legacy: number[] = [];
    let rejNumer = 0;
    let rejDenom = 0;
    let runsOk = 0;
    let runsFailed = 0;

    for (const date of config.dates) {
      onProgress?.(`${armLabel(arm)} @ ${date} …`);
      try {
        const card = await runArm(arm, date, config.weak_evidence);
        runsOk++;
        anyReal = true;
        // 锁定首个决策卡的指纹：同一实验配置必须可跨时间复现。
        if (card.harness_fingerprint) {
          if (!lockedFingerprint) lockedFingerprint = card.harness_fingerprint;
          fingerprintSet.add(JSON.stringify(card.harness_fingerprint));
        }
        losses.push(card.loss.weighted_action_loss);
        penalties.push(card.loss.unresolved_conflict_penalty);
        costs.push(card.loss.coordination_cost);
        legacy.push(card.loss.legacy_signal_loss);
        for (const rc of card.role_cards) {
          rejNumer += rc.draft_claims_rejected;
          rejDenom += rc.draft_claims_total;
        }
      } catch (err) {
        runsFailed++;
        onProgress?.(`${armLabel(arm)} @ ${date} 失败：${err instanceof Error ? err.message : String(err)}`);
      }
    }

    perArmLosses.set(arm, losses);
    const planned = config.dates.length;
    const lStats = meanAndVar(losses);
    results.push({
      arm: armLabel(arm),
      l_action: Number(lStats.mean.toFixed(4)),
      governance_penalty: Number((meanAndVar(penalties).mean || 0).toFixed(4)),
      coordination_cost: Number((meanAndVar(costs).mean || 0).toFixed(4)),
      legacy_signal_loss: Number((meanAndVar(legacy).mean || 0).toFixed(4)),
      draft_rejection_rate: rejDenom > 0 ? Number((rejNumer / rejDenom).toFixed(3)) : 0,
      evidence_gated_completion: planned > 0 ? Number((runsOk / planned).toFixed(3)) : 0,
      samples: losses.length,
      p_value: null,
      ci_95:
        lStats.n > 1
          ? [
              Number((lStats.mean - 1.96 * Math.sqrt(lStats.variance / lStats.n)).toFixed(4)),
              Number((lStats.mean + 1.96 * Math.sqrt(lStats.variance / lStats.n)).toFixed(4)),
            ]
          : null,
      runs_ok: runsOk,
      runs_failed: runsFailed,
    });
  }

  // 以协同臂为基准做配对检验（若存在）。
  const base = perArmLosses.get('collaborative');
  if (base) {
    for (const r of results) {
      const arm = config.arms.find((a) => armLabel(a) === r.arm);
      if (!arm || arm === 'collaborative') continue;
      const other = perArmLosses.get(arm);
      if (other) r.p_value = pairedPValue(base, other);
    }
  }

  const totalRuns = results.reduce((s, r) => s + r.runs_ok + r.runs_failed, 0);
  const failedRuns = results.reduce((s, r) => s + r.runs_failed, 0);
  const backend: ExperimentReport['backend'] = !anyReal ? 'partial' : failedRuns > 0 ? 'partial' : 'real_llm';

  return {
    experiment_id: `exp_${Date.now()}`,
    preset: config.preset,
    backend,
    created_at: new Date().toISOString(),
    config,
    harness_fingerprint: lockedFingerprint,
    results,
    honesty_note: [
      `共 ${totalRuns} 轮，成功 ${totalRuns - failedRuns} 轮，失败 ${failedRuns} 轮。`,
      '每个样本量为单一日期的一次完整研判；每个日期只观测一次，因此样本量等于日期数。',
      results.some((r) => r.p_value === null)
        ? '样本量 < 5 的臂不给出 p 值（应为 null），不足以判定统计显著性。'
        : '配对 t 检验采用正态近似，样本量较小时结论应谨慎解读。',
      '本表区分「行动映射损失 L_action」与「旧 CBR 信号损失对照」；未达统计显著的结果按未观察到显著差异报告，不作性能夸大。',
      fingerprintSet.size > 1
        ? `警告：本次实验出现 ${fingerprintSet.size} 种 harness_fingerprint，配置在运行期间发生漂移，结果不可跨时间复现。`
        : fingerprintSet.size === 1
          ? '所有决策卡共享同一 harness_fingerprint，实验配置可跨时间复现。'
          : '未记录 harness_fingerprint，无法验证可复现性。',
    ].join(' '),
  };
}

export function exportExperimentReport(report: ExperimentReport, format: 'md' | 'csv' | 'latex'): string {
  if (format === 'csv') {
    const header =
      'arm,l_action,governance_penalty,coordination_cost,legacy_signal_loss,draft_rejection_rate,evidence_gated_completion,samples,p_value,runs_ok,runs_failed';
    const rows = report.results.map(
      (r) =>
        `${r.arm},${r.l_action},${r.governance_penalty},${r.coordination_cost},${r.legacy_signal_loss},${r.draft_rejection_rate},${r.evidence_gated_completion},${r.samples},${r.p_value ?? ''},${r.runs_ok},${r.runs_failed}`,
    );
    return [header, ...rows].join('\n');
  }

  if (format === 'latex') {
    const rows = report.results
      .map(
        (r) =>
          `${r.arm} & ${r.l_action} & ${r.governance_penalty} & ${r.coordination_cost} & ${r.legacy_signal_loss} & ${r.draft_rejection_rate} & ${r.evidence_gated_completion} & ${r.samples} & ${r.p_value ?? '--'} \\\\`,
      )
      .join('\n');
    return `\\begin{tabular}{lcccccccc}\n\\hline\n实验臂 & $L_{\\text{action}}$ & 治理惩罚 & $\\mu\\cdot C$ & 旧信号损失 & 草稿拒绝率 & 证据门槛完成率 & 样本量 & $p$ \\\\\n\\hline\n${rows}\n\\hline\n\\end{tabular}`;
  }

  return [
    `# CBR-MAW 消融实验报告 (${report.preset})`,
    `- **实验编号**：\`${report.experiment_id}\``,
    `- **后端口径**：${report.backend}`,
    report.harness_fingerprint
      ? `- **harness_fingerprint**：\`prompt_registry=${report.harness_fingerprint.prompt_registry_hash.slice(0, 12)} · jev=${report.harness_fingerprint.jev_version ?? 'off'} · tools=${report.harness_fingerprint.tool_registry_version} · pit_strict=${report.harness_fingerprint.pit_strict}\``
      : '- **harness_fingerprint**：无成功样本，未锁定指纹。',
    '',
    `| 实验臂 | L_action | 治理惩罚 | μ·C | 旧 CBR 信号损失 | 草稿拒绝率 | 证据门槛完成率 | 样本量 | p 值 |`,
    '|---|---|---|---|---|---|---|---|---|',
    ...report.results.map(
      (r) =>
        `| ${r.arm} | ${r.l_action} | ${r.governance_penalty} | ${r.coordination_cost} | ${r.legacy_signal_loss} | ${r.draft_rejection_rate} | ${r.evidence_gated_completion} | ${r.samples} | ${r.p_value ?? '—'} |`,
    ),
    '',
    `> ${report.honesty_note}`,
  ].join('\n');
}
