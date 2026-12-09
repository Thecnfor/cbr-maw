import crypto from 'node:crypto';
import type { AgentMessage, PendingAction } from '@cbr-maw/contracts';
import type { RetryProgress } from '../llm/progressive-retry.js';
import type { AgentStore } from './session-store.js';

export interface ActiveAgentRun {
  runId: string;
  sessionId: string;
  assistantId: string;
  userMessage: AgentMessage;
  controller: AbortController;
  phase: 'thinking' | 'tool' | 'answering' | 'retry' | 'waiting' | 'done' | 'stopped' | 'failed';
  statusText: string;
  startedAt: number;
  parts: NonNullable<AgentMessage['parts']>;
  content: string;
  retry: RetryProgress | null;
  error: string | null;
  pendingAction: PendingAction | null;
  listeners: Set<(event: string, data: unknown) => void>;
  done: Promise<void>;
  resolveDone: () => void;
  /** 最终 assistant 消息落盘的父消息 id；等待期插话会把它推进到插话消息之后。 */
  assistantParentId: string | null;
  /** 尚未被等待逻辑消费的插话文本。 */
  interjections: string[];
  /** 正在等待插话的唤醒函数；单 run 同时最多一个。 */
  interjectWaiters: Array<(text: string) => void>;
}

export interface PendingActionWaiter {
  pending: PendingAction;
  resolve: (resolution: { decision: 'approved' | 'rejected'; result?: string; confirmed?: boolean }) => void;
}

export function newAgentMessageId(): string {
  return `m_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
}

export class AgentRunManager {
  readonly runs = new Map<string, ActiveAgentRun>();
  readonly sessionRun = new Map<string, string>();
  readonly pendingActions = new Map<string, PendingActionWaiter>();

  emit(run: ActiveAgentRun, event: string, data: unknown): void {
    for (const listener of run.listeners) {
      try {
        listener(event, data);
      } catch {
        /* 单个订阅端断开不影响持久化与其它监听者。 */
      }
    }
  }

  snapshotOf(run: ActiveAgentRun) {
    return {
      run_id: run.runId,
      session_id: run.sessionId,
      phase: run.phase,
      status_text: run.statusText,
      started_at: run.startedAt,
      user_message: run.userMessage,
      assistant_id: run.assistantId,
      parts: run.parts,
      content: run.content,
      retry: run.retry
        ? {
            attempt: run.retry.attempt,
            max_attempts: run.retry.maxAttempts,
            delay_ms: run.retry.delayMs,
            reason: run.retry.reason,
          }
        : null,
      error: run.error,
      pending_action: run.pendingAction,
    };
  }

  listSnapshots(sessionId?: string) {
    return [...this.runs.values()]
      .filter((run) => !sessionId || run.sessionId === sessionId)
      .map((run) => this.snapshotOf(run));
  }

  /** 投递一条用户插话：有等待者立即唤醒，否则排队等下一次等待消费。 */
  pushInterjection(run: ActiveAgentRun, text: string): void {
    const waiter = run.interjectWaiters.shift();
    if (waiter) {
      waiter(text);
      return;
    }
    run.interjections.push(text);
  }

  /** 等待下一条插话；收到插话返回文本，信号中止返回 null。 */
  waitForInterjection(run: ActiveAgentRun, signal?: AbortSignal): Promise<string | null> {
    if (signal?.aborted) return Promise.resolve(null);
    const queued = run.interjections.shift();
    if (queued !== undefined) return Promise.resolve(queued);
    return new Promise((resolve) => {
      const onAbort = () => {
        const index = run.interjectWaiters.indexOf(waiter);
        if (index >= 0) run.interjectWaiters.splice(index, 1);
        resolve(null);
      };
      const waiter = (text: string) => {
        signal?.removeEventListener('abort', onAbort);
        resolve(text);
      };
      run.interjectWaiters.push(waiter);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  stopRun(runId: string): boolean {
    const run = this.runs.get(runId);
    if (!run) return false;
    run.controller.abort();
    return true;
  }

  stopSessionRun(sessionId: string): boolean {
    const runId = this.sessionRun.get(sessionId);
    return runId ? this.stopRun(runId) : false;
  }

  async stopSessionRunAndWait(sessionId: string): Promise<void> {
    const prevId = this.sessionRun.get(sessionId);
    if (!prevId) return;
    const prev = this.runs.get(prevId);
    if (!prev) return;
    prev.controller.abort();
    await Promise.race([prev.done, new Promise((resolve) => setTimeout(resolve, 1500))]);
  }

  resolveAction(
    sessions: AgentStore,
    input: {
      sessionId: string;
      requestId: string;
      decision: 'approve' | 'reject';
      confirmed?: boolean;
      result?: string;
    },
  ): { ok: true } | { ok: false; status: number; error: string } {
    const waiter = this.pendingActions.get(input.requestId);
    if (!waiter) return { ok: false, status: 404, error: '动作已结束或不存在' };
    if (waiter.pending.session_id !== input.sessionId) {
      return { ok: false, status: 403, error: '动作不属于该会话' };
    }
    if (waiter.pending.risk === 'L2' && input.decision === 'approve' && input.confirmed !== true) {
      return { ok: false, status: 400, error: 'L2 动作需要二次确认' };
    }
    waiter.pending.status = input.decision === 'approve' ? 'approved' : 'rejected';
    waiter.pending.result = input.result;
    sessions.appendEvent({
      ts: new Date().toISOString(),
      session_id: waiter.pending.session_id,
      kind: 'tool',
      name: 'human.action',
      status: 'ok',
      detail: {
        request_id: waiter.pending.request_id,
        action_id: waiter.pending.action_id,
        decision: input.decision,
        confirmed: input.confirmed ?? false,
        result: input.result ?? null,
      },
    });
    waiter.resolve({
      decision: input.decision === 'approve' ? 'approved' : 'rejected',
      result: input.result,
      confirmed: input.confirmed,
    });
    return { ok: true };
  }
}
