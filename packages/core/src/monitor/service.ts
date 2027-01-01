import fs from 'node:fs';
import path from 'node:path';
import type {
  CardDelta,
  DecisionCard,
  MonitorConfig,
  MonitorState,
  LedgerStats as SharedLedgerStats,
} from '@cbr-maw/contracts';
import { readJsonState, writeJsonState } from '../config/paths.js';
import type { SidecarSupervisor } from '../sidecar/supervisor.js';
import { computeDelta, notificationSummary } from './delta.js';
import {
  DEFAULT_MONITOR_CONFIG,
  decideIntraday,
  decideSweep,
  EMPTY_MONITOR_STATE,
  type GateInput,
  recordFullRun,
  recordGate,
  recordSweep,
} from './scheduler.js';

/**
 * 在线命中台账条目。
 *
 * 目的：把"该不该信这个系统"从主观判断变成可累积的事实。
 * 每条在 T 日登记，T+5/T+10/T+20 交易日后由后续研判自动结算。
 */
export interface LedgerEntry {
  run_id: string;
  as_of: string;
  created_at: string;
  risk_level: string;
  confidence: number;
  horizons: { h5: number | null; h10: number | null; h20: number | null };
  coverage_tier: string;
  /** 各期限结算结果；null 表示尚未到期或数据不足。 */
  outcomes: {
    h5: boolean | null;
    h10: boolean | null;
    h20: boolean | null;
  };
  settled_at?: string;
  /** 结算时观测到的实际最高等级，便于复核。 */
  observed_levels?: { h5?: string; h10?: string; h20?: string };
}

export type LedgerStats = SharedLedgerStats;

export interface MonitorSnapshot {
  state: MonitorState;
  config: MonitorConfig;
  /** 最近一次完整研判（作为监控首页的"当前状态"）。 */
  latest: DecisionCard | null;
  /** 与上一次相比的差异。 */
  delta: CardDelta | null;
  ledger: { entries: LedgerEntry[]; stats: LedgerStats };
  next_sweep_ms: number;
  running: boolean;
}

type ResolveCard = (runId: string) => DecisionCard | null;

const HIGH_LEVELS: Record<string, true> = { high: true, critical: true };

function emptyStats(): LedgerStats {
  return {
    total: 0,
    settled: 0,
    hit_rate: { h5: null, h10: null, h20: null },
    false_alarm: { h5: null, h10: null, h20: null },
    miss: { h5: null, h10: null, h20: null },
  };
}

/** 由台账条目计算统计量。只有正式口径（official）计入，参考级会污染口径。 */
export function computeLedgerStats(entries: LedgerEntry[]): LedgerStats {
  const eligible = entries.filter((e) => e.coverage_tier === 'official');
  if (eligible.length === 0) return emptyStats();

  const horizons: Array<'h5' | 'h10' | 'h20'> = ['h5', 'h10', 'h20'];
  const rate = (num: number, den: number): number | null =>
    den === 0 ? null : Number((num / den).toFixed(4));

  const hit: Record<string, number | null> = {};
  const fa: Record<string, number | null> = {};
  const miss: Record<string, number | null> = {};

  for (const h of horizons) {
    let predictedHigh = 0;
    let correctHigh = 0;
    let falseAlarm = 0;
    let predictedLow = 0;
    let missed = 0;

    for (const e of eligible) {
      const outcome = e.outcomes[h];
      if (outcome === null) continue;
      const saidHigh = Boolean(HIGH_LEVELS[e.risk_level]);
      if (saidHigh) {
        predictedHigh++;
        if (outcome) correctHigh++;
        else falseAlarm++;
      } else {
        predictedLow++;
        if (outcome) missed++;
      }
    }

    hit[h] = rate(correctHigh, predictedHigh);
    fa[h] = rate(falseAlarm, predictedHigh);
    miss[h] = rate(missed, predictedLow);
  }

  return {
    total: eligible.length,
    // 三个期限各结算一次，取其中任意一个已结算即视为该条已结算。
    settled: new Set(
      eligible
        .filter((e) => e.outcomes.h5 !== null || e.outcomes.h10 !== null || e.outcomes.h20 !== null)
        .map((e) => e.run_id),
    ).size,
    hit_rate: hit as LedgerStats['hit_rate'],
    false_alarm: fa as LedgerStats['false_alarm'],
    miss: miss as LedgerStats['miss'],
  };
}

