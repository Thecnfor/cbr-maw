import crypto from 'node:crypto';
import type { SessionScope } from '@cbr-maw/contracts';
import type { ProposalInbox, ProposalTarget } from '../collab/inbox.js';

/**
 * 跨会话沉淀流水线 `consolidate`（harness-redesign §11.2 / D6）。
 *
 * 与定量复盘 `reflection`（Rust `reflection.deep`，调历史案例权重）严格拆名：
 * `consolidate` 负责把「研究结论 / 证据化洞见」提炼为可复用的 L2 Wiki / Skill
 * 候选，并统一走收件箱闸门——**绝不直接写正式知识库**。
 *
 * 流水线：
 *   1. 去重：同一 (target, kind, 归一化内容) 的候选合并，避免重复提案；
 *   2. 冲突检测：与收件箱里已有候选内容相反/矛盾时标记 `conflict_keep`，并列保留；
 *   3. JEV 预分拣：交由 ProposalInbox.triage（低置信度 → need_human）；
 *   4. L2/Skills 只入待审收件箱，等待人工批量采纳。
 */

export interface ConsolidateCandidate {
  target: ProposalTarget;
  kind: string;
  /** 归一化后的正文，用于去重与冲突检测。 */
  content: string;
  evidence_uris: string[];
  max_source_as_of: string;
}

export interface ConsolidateInput {
  session_id: string;
  role: string;
  scope: SessionScope;
  as_of: string;
  pit_strict: boolean;
  candidates: ConsolidateCandidate[];
}

export interface ConsolidateResult {
  submitted: number;
  deduped: number;
  conflicts: number;
  skipped_pit: number;
  proposal_ids: string[];
}

/** 内容归一化：去空白、小写，便于去重与简单冲突比对。 */
export function normalizeContent(text: string): string {
  return text.replace(/\s+/g, ' ').trim().toLowerCase();
}

/** 粗粒度冲突检测：去掉否定词后主体高度一致、但一方带否定，视为潜在冲突，并列保留。 */
export function looksConflicting(a: string, b: string): boolean {
  const na = normalizeContent(a);
  const nb = normalizeContent(b);
  if (na === nb) return false;

  const negRe = /(不|未|无|否定|下降|回落|缓解|not|no|decrease|decline)/gi;
  const strip = (s: string) => s.replace(negRe, '').replace(/[\s,，。;；]+/g, '');
  const negA = negRe.test(na);
  negRe.lastIndex = 0;
  const negB = negRe.test(nb);
  negRe.lastIndex = 0;
  // 只有一方带否定才可能是「相反陈述」。
  if (negA === negB) return false;

  const sa = strip(na);
  const sb = strip(nb);
  if (!sa || !sb) return false;
  // 去否定后主体一致（或高度包含）→ 判定为冲突。
  return sa === sb || sa.includes(sb) || sb.includes(sa);
}

export interface ConsolidateDeps {
  inbox: ProposalInbox;
  /** 可选：对入队提案执行 JEV 预分拣（缺省不自动分拣）。 */
  triage?: boolean;
}

export async function consolidate(
  deps: ConsolidateDeps,
  input: ConsolidateInput,
): Promise<ConsolidateResult> {
  const result: ConsolidateResult = {
    submitted: 0,
    deduped: 0,
    conflicts: 0,
    skipped_pit: 0,
    proposal_ids: [],
  };

  const existing = deps.inbox.list();
  const seen = new Map<string, string>(); // dedupeKey -> content
  for (const p of existing) {
    seen.set(
      `${p.target}:${p.kind}:${normalizeContent(String((p.payload as { content?: string })?.content ?? ''))}`,
      String((p.payload as { content?: string })?.content ?? ''),
    );
  }

  for (const c of input.candidates) {
    const key = `${c.target}:${c.kind}:${normalizeContent(c.content)}`;
    if (seen.has(key)) {
      result.deduped++;
      continue;
    }

    // 冲突检测：同 target+kind 下已有相反陈述 → 仍提交，但标记并列保留意图。
    let conflict = false;
    for (const [k, prevContent] of seen) {
      const [target, kind] = k.split(':');
      if (target !== c.target || kind !== c.kind) continue;
      if (looksConflicting(prevContent, c.content)) {
        conflict = true;
        break;
      }
    }

    const res = deps.inbox.submit({
      target: c.target,
      kind: c.kind,
      payload: { content: c.content, conflict },
      evidence_uris: c.evidence_uris,
      scope: input.scope,
      as_of: input.as_of,
      pit_strict: input.pit_strict,
      max_source_as_of: c.max_source_as_of,
      provenance: {
        session_id: input.session_id,
        role: input.role,
        agent_id: `consolidate_${crypto.randomUUID().slice(0, 6)}`,
        proposed_at: new Date().toISOString(),
      },
    });

    if (!res.ok) {
      if (res.kind === 'E_PIT_VIOLATION') result.skipped_pit++;
      continue;
    }

    seen.set(key, c.content);
    result.submitted++;
    result.proposal_ids.push(res.proposal.id);
    if (conflict) result.conflicts++;

    if (deps.triage) {
      await deps.inbox.triage(res.proposal.id);
    }
  }

  return result;
}
