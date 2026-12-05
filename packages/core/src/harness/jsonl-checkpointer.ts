import fs from 'node:fs';
import path from 'node:path';
import { MemorySaver } from '@langchain/langgraph';

/**
 * 极薄 JSONL Checkpointer（harness-redesign §6.1 / D3）。
 *
 * 设计取舍：
 * - **不引入 SQLite**：`better-sqlite3` 在 Electron 下需要 C++ ABI 重建，
 *   `node:sqlite` 版本差异又大；论文 R0–R5 的检查点体量很小，JSONL 足够。
 * - **按 thread_id 物理分片**：`<dir>/<thread_id>.jsonl`，并行线程互不污染；
 * - **半行自愈**：进程被强杀时末尾可能留下半行 JSON，读取时跳过并重写有效行；
 * - **只存 LangGraph 自身序列化结果**：不解释 State 内容，避免与图演进耦合。
 *
 * 继承 `MemorySaver` 复用其查询/列举/父链语义，只把 `put` / `putWrites`
 * 追加落盘、构造时回放，行为与内存版完全一致。
 */

interface CheckpointLine {
  kind: 'checkpoint';
  thread_id: string;
  checkpoint_ns: string;
  checkpoint_id: string;
  /** [serializedCheckpoint, serializedMetadata, parentCheckpointId] 的 base64。 */
  data: [string, string, string | null];
}

interface WritesLine {
  kind: 'writes';
  thread_id: string;
  checkpoint_ns: string;
  checkpoint_id: string;
  /** MemorySaver 内部的 `${taskId},${idx}` 键。 */
  key: string;
  /** [taskId, channel, serializedValue(base64), taskPath]。 */
  data: [string, string, string, string];
}

type PersistedLine = CheckpointLine | WritesLine;

export interface JsonlCheckpointerOptions {
  dir: string;
}

const toBase64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64');
const fromBase64 = (value: string): Uint8Array => new Uint8Array(Buffer.from(value, 'base64'));

function outerKey(threadId: string, ns: string, checkpointId: string): string {
  return JSON.stringify([threadId, ns, checkpointId]);
}

export class JsonlCheckpointSaver extends MemorySaver {
  private readonly dir: string;

  constructor(options: JsonlCheckpointerOptions) {
    super();
    this.dir = options.dir;
    fs.mkdirSync(this.dir, { recursive: true });
    this.load();
  }

  private fileFor(threadId: string): string {
    // thread_id 可能来自用户输入：只保留安全字符，避免路径穿越。
    const safe = threadId.replace(/[^a-zA-Z0-9._-]/g, '_');
    return path.join(this.dir, `${safe}.jsonl`);
  }

  private appendLine(threadId: string, record: PersistedLine): void {
    fs.appendFileSync(this.fileFor(threadId), `${JSON.stringify(record)}\n`, 'utf8');
  }

  private apply(record: PersistedLine): void {
    if (record.kind === 'checkpoint') {
      let byNs = this.storage[record.thread_id];
      if (!byNs) {
        byNs = {};
        this.storage[record.thread_id] = byNs;
      }
      let byId = byNs[record.checkpoint_ns];
      if (!byId) {
        byId = {};
        byNs[record.checkpoint_ns] = byId;
      }
      byId[record.checkpoint_id] = [
        fromBase64(record.data[0]),
        fromBase64(record.data[1]),
        record.data[2] ?? undefined,
      ];
      return;
    }
    const key = outerKey(record.thread_id, record.checkpoint_ns, record.checkpoint_id);
    let bucket = this.writes[key];
    if (!bucket) {
      bucket = {};
      this.writes[key] = bucket;
    }
    bucket[record.key] = [
      record.data[0],
      record.data[1],
      fromBase64(record.data[2]),
      record.data[3] || undefined,
    ];
  }

  /** 回放全部线程文件；损毁行跳过并把文件重写为有效行。 */
  private load(): void {
    for (const name of fs.readdirSync(this.dir)) {
      if (!name.endsWith('.jsonl')) continue;
      const file = path.join(this.dir, name);
      const raw = fs.readFileSync(file, 'utf8');
      const valid: string[] = [];
      let dirty = false;
      for (const line of raw.split('\n')) {
        if (!line) continue;
        try {
          this.apply(JSON.parse(line) as PersistedLine);
          valid.push(line);
        } catch {
          dirty = true;
        }
      }
      if (dirty) {
        fs.writeFileSync(file, valid.length > 0 ? `${valid.join('\n')}\n` : '', 'utf8');
      }
    }
  }

  async put(...args: Parameters<MemorySaver['put']>): Promise<Awaited<ReturnType<MemorySaver['put']>>> {
    const result = await super.put(...args);
    const config = args[0];
    const threadId = config.configurable?.thread_id;
    if (typeof threadId !== 'string') return result;
    const ns = String(config.configurable?.checkpoint_ns ?? '');
    const checkpoint = args[1];
    const stored = this.storage[threadId]?.[ns]?.[checkpoint.id];
    if (!stored) return result;
    this.appendLine(threadId, {
      kind: 'checkpoint',
      thread_id: threadId,
      checkpoint_ns: ns,
      checkpoint_id: checkpoint.id,
      data: [toBase64(stored[0]), toBase64(stored[1]), stored[2] ?? null],
    });
    return result;
  }

  async putWrites(...args: Parameters<MemorySaver['putWrites']>): Promise<void> {
    await super.putWrites(...args);
    const [config, , taskId] = args;
    const threadId = config.configurable?.thread_id;
    const checkpointId = config.configurable?.checkpoint_id;
    if (typeof threadId !== 'string' || typeof checkpointId !== 'string') return;
    const ns = String(config.configurable?.checkpoint_ns ?? '');
    const bucket = this.writes[outerKey(threadId, ns, checkpointId)];
    if (!bucket) return;
    for (const [key, record] of Object.entries(bucket)) {
      if (!key.startsWith(`${taskId},`)) continue;
      this.appendLine(threadId, {
        kind: 'writes',
        thread_id: threadId,
        checkpoint_ns: ns,
        checkpoint_id: checkpointId,
        key,
        data: [record[0], record[1], toBase64(record[2]), record[3] ?? ''],
      });
    }
  }

  async deleteThread(threadId: string): Promise<void> {
    await super.deleteThread(threadId);
    fs.rmSync(this.fileFor(threadId), { force: true });
  }
}
