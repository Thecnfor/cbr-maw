/**
 * 监控调度与成本闸门。
 *
 * 产品决策（已与业务方确认）：
 * - 双模触发：早间固定时钟 + 盘中新数据驱动。
 * - 两级闸门：新数据到达先跑确定性 `signal.compute`（约 1 秒、零 token）；
 *   只有当「等级跨档」或「分期限概率跨过一个 5 个百分点桶」才升级为完整 R0–R5
 *   （约 70 秒、约 1.4 万 token）。
 * - 三条硬护栏：冷却期、当日完整协同次数上限、当日 token 预算上限。
 *
 * 所有判定都是纯函数，便于单测与审计（"为什么这次没跑"必须可回答）。
 */

import type {
  MonitorConfig as SharedMonitorConfig,
  MonitorState as SharedMonitorState,
} from '@cbr-maw/contracts';

export type MonitorConfig = SharedMonitorConfig;
export type MonitorState = SharedMonitorState;

export const DEFAULT_MONITOR_CONFIG: MonitorConfig = {
  sweepAt: '08:00',
  intradayEnabled: true,
  cooldownMinutes: 60,
  maxFullRunsPerDay: 6,
  dailyTokenBudget: 300_000,
  sweepEnabled: true,
};

export const EMPTY_MONITOR_STATE: MonitorState = {
  lastSweepDate: null,
  lastFullRunAt: null,
  lastFullRunId: null,
  dayKey: null,
  fullRunsToday: 0,
  tokensToday: 0,
  lastGateAt: null,
};

export type GateDecision =
  | { action: 'skip'; reason: string }
  | { action: 'gate_only'; reason: string }
  | { action: 'full_run'; reason: string };

/** 本地日期键（与用户时区一致，不依赖进程 TZ）。 */
export function localDayKey(now: Date): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** 跨日时重置当日计数。 */
export function rollDay(state: MonitorState, now: Date): MonitorState {
  const key = localDayKey(now);
  if (state.dayKey === key) return state;
  return { ...state, dayKey: key, fullRunsToday: 0, tokensToday: 0 };
}

/**
 * 早间巡检判定：到了预定时刻且今天还没跑过，或应用刚打开需要补跑。
 * 返回 `shouldRun=false` 时给出可展示给用户的原因。
 */
export function decideSweep(
  state: MonitorState,
  config: MonitorConfig,
  now: Date,
): { shouldRun: boolean; catchup: boolean; reason: string } {
  if (!config.sweepEnabled) {
    return { shouldRun: false, catchup: false, reason: '早间巡检已关闭' };
  }
  const today = localDayKey(now);
  if (state.lastSweepDate === today) {
    return { shouldRun: false, catchup: false, reason: `今日巡检已完成（${today}）` };
  }

  const [hh, mm] = config.sweepAt.split(':').map((x) => Number.parseInt(x, 10));
  const target = new Date(now);
  target.setHours(Number.isFinite(hh) ? hh : 8, Number.isFinite(mm) ? mm : 0, 0, 0);

  if (now >= target) {
    // 已过预定时刻但今天没跑：可能是应用刚打开，属于补跑。
    return { shouldRun: true, catchup: true, reason: `补跑 ${config.sweepAt} 的早间巡检` };
  }
  return { shouldRun: false, catchup: false, reason: `${config.sweepAt} 尚未到点` };
}

/** 分期限概率跨桶：5 个百分点为一个桶（按千分比整数比较，避免浮点误差）。 */
const PROBABILITY_BUCKET_BP = 50;

export interface GateInput {
  /** 本次轻量信号（signal.compute 结果）。 */
  current: {
    level: string;
    horizons: { h5?: number | null; h10?: number | null; h20?: number | null };
  };
  /** 上次完整协同时的对照信号；无基准时视为需要跑。 */
  baseline: {
    level: string;
    horizons: { h5?: number | null; h10?: number | null; h20?: number | null };
  } | null;
}

/**
 * 两级闸门的升级判定。只回答"要不要花 70 秒和 1.4 万 token"。
 */
