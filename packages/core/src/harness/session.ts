import type { AgentSession } from '@cbr-maw/contracts';
import { ThreadStore } from './thread-store.js';

/**
 * 研究单元（harness-redesign §5.1）。
 *
 * 会话 = 研究单元：承载领域范围、研究时钟与 PIT 模式、工作区与记忆命名空间。
 * 这里只负责「解析/派生默认值」与「校验」，持久化仍由 AgentStore 负责。
 */

export interface ResearchUnit {
  sessionId: string;
  asOf: string;
  pitStrict: boolean;
  recallScope: 'session' | 'domain' | 'global';
  workspaceDir: string;
  threadId: string;
  memoryNamespace: string;
  scope: AgentSession['scope'];
  situationSnapshotRef: string | null;
  focus: AgentSession['focus'];
}

export interface ResolveUnitInput {
  session: AgentSession;
  dataHome: string;
}

/** 从会话派生研究单元；缺失字段按契约默认值补齐（不静默改语义）。 */
export function resolveResearchUnit(input: ResolveUnitInput): ResearchUnit {
  const { session, dataHome } = input;
  const workspaceDir =
    session.workspace_id && session.workspace_id.trim().length > 0
      ? session.workspace_id
      : `${dataHome}/agent/sessions/${session.id}/workspace`;
  return {
    sessionId: session.id,
    asOf: session.as_of,
    pitStrict: session.pit_strict,
    recallScope: session.recall_scope,
    workspaceDir,
    threadId: session.thread_id || ThreadStore.newThreadId(),
    memoryNamespace: session.memory_namespace || `session:${session.id}`,
    scope: session.scope,
    situationSnapshotRef: session.situation_snapshot_ref,
    focus: session.focus,
  };
}

/**
 * 双模式 PIT 校验（harness-redesign §5.4）。
 * 历史回放/论文模式（pit_strict=true）下，任何 `max_source_as_of > as_of` 的资源
 * 都必须硬拒绝，宁缺勿泄。
 */
export function isPitAllowed(unit: ResearchUnit, maxSourceAsOf: string | null | undefined): boolean {
  if (!maxSourceAsOf) return true;
  if (!unit.pitStrict) return true;
  return maxSourceAsOf.slice(0, 10) <= unit.asOf.slice(0, 10);
}
