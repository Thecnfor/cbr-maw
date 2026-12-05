import crypto from 'node:crypto';
import type { SessionScope } from '@cbr-maw/contracts';
import type { ProposalInbox } from './inbox.js';

/**
 * Brainstorm 群聊：半透膜模型「读共享 · 写沙箱」（harness-redesign §9.2）。
 *
 * - **读侧全局共享**：参与角色携带各自研究单元的会话结论/工作区/黑板上下文进入群聊，
 *   但仍受各自 `info_permissions` 与 `pit_strict` 过滤，避免空壳角色盲聊。
 * - **写侧严格沙箱**：所有发言/推断/临时共识一律落 `hypothesis` 级沙箱，**绝不**自动
 *   写入正式黑板 / L2 Wiki / 论文证据池。
 * - **防发散**：硬性最大轮数与 token 预算上限；默认内置反方角色。
 * - **半透膜晋升**：选中有效洞见发起「提为提案」→ 必须绑定证据 → 进收件箱人审。
 */

export type BrainstormRole = 'proposer' | 'challenger' | 'devils_advocate' | 'moderator';

export interface BrainstormMessage {
  id: string;
  thread_id: string;
  role: BrainstormRole;
  /** 该发言来自哪个研究单元（读侧共享来源）。 */
  source_session: string;
  content: string;
  /** 沙箱内统一标记为 hypothesis，绝不自动晋升。 */
  level: 'hypothesis';
  evidence_uris: string[];
  created_at: string;
}

export interface BrainstormThread {
  id: string;
  topic: string;
  scope: SessionScope;
  as_of: string;
  pit_strict: boolean;
  max_turns: number;
  max_tokens: number;
  turns: number;
  tokens_used: number;
  messages: BrainstormMessage[];
  status: 'open' | 'closed';
}

/** 读侧共享上下文：从各研究单元拉入，已被上游按 info_permissions + PIT 过滤。 */
export interface SharedContext {
  session_id: string;
  role: string;
  summary: string;
  evidence_uris: string[];
  /** 全部引用证据的最大可用时点，用于会话 PIT 复核。 */
  max_source_as_of: string;
}

export interface OpenThreadInput {
  topic: string;
  scope: SessionScope;
  as_of: string;
  pit_strict: boolean;
  max_turns?: number;
  max_tokens?: number;
}

/** PIT 复核：严格模式下，未来证据的共享上下文不得进入群聊。 */
function sharedAllowed(pitStrict: boolean, asOf: string, maxSourceAsOf: string): boolean {
  if (!pitStrict) return true;
  if (!maxSourceAsOf) return true;
  return maxSourceAsOf.slice(0, 10) <= asOf.slice(0, 10);
}

