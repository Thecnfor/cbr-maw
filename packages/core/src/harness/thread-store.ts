import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * 极薄 JSONL 线程存储（harness-redesign §6.1 + fix.md #4）。
 *
 * 四条实现约定，缺一不可：
 * 1. **按 thread_id 物理分片**：`<dataHome>/agent/sessions/<session_id>/threads/<thread_id>.jsonl`，
 *    严禁全局单文件追加（并行分支会互相污染）；
 * 2. **同线程串行写锁**：进程内 mutex，防止并行分支同时 append 造成行交错；
 * 3. **崩溃半行自愈**：Electron 被 SIGKILL 时末尾可能留下半行 JSON，读取时逐行校验并
 *    安全截断损毁尾行；
 * 4. **只存指针与摘要**：State 里只允许 `ev://` / `ws://` 句柄与摘要，绝不塞网页快照或大表。
 */

export interface ThreadRecord {
  ts: string;
  kind: 'user' | 'assistant' | 'tool_call' | 'tool_result' | 'checkpoint';
  /** 摘要文本；大内容一律以句柄引用。 */
  summary: string;
  /** 句柄列表（ev:// / ws:// / kb:// 等）。 */
  handles?: string[];
  /** 结构化补充信息（必须小）。 */
  data?: Record<string, unknown>;
}

const MAX_RECORD_BYTES = 8 * 1024;

export class ThreadStore {
  private readonly locks = new Map<string, Promise<void>>();

  constructor(private readonly dataHome: string) {}

  private dir(sessionId: string): string {
    return path.join(this.dataHome, 'agent', 'sessions', sessionId, 'threads');
  }

  private file(sessionId: string, threadId: string): string {
    return path.join(this.dir(sessionId), `${threadId}.jsonl`);
  }

  private async withLock<T>(key: string, fn: () => T | Promise<T>): Promise<T> {
    const prev = this.locks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.locks.set(
      key,
      prev.then(() => next),
    );
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.locks.get(key) === next) this.locks.delete(key);
    }
  }

  /** 追加一条记录。内容超限时拒绝，强制调用方改存句柄。 */
  async append(sessionId: string, threadId: string, record: ThreadRecord): Promise<void> {
    const line = JSON.stringify(record);
    if (Buffer.byteLength(line, 'utf8') > MAX_RECORD_BYTES) {
      throw new Error(
        `线程记录超过 ${MAX_RECORD_BYTES} 字节：请改为存 ev:// 或 ws:// 句柄与摘要，不要塞完整快照`,
      );
    }
    const file = this.file(sessionId, threadId);
    await this.withLock(file, () => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.appendFileSync(file, `${line}\n`, 'utf8');
    });
  }

  /** 读取全部记录；末尾损毁行会被安全截断（并重写文件）。 */
  async read(sessionId: string, threadId: string): Promise<ThreadRecord[]> {
    const file = this.file(sessionId, threadId);
    if (!fs.existsSync(file)) return [];
    return this.withLock(file, () => {
      const raw = fs.readFileSync(file, 'utf8');
      const lines = raw.split('\n');
      const records: ThreadRecord[] = [];
      let validEnd = 0;
      let offset = 0;
      let truncated = false;
      for (const line of lines) {
        if (line.length === 0) {
          offset += 1;
          continue;
        }
        try {
          records.push(JSON.parse(line) as ThreadRecord);
          offset += Buffer.byteLength(line, 'utf8') + 1;
          validEnd = offset;
        } catch {
          truncated = true;
          break;
        }
      }
      if (truncated) {
        // 安全截断：只保留已成功解析的完整行，避免下次追加继续踩坏行。
        const keep = records.map((r) => JSON.stringify(r)).join('\n');
        fs.writeFileSync(file, keep.length > 0 ? `${keep}\n` : '', 'utf8');
        void validEnd;
      }
      return records;
    });
  }

  /** 返回最近一条 checkpoint（用于断点续跑）。 */
  async lastCheckpoint(sessionId: string, threadId: string): Promise<ThreadRecord | null> {
    const records = await this.read(sessionId, threadId);
    for (let i = records.length - 1; i >= 0; i--) {
      if (records[i].kind === 'checkpoint') return records[i];
    }
    return null;
  }

  /** 生成稳定的 thread_id（会话首次创建时用）。 */
  static newThreadId(): string {
    return `th_${crypto.randomBytes(8).toString('hex')}`;
  }
}