export interface MonitorServiceOptions {
  dataHome: string;
  kernel: SidecarSupervisor;
  collector?: SidecarSupervisor;
  /** 执行一次完整研判（由宿主注入，避免反向依赖编排器实例）。 */
  runInvestigation: (asOf: string) => Promise<DecisionCard>;
  /** 读取指定 run 的决策卡。 */
  resolveCard: ResolveCard;
  /** 通知出口（桌面原生通知 / webhook / 出站 API）。 */
  notify?: (payload: { title: string; body: string; runId: string; level: string }) => void | Promise<void>;
  /** 拉取最新轻量信号（signal.compute）。 */
  fetchSignal: (asOf: string) => Promise<GateInput['current']>;
  /**
   * 解析"有数据的最近日期"。
   * 补跑场景下"现在"往往晚于最新观测（周末/节假日/数据源停更），
   * 直接用当前时刻会算不出 CFSI。锚定到最新可用数据日才是正确口径。
   */
  resolveDataAsOf?: (now: Date) => Promise<string | null>;
  logger?: (msg: string) => void;
}

/**
 * 监控编排：状态持久化 + 早间巡检 + 盘中两级闸门 + 命中台账结算。
 * 注意：这里不直接调用 LLM；所有成本决策都在 `decideIntraday` 里可审计。
 */
export class MonitorService {
  private state: MonitorState;
  private config: MonitorConfig;
  private ledger: LedgerEntry[];
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  /** 从进入入口到判定/记账全程占位，避免并发 trigger 在记账前重复判定 full_run。 */
  private busy = false;
  private readonly stateFile: string;
  private readonly configFile: string;
  private readonly ledgerFile: string;

  constructor(private readonly opts: MonitorServiceOptions) {
    const stateDir = path.join(opts.dataHome, 'state');
    this.stateFile = path.join(stateDir, 'monitor.json');
    this.configFile = path.join(stateDir, 'monitor.config.json');
    this.ledgerFile = path.join(stateDir, 'ledger.json');
    this.state = readJsonState<MonitorState>(this.stateFile, EMPTY_MONITOR_STATE);
    this.config = {
      ...DEFAULT_MONITOR_CONFIG,
      ...readJsonState<Partial<MonitorConfig>>(this.configFile, {}),
    };
    this.ledger = readJsonState<LedgerEntry[]>(this.ledgerFile, []);
  }

  private log(msg: string): void {
    this.opts.logger?.(msg);
  }

  private persistState(): void {
    writeJsonState(this.stateFile, this.state);
  }

  private persistLedger(): void {
    writeJsonState(this.ledgerFile, this.ledger);
  }

  getConfig(): MonitorConfig {
    return this.config;
  }

  updateConfig(next: Partial<MonitorConfig>): MonitorConfig {
    this.config = { ...this.config, ...next };
    writeJsonState(this.configFile, this.config);
    return this.config;
  }

  snapshot(): MonitorSnapshot {
    const latest = this.state.lastFullRunId ? this.opts.resolveCard(this.state.lastFullRunId) : null;
    const prev = this.previousCard();
    return {
      state: this.state,
      config: this.config,
      latest,
      delta: latest ? computeDelta(prev, latest) : null,
      ledger: { entries: this.ledger.slice(-50).reverse(), stats: computeLedgerStats(this.ledger) },
      next_sweep_ms: 0,
      running: this.running,
    };
  }

  /** 找到"上一次"研判：traces 里按时间排序、早于当前 latest 的那一份。 */
  private previousCard(): DecisionCard | null {
    if (!this.state.lastFullRunId) return null;
    const dir = path.join(this.opts.dataHome, 'traces');
    if (!fs.existsSync(dir)) return null;
    const files = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.json'))
      .sort()
      .reverse();
    const currentFile = `${this.state.lastFullRunId}.json`;
    const idx = files.indexOf(currentFile);
    if (idx < 0) return null;
    const prevFile = files[idx + 1];
    if (!prevFile) return null;
    return this.opts.resolveCard(prevFile.replace(/\.json$/, ''));
  }

