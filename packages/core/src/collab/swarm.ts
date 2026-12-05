import crypto from 'node:crypto';
import type { SessionScope } from '@cbr-maw/contracts';
import pLimit from 'p-limit';
import { looksConflicting, normalizeContent } from './consolidate.js';
import type { ProposalInbox, ProposalTarget } from './inbox.js';

/**
 * 多蜂群黑板并发调度（harness-redesign §9 / D4b / D4c）。
 *
 * 生产链路：多个蜂群（swarm）并行研究，各自把「带证据的提案」写进共享黑板，
 * 由本调度器**确定性合并**后统一投进本地收件箱，再走 JEV 预分拣 + 人工批量审批。
 *
 * 硬约束：
 * - **并发安全**：用 `p-limit` 限制在飞任务数，避免同线程锁争用；
 * - **确定性**：无论完成先后，提案始终按 `task.id` 排序后合并与提交，保证同输入同输出；
 * - **冲突并列保留**：与既有条目相反/矛盾的提案标记 `conflict`，不强行覆盖；
 * - **PIT 零泄漏**：提交仍走 `ProposalInbox.submit` 的 `max_source_as_of <= as_of` 硬校验；
 * - **单任务失败不拖垮整批**：错误按 task id 收集，其余提案照常合并。
 */

export interface SwarmTask<C> {
  /** 任务 id，同时作为确定性排序键。 */
  id: string;
  /** 蜂群 id：同群共享黑板命名空间。 */
  swarm: string;
  input: C;
}

export interface SwarmProposal {
  task_id: string;
  swarm: string;
  target: ProposalTarget;
  kind: string;
  content: string;
  evidence_uris: string[];
  max_source_as_of: string;
}

export type SwarmWorker<C> = (task: SwarmTask<C>, signal: AbortSignal) => Promise<SwarmProposal | null>;

export interface SwarmDeps {
  inbox: ProposalInbox;
  as_of: string;
  pit_strict: boolean;
  scope?: SessionScope;
  session_id: string;
  role: string;
  /** 可选：对入队提案执行 JEV 预分拣。 */
  triage?: boolean;
}

export interface SwarmRunOptions {
  /** 并发上限，默认 4。 */
  concurrency?: number;
  signal?: AbortSignal;
}

export interface SwarmRunResult {
  /** 按 task id 排序后的提案。 */
  proposals: SwarmProposal[];
  errors: Array<{ task_id: string; message: string }>;
  /** 成功入队提案 id（按确定性顺序）。 */
  submitted: string[];
  deduped: number;
  conflicts: number;
  skipped_pit: number;
}

export async function runSwarms<C>(
  deps: SwarmDeps,
  tasks: SwarmTask<C>[],
  worker: SwarmWorker<C>,
  opts: SwarmRunOptions = {},
): Promise<SwarmRunResult> {
  const ordered = [...tasks].sort((a, b) => a.id.localeCompare(b.id));
  const limit = pLimit(Math.max(1, opts.concurrency ?? 4));
  const controller = new AbortController();
  const onAbort = () => controller.abort(opts.signal?.reason);
  if (opts.signal) {
    if (opts.signal.aborted) controller.abort(opts.signal.reason);
    else opts.signal.addEventListener('abort', onAbort, { once: true });
  }

  const errors: Array<{ task_id: string; message: string }> = [];
  const settled = await Promise.all(
    ordered.map((task) =>
      limit(async () => {
        try {
          return await worker(task, controller.signal);
        } catch (err) {
          errors.push({ task_id: task.id, message: err instanceof Error ? err.message : String(err) });
          return null;
        }
      }),
    ),
  );

  const proposals = settled.filter((p): p is SwarmProposal => p !== null);
  const result: SwarmRunResult = {
    proposals,
    errors,
    submitted: [],
    deduped: 0,
    conflicts: 0,
    skipped_pit: 0,
  };

  // 合并与提交：确定性顺序 + 去重 + 冲突检测。
  const seen = new Map<string, string>();
  for (const p of deps.inbox.list()) {
    seen.set(
      `${p.target}:${p.kind}:${normalizeContent(String((p.payload as { content?: string })?.content ?? ''))}`,
      String((p.payload as { content?: string })?.content ?? ''),
    );
  }

  for (const p of proposals) {
    const key = `${p.target}:${p.kind}:${normalizeContent(p.content)}`;
    if (seen.has(key)) {
      result.deduped++;
      continue;
    }

    let conflict = false;
    for (const [k, prevContent] of seen) {
      const [target, kind] = k.split(':');
      if (target !== p.target || kind !== p.kind) continue;
      if (looksConflicting(prevContent, p.content)) {
        conflict = true;
        break;
      }
    }

    const res = deps.inbox.submit({
      target: p.target,
      kind: p.kind,
      payload: {
        content: p.content,
        swarm: p.swarm,
        task_id: p.task_id,
        conflict,
      },
      evidence_uris: p.evidence_uris,
      scope: deps.scope,
      as_of: deps.as_of,
      pit_strict: deps.pit_strict,
      max_source_as_of: p.max_source_as_of,
      provenance: {
        session_id: deps.session_id,
        role: deps.role,
        agent_id: `swarm_${p.swarm}_${crypto.randomUUID().slice(0, 6)}`,
        proposed_at: new Date().toISOString(),
      },
    });

    if (!res.ok) {
      if (res.kind === 'E_PIT_VIOLATION') result.skipped_pit++;
      else errors.push({ task_id: p.task_id, message: res.reason });
      continue;
    }

    seen.set(key, p.content);
    result.submitted.push(res.proposal.id);
    if (conflict) result.conflicts++;
    if (deps.triage) await deps.inbox.triage(res.proposal.id);
  }

  if (opts.signal) opts.signal.removeEventListener('abort', onAbort);
  return result;
}
