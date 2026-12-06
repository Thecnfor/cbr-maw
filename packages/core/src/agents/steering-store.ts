import fs from 'node:fs';
import path from 'node:path';
import type { SteeringDirective, SuspendedRunSummary } from '@cbr-maw/contracts';

/**
 * 实时引导队列与挂起运行索引管理。
 *
 * - SteeringDirective：运行中人工注入的关注焦点，由目标主体或阶段在下一推理步消费；
 * - SuspendedRunSummary：持久化于 `runs/index.jsonl`，应用重启后仍可列出并恢复挂起研判；
 * - branchCheckpoint：从已有检查点 JSONL 复制出新 thread_id，支持节点级时间旅行分叉。
 */

const pendingSteerings = new Map<string, SteeringDirective[]>();

export function pushSteeringDirective(directive: SteeringDirective): void {
  const list = pendingSteerings.get(directive.thread_id) ?? [];
  list.push(directive);
  pendingSteerings.set(directive.thread_id, list);
}

export function consumeSteeringDirectives(
  threadId: string,
  filter?: { role?: string; nodeId?: string },
): SteeringDirective[] {
  const list = pendingSteerings.get(threadId);
  if (!list || list.length === 0) return [];
  const matched: SteeringDirective[] = [];
  const remaining: SteeringDirective[] = [];
  for (const item of list) {
    const roleMatch = !item.target_role || !filter?.role || item.target_role === filter.role;
    const nodeMatch = !item.target_node_id || !filter?.nodeId || item.target_node_id === filter.nodeId;
    if (roleMatch && nodeMatch) {
      matched.push(item);
    } else {
      remaining.push(item);
    }
  }
  if (remaining.length > 0) pendingSteerings.set(threadId, remaining);
  else pendingSteerings.delete(threadId);
  return matched;
}

function indexFile(dataHome: string): string {
  const dir = path.join(dataHome, 'runs');
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, 'index.jsonl');
}

export function readRunIndex(dataHome: string): SuspendedRunSummary[] {
  const file = indexFile(dataHome);
  if (!fs.existsSync(file)) return [];
  const byThread = new Map<string, SuspendedRunSummary>();
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const item = JSON.parse(line) as SuspendedRunSummary;
      if (item.thread_id) byThread.set(item.thread_id, item);
    } catch {
      /* 忽略损坏行 */
    }
  }
  return [...byThread.values()].sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

export function upsertRunIndex(dataHome: string, summary: SuspendedRunSummary): void {
  const existing = readRunIndex(dataHome).filter((item) => item.thread_id !== summary.thread_id);
  const next = [summary, ...existing].slice(0, 100);
  fs.writeFileSync(indexFile(dataHome), `${next.map((item) => JSON.stringify(item)).join('\n')}\n`, 'utf8');
}

export function listSuspendedRuns(dataHome: string): SuspendedRunSummary[] {
  return readRunIndex(dataHome).filter((item) => item.status === 'suspended' || item.status === 'failed');
}

/**
 * 从已有检查点线程分叉出新的 thread_id。
 * 若指定 `upToCheckpointId`，则只复制到该检查点为止的历史行，从而实现节点级时间旅行。
 */
export function branchCheckpointFile(opts: {
  checkpointDir: string;
  sourceThreadId: string;
  targetThreadId: string;
  upToCheckpointId?: string;
}): boolean {
  const safeSrc = opts.sourceThreadId.replace(/[^a-zA-Z0-9._-]/g, '_');
  const safeDst = opts.targetThreadId.replace(/[^a-zA-Z0-9._-]/g, '_');
  const srcFile = path.join(opts.checkpointDir, `${safeSrc}.jsonl`);
  if (!fs.existsSync(srcFile)) return false;

  const dstFile = path.join(opts.checkpointDir, `${safeDst}.jsonl`);
  const outLines: string[] = [];
  let reachedTarget = false;

  for (const line of fs.readFileSync(srcFile, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const parsed = JSON.parse(line) as {
        kind: string;
        thread_id: string;
        checkpoint_id: string;
      };
      parsed.thread_id = opts.targetThreadId;
      outLines.push(JSON.stringify(parsed));
      if (
        opts.upToCheckpointId &&
        parsed.kind === 'checkpoint' &&
        parsed.checkpoint_id === opts.upToCheckpointId
      ) {
        reachedTarget = true;
      } else if (reachedTarget && parsed.kind === 'checkpoint') {
        // 已越过目标 checkpoint_id 的后续快照不再复制
        outLines.pop();
        break;
      }
    } catch {
      /* 跳过损坏行 */
    }
  }

  if (outLines.length === 0) return false;
  fs.mkdirSync(opts.checkpointDir, { recursive: true });
  fs.writeFileSync(dstFile, `${outLines.join('\n')}\n`, 'utf8');
  return true;
}