export function decideEscalation(gate: GateInput): { escalate: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (!gate.baseline) {
    return { escalate: true, reasons: ['无历史基准，需建立首次完整研判'] };
  }
  if (gate.current.level !== gate.baseline.level) {
    reasons.push(`等级跨档：${gate.baseline.level} → ${gate.current.level}`);
  }
  const horizons: Array<'h5' | 'h10' | 'h20'> = ['h5', 'h10', 'h20'];
  for (const h of horizons) {
    const a = gate.baseline.horizons[h];
    const b = gate.current.horizons[h];
    if (typeof a !== 'number' || typeof b !== 'number') continue;
    const movedBp = Math.abs(Math.round(b * 1000) - Math.round(a * 1000));
    if (movedBp >= PROBABILITY_BUCKET_BP) {
      reasons.push(`${h} 概率变动 ${(movedBp / 10).toFixed(1)}pp（阈值 5pp）`);
    }
  }
  return { escalate: reasons.length > 0, reasons };
}

/**
 * 盘中触发的完整判定：闸门 + 冷却 + 日上限 + 预算。
 * 返回的决定可以直接写进审计时间线。
 */
export function decideIntraday(params: {
  state: MonitorState;
  config: MonitorConfig;
  now: Date;
  gate: GateInput;
  /** 上次完整协同的 token 用量，用于估算本次预算。 */
  estimatedTokensPerRun: number;
}): GateDecision {
  const { state: rawState, config, now, gate, estimatedTokensPerRun } = params;
  const state = rollDay(rawState, now);

  if (!config.intradayEnabled) {
    return { action: 'skip', reason: '盘中触发已关闭' };
  }

  const escalation = decideEscalation(gate);
  if (!escalation.escalate) {
    return { action: 'gate_only', reason: '快速筛查未跨档，不启动完整研判' };
  }
  const why = escalation.reasons.join('；');

  // 冷却
  if (state.lastFullRunAt) {
    const elapsedMin = (now.getTime() - new Date(state.lastFullRunAt).getTime()) / 60000;
    if (elapsedMin < config.cooldownMinutes) {
      return {
        action: 'gate_only',
        reason: `${why}；但距上次完整研判仅 ${elapsedMin.toFixed(0)} 分钟，未达冷却 ${config.cooldownMinutes} 分钟`,
      };
    }
  }

  // 日上限
  if (state.fullRunsToday >= config.maxFullRunsPerDay) {
    return {
      action: 'gate_only',
      reason: `${why}；但今日完整研判已达上限 ${config.maxFullRunsPerDay} 次，只保留快速筛查`,
    };
  }

  // token 预算
  if (config.dailyTokenBudget > 0 && state.tokensToday + estimatedTokensPerRun > config.dailyTokenBudget) {
    return {
      action: 'gate_only',
      reason: `${why}；但今日 token 预算将超限（已用 ${state.tokensToday}，预算 ${config.dailyTokenBudget}），只保留快速筛查`,
    };
  }

  return { action: 'full_run', reason: why };
}

/** 完整协同结束后更新状态。 */
export function recordFullRun(state: MonitorState, now: Date, runId: string, tokens: number): MonitorState {
  const rolled = rollDay(state, now);
  return {
    ...rolled,
    lastFullRunAt: now.toISOString(),
    lastFullRunId: runId,
    fullRunsToday: rolled.fullRunsToday + 1,
    tokensToday: rolled.tokensToday + Math.max(0, Math.round(tokens)),
  };
}

/** 早间巡检完成后记录日期。 */
export function recordSweep(state: MonitorState, now: Date): MonitorState {
  return { ...rollDay(state, now), lastSweepDate: localDayKey(now) };
}

/** 轻量闸门执行后记录时间（盘中节流用）。 */
export function recordGate(state: MonitorState, now: Date): MonitorState {
  return { ...state, lastGateAt: now.toISOString() };
}

/** 距下次早间巡检的毫秒数，用于界面倒计时。 */
export function msUntilNextSweep(config: MonitorConfig, now: Date): number {
  const [hh, mm] = config.sweepAt.split(':').map((x) => Number.parseInt(x, 10));
  const target = new Date(now);
  target.setHours(Number.isFinite(hh) ? hh : 8, Number.isFinite(mm) ? mm : 0, 0, 0);
  if (target <= now) target.setDate(target.getDate() + 1);
  return target.getTime() - now.getTime();
}