function approxTokens(text: string): number {
  // 中文按字符、英文按 4 字符≈1 token 的粗估；只用于预算上限，不用于展示。
  const cjk = (text.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const rest = text.length - cjk;
  return cjk + Math.ceil(rest / 4);
}

export interface BrainstormOptions {
  maxTurns?: number;
  maxTokens?: number;
}

export class BrainstormSandbox {
  private readonly threads = new Map<string, BrainstormThread>();
  private readonly maxTurns: number;
  private readonly maxTokens: number;

  constructor(
    private readonly opts: { inbox: ProposalInbox } & BrainstormOptions = { inbox: null as never },
  ) {
    this.maxTurns = opts.maxTurns ?? 16;
    this.maxTokens = opts.maxTokens ?? 6000;
  }

  open(input: OpenThreadInput): BrainstormThread {
    const thread: BrainstormThread = {
      id: `bs_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
      topic: input.topic,
      scope: input.scope,
      as_of: input.as_of,
      pit_strict: input.pit_strict,
      max_turns: input.max_turns ?? this.maxTurns,
      max_tokens: input.max_tokens ?? this.maxTokens,
      turns: 0,
      tokens_used: 0,
      messages: [],
      status: 'open',
    };
    this.threads.set(thread.id, thread);
    return thread;
  }

  get(id: string): BrainstormThread | null {
    return this.threads.get(id) ?? null;
  }

  /**
   * 读侧共享：把各研究单元的上下文并入群聊，按 PIT 与会话时点过滤。
   * 返回被接纳的上下文（未来证据在严格模式下被丢弃，且如实计数）。
   */
  shareContext(threadId: string, contexts: SharedContext[]): { accepted: SharedContext[]; dropped: number } {
    const thread = this.threads.get(threadId);
    if (!thread) return { accepted: [], dropped: 0 };
    const accepted: SharedContext[] = [];
    let dropped = 0;
    for (const c of contexts) {
      if (!sharedAllowed(thread.pit_strict, thread.as_of, c.max_source_as_of)) {
        dropped++;
        continue;
      }
      accepted.push(c);
    }
    return { accepted, dropped };
  }

  /**
   * 写侧沙箱：追加一条发言。超过最大轮数或 token 预算即关闭线程并拒绝写入。
   * 所有发言强制 `level: 'hypothesis'`。
   */
  post(
    threadId: string,
    msg: { role: BrainstormRole; source_session: string; content: string; evidence_uris?: string[] },
  ): { ok: true; message: BrainstormMessage } | { ok: false; reason: string } {
    const thread = this.threads.get(threadId);
    if (!thread) return { ok: false, reason: '群聊线程不存在' };
    if (thread.status === 'closed') return { ok: false, reason: '群聊已关闭（达到轮数或预算上限）' };

    const cost = approxTokens(msg.content);
    if (thread.turns + 1 > thread.max_turns) {
      thread.status = 'closed';
      return { ok: false, reason: `达到最大轮数 ${thread.max_turns}，群聊已收敛关闭` };
    }
    if (thread.tokens_used + cost > thread.max_tokens) {
      thread.status = 'closed';
      return { ok: false, reason: `达到 token 预算 ${thread.max_tokens}，群聊已收敛关闭` };
    }

    const message: BrainstormMessage = {
      id: `bm_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
      thread_id: threadId,
      role: msg.role,
      source_session: msg.source_session,
      content: msg.content,
      level: 'hypothesis',
      evidence_uris: msg.evidence_uris ?? [],
      created_at: new Date().toISOString(),
    };
    thread.messages.push(message);
    thread.turns += 1;
    thread.tokens_used += cost;
    if (thread.turns >= thread.max_turns) thread.status = 'closed';
    return { ok: true, message };
  }

  /**
   * 半透膜晋升：把某条沙箱发言提为正式提案。
   * 必须绑定至少一条证据，且走收件箱人审（绝不直接写正式黑板/Wiki）。
   */
  promoteToProposal(
    threadId: string,
    messageId: string,
    input: { role: string; kind?: string },
  ): { ok: true; proposal_id: string } | { ok: false; reason: string } {
    const thread = this.threads.get(threadId);
    if (!thread) return { ok: false, reason: '群聊线程不存在' };
    const msg = thread.messages.find((m) => m.id === messageId);
    if (!msg) return { ok: false, reason: '发言不存在' };
    if (msg.evidence_uris.length === 0) {
      return { ok: false, reason: '晋升为提案前必须绑定至少一条 ev:// / kb:// / web:// 证据' };
    }
    const res = this.opts.inbox.submit({
      target: 'blackboard',
      kind: input.kind ?? 'hypothesis',
      payload: { content: msg.content, from_thread: threadId, from_message: messageId },
      evidence_uris: msg.evidence_uris,
      scope: thread.scope,
      as_of: thread.as_of,
      pit_strict: thread.pit_strict,
      max_source_as_of: thread.as_of,
      provenance: {
        session_id: msg.source_session,
        role: input.role,
        agent_id: `brainstorm_${msg.id.slice(-6)}`,
        proposed_at: new Date().toISOString(),
      },
    });
    if (!res.ok) return { ok: false, reason: res.reason };
    return { ok: true, proposal_id: res.proposal.id };
  }
}