  /** 早间巡检：到点或需要补跑时执行一次完整研判。 */
  async runSweepIfDue(now = new Date(), force = false): Promise<{ ran: boolean; reason: string }> {
    const decision = force
      ? { shouldRun: true, catchup: false, reason: '手动触发巡检' }
      : decideSweep(this.state, this.config, now);
    if (!decision.shouldRun) return { ran: false, reason: decision.reason };
    if (this.running || this.busy) return { ran: false, reason: '已有研判在执行中' };

    this.busy = true;
    this.running = true;
    try {
      const asOf = await this.resolveAsOf(now);
      this.log(`[monitor] 早间巡检：${decision.reason}（分析时点 ${asOf.slice(0, 10)}）`);
      const card = await this.opts.runInvestigation(asOf);
      this.state = recordSweep(this.state, now);
      this.state = recordFullRun(this.state, now, card.run_id, card.total_tokens);
      this.persistState();
      this.upsertLedger(card);
      await this.maybeNotify(card);
      return { ran: true, reason: decision.reason };
    } finally {
      this.running = false;
      this.busy = false;
    }
  }

  /**
   * 盘中：先跑轻量信号，仅当闸门判定升级且护栏允许时才跑完整协同。
   * 返回的 reason 会写进审计时间线（"为什么这次没跑"必须可回答）。
   */
  async runIntraday(now = new Date()): Promise<{ ran: boolean; reason: string; escalated: boolean }> {
    if (this.running || this.busy) return { ran: false, reason: '已有研判在执行中', escalated: false };
    this.busy = true;
    try {
      const asOf = await this.resolveAsOf(now);

      let signal: GateInput['current'];
      try {
        signal = await this.opts.fetchSignal(asOf);
      } catch (err) {
        return {
          ran: false,
          reason: `快速筛查不可用：${err instanceof Error ? err.message : String(err)}`,
          escalated: false,
        };
      }
      this.state = recordGate(this.state, now);

      const baselineCard = this.state.lastFullRunId ? this.opts.resolveCard(this.state.lastFullRunId) : null;
      const baseline: GateInput['baseline'] = baselineCard
        ? { level: baselineCard.risk_level, horizons: baselineCard.horizon_probs }
        : null;

      const decision = decideIntraday({
        state: this.state,
        config: this.config,
        now,
        gate: { current: signal, baseline },
        estimatedTokensPerRun: 14_000,
      });

      this.persistState();

      if (decision.action !== 'full_run') {
        this.log(`[monitor] 未升级：${decision.reason}`);
        return { ran: false, reason: decision.reason, escalated: false };
      }

      this.running = true;
      try {
        const card = await this.opts.runInvestigation(asOf);
        this.state = recordFullRun(this.state, now, card.run_id, card.total_tokens);
        this.persistState();
        this.upsertLedger(card);
        await this.maybeNotify(card);
        return { ran: true, reason: decision.reason, escalated: true };
      } finally {
        this.running = false;
      }
    } finally {
      this.busy = false;
    }
  }

  /**
   * 分析时点：优先用最新可用数据日（避免"周末补跑"算出空结论），
   * 解析失败时退回当前时刻——让内核如实报数据缺失，而不是掩盖。
   */
  private async resolveAsOf(now: Date): Promise<string> {
    if (!this.opts.resolveDataAsOf) return now.toISOString();
    try {
      const day = await this.opts.resolveDataAsOf(now);
      if (day) {
        // 用当日收盘后时点，保证 PIT 过滤包含当天观测。
        return `${day.slice(0, 10)}T18:00:00+08:00`;
      }
    } catch {
      // 解析失败退回当前时刻
    }
    return now.toISOString();
  }

  /** 登记本次研判，并顺带结算到期条目（零额外调度）。 */
  upsertLedger(card: DecisionCard, now = new Date()): void {
    if (card.coverage?.ledger_eligible === false) {
      this.log(`[monitor] 覆盖度不足（${card.coverage.label}），本次不进入命中台账`);
    } else {
      this.ledger.push({
        run_id: card.run_id,
        as_of: card.as_of,
        created_at: card.created_at,
        risk_level: card.risk_level,
        confidence: card.confidence,
        horizons: card.horizon_probs,
        coverage_tier: card.coverage?.tier ?? 'official',
        outcomes: { h5: null, h10: null, h20: null },
      });
    }
    this.settleDue(card, now);
    this.persistLedger();
  }

