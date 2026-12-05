import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * 轨迹录制与离线确定性重放（harness-redesign §13.1）。
 *
 * 目标：把一次运行里所有**外部副作用**（LLM 请求/响应、ACI 工具入出参、JEV 决策）
 * 按输入哈希录成 JSONL；离线重放时零网络、零 LLM 费用地按同一输入命中回放，
 * 从而让评测硬门槛（§13.2）与消融实验可稳定复现。
 *
 * 设计取舍：
 * - 只录「有外部依赖」的调用；纯函数结果不录，重放时直接重算即可；
 * - 键 = `kind + 归一化输入哈希`；同一键多次调用按调用序号区分（`#n`），
 *   保证并行/重复调用也能逐一命中；
 * - 重放未命中显式报错（`E_REPLAY_MISS`），绝不静默返回空值伪装成功。
 */

export type TrajectoryKind = 'llm' | 'tool' | 'jev';

export interface TrajectoryRecord {
  ts: string;
  kind: TrajectoryKind;
  /** 归一化输入哈希（含调用序号）。 */
  key: string;
  /** 原始输入摘要（便于排查，不参与重放匹配）。 */
  input_preview: string;
  output: unknown;
}

export interface TrajectoryRecorderOptions {
  /** JSONL 落盘路径；缺省只在内存记录（用于测试）。 */
  filePath?: string;
}

/** 稳定序列化：对象键排序，保证同一输入得到同一哈希。 */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

export function trajectoryKey(kind: TrajectoryKind, input: unknown, seq: number): string {
  const hash = crypto.createHash('sha256').update(stableStringify(input)).digest('hex').slice(0, 16);
  return `${kind}:${hash}#${seq}`;
}

export class TrajectoryRecorder {
  private readonly records: TrajectoryRecord[] = [];
  private readonly seqByBase = new Map<string, number>();
  private readonly filePath?: string;

  constructor(opts: TrajectoryRecorderOptions = {}) {
    this.filePath = opts.filePath;
    if (this.filePath) fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
  }

  /** 记录一次外部调用；返回本次记录的 key，便于调用方留痕。 */
  record(kind: TrajectoryKind, input: unknown, output: unknown): string {
    const base = trajectoryKey(kind, input, 0).split('#')[0];
    const seq = (this.seqByBase.get(base) ?? 0) + 1;
    this.seqByBase.set(base, seq);
    const key = `${base}#${seq}`;
    const record: TrajectoryRecord = {
      ts: new Date().toISOString(),
      kind,
      key,
      input_preview: JSON.stringify(input).slice(0, 300),
      output,
    };
    this.records.push(record);
    if (this.filePath) fs.appendFileSync(this.filePath, `${JSON.stringify(record)}\n`, 'utf8');
    return key;
  }

  all(): TrajectoryRecord[] {
    return [...this.records];
  }
}

export class ReplayMissError extends Error {
  constructor(readonly key: string) {
    super(`轨迹重放未命中：${key}（离线重放缺少对应录制，拒绝伪造输出）`);
    this.name = 'ReplayMissError';
  }
}

/** 离线重放器：从 JSONL 载入录制，按 (kind, input, seq) 命中返回录制输出。 */
export class TrajectoryReplayer {
  private readonly byKey = new Map<string, unknown>();
  private readonly seqByBase = new Map<string, number>();

  constructor(records: TrajectoryRecord[]) {
    for (const r of records) this.byKey.set(r.key, r.output);
  }

  static fromFile(filePath: string): TrajectoryReplayer {
    if (!fs.existsSync(filePath)) return new TrajectoryReplayer([]);
    const records: TrajectoryRecord[] = [];
    for (const line of fs.readFileSync(filePath, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try {
        records.push(JSON.parse(line) as TrajectoryRecord);
      } catch {
        /* 损坏行跳过（崩溃半行自愈）。 */
      }
    }
    return new TrajectoryReplayer(records);
  }

  /** 重放一次调用：按录制顺序命中；未命中抛 `ReplayMissError`。 */
  replay(kind: TrajectoryKind, input: unknown): unknown {
    const base = trajectoryKey(kind, input, 0).split('#')[0];
    const seq = (this.seqByBase.get(base) ?? 0) + 1;
    this.seqByBase.set(base, seq);
    const key = `${base}#${seq}`;
    if (!this.byKey.has(key)) throw new ReplayMissError(key);
    return this.byKey.get(key);
  }

  get size(): number {
    return this.byKey.size;
  }
}

/** 统一执行入口：在线时录制，离线时重放。 */
export interface TrajectoryChannel {
  run<T>(kind: TrajectoryKind, input: unknown, live?: () => Promise<T>): Promise<T>;
}

export function recordingChannel(recorder: TrajectoryRecorder): TrajectoryChannel {
  return {
    run: async (kind, input, live) => {
      if (!live) throw new Error(`recording channel 需要 live 实现：${kind}`);
      const output = await live();
      recorder.record(kind, input, output);
      return output as never;
    },
  };
}

export function replayChannel(replayer: TrajectoryReplayer): TrajectoryChannel {
  return {
    run: async <T>(kind: TrajectoryKind, input: unknown): Promise<T> => replayer.replay(kind, input) as T,
  };
}