  /**
   * 结算：对每条已到期条目，用本次研判的实际等级判定"是否进入高压力"。
   * 判定口径与登记口径一致（high/critical 视为高压力）。
   */
  private settleDue(current: DecisionCard, now: Date): void {
    const horizonDays = { h5: 5, h10: 10, h20: 20 } as const;
    const currentDate = new Date(current.as_of.slice(0, 10));
    const nowHigh = Boolean(HIGH_LEVELS[current.risk_level]);

    for (const entry of this.ledger) {
      if (entry.settled_at) continue;
      const startDate = new Date(entry.as_of.slice(0, 10));
      const elapsed = Math.round((currentDate.getTime() - startDate.getTime()) / 86_400_000);
      let anySettled = false;

      for (const h of ['h5', 'h10', 'h20'] as const) {
        if (entry.outcomes[h] !== null) continue;
        if (elapsed >= horizonDays[h]) {
          entry.outcomes[h] = nowHigh;
          entry.observed_levels = { ...(entry.observed_levels ?? {}), [h]: current.risk_level };
          anySettled = true;
        }
      }
      if (anySettled && entry.outcomes.h20 !== null) {
        entry.settled_at = now.toISOString();
      }
    }
  }

  private async maybeNotify(card: DecisionCard): Promise<void> {
    if (!this.opts.notify) return;
    const prev = this.previousCard();
    const delta = computeDelta(prev, card);
    if (!delta.material) {
      this.log(`[monitor] 无实质变化，不发送通知：${delta.quiet_reason ?? ''}`);
      return;
    }
    const { title, body } = notificationSummary(delta, card);
    await this.opts.notify({ title, body, runId: card.run_id, level: card.risk_level });
  }

  /** 启动定时器：每分钟检查一次早间巡检是否到点。 */
  start(intervalMs = 60_000): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.runSweepIfDue().catch((err) => this.log(`[monitor] 巡检失败：${err}`));
    }, intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    clearInterval(this.timer ?? undefined);
    this.timer = null;
  }

  getLedger(): LedgerEntry[] {
    return this.ledger;
  }

  /**
   * 后台增量文档巡检：拉取启用中的政策公告与媒体情绪源直投内核，并按需清理过期临时快照。
   */
  async runCrawlerSweep(sourceIds?: string[]): Promise<{
    crawled: unknown;
    compacted: unknown;
  }> {
    if (!this.opts.collector) {
      throw new Error('采集器未注入，无法执行后台文档巡检');
    }
    let targets = sourceIds ?? [];
    if (targets.length === 0) {
      const list = (await this.opts.collector.request('sources.list', { include_disabled: false })) as {
        sources?: Array<{ id: string; category?: string }>;
      };
      targets = (list?.sources ?? [])
        .filter((s) => s.category === 'policy_doc' || s.category === 'media_tone')
        .map((s) => s.id);
    }
    await this.opts.kernel.ensureStarted();
    const jobId = `monitor_sweep_${new Date().toISOString().replace(/[:.]/g, '-')}`;
    const crawled =
      targets.length > 0
        ? await this.opts.collector.request(
            'crawl.batch',
            {
              job_id: jobId,
              source_ids: targets,
              discovery: 'ledger',
              max_pages: 120,
              max_depth: 1,
              retention_tier: 'permanent_corpus',
              sink: 'rust_uds',
            },
            180_000,
          )
        : { job_id: jobId, status: 'ok', fetched: 0 };

    const cutoff = new Date(Date.now() - 14 * 86_400_000).toISOString();
    const compacted = await this.opts.kernel
      .request(
        'archive.compact',
        {
          prune_ephemeral_before: cutoff,
          compact_vectors: true,
          checkpoint_duckdb: true,
          verify_cas: false,
          idempotency_key: `compact_${jobId}`,
        },
        60_000,
      )
      .catch((err) => ({ error: err instanceof Error ? err.message : String(err) }));

    return { crawled, compacted };
  }
}
