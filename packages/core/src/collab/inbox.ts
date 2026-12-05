import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { SessionScope } from '@cbr-maw/contracts';
import type { DecisionPort } from '../llm/decision-port.js';
import { interpretChoice } from '../llm/decision-port.js';

/**
 * 本地待审收件箱（harness-redesign §9.1 / §11.2 / D4c）。
 *
 * 跨会话沉淀（L2 Wiki / Skill / 正式黑板）一律走「提案 → JEV 预分拣 → 人工批量审批」：
 * - **PIT 硬防线**：`pit_strict` 会话下，提案引用的证据 `max_source_as_of > as_of`
 *   在提交阶段即硬拒绝（宁缺勿泄），不会进入收件箱；
 * - **JEV 只做预分拣**：给出 `approve_candidate / conflict_keep / reject / need_human`
 *   建议，但正式晋升仍必须经人工批准（approve）；
 * - **冲突并列保留**：`conflict_keep` 状态保留双方观点，不强行覆盖；
 * - **可回滚**：已晋升条目可一键回滚为候选，审计留痕。
 *
 * 持久化沿用 AgentStore 的「JSON 索引 + JSONL 审计」纯文本方案，避免 Electron
 * 下 SQLite ABI 风险，并支持崩溃后按行自愈读取。
 */

export type ProposalTarget = 'blackboard' | 'wiki' | 'skill' | 'prompt';
export type ProposalStatus = 'candidate' | 'promoted' | 'conflict_kept' | 'rejected';

export interface ProposalProvenance {
  session_id: string;
  role: string;
  agent_id: string;
  proposed_at: string;
}

export interface ProposalTriage {
  choice: string;
  confidence: number | null;
  model: string;
}

export interface Proposal {
  id: string;
  target: ProposalTarget;
  kind: string;
  payload: unknown;
  evidence_uris: string[];
  scope: SessionScope;
  as_of: string;
  /** 全部引用证据的最大可用时点（PIT 硬防线）。 */
  max_source_as_of: string;
  provenance: ProposalProvenance;
  status: ProposalStatus;
  triage?: ProposalTriage;
  /** 人工审批/回滚记录。 */
  audit: Array<{ ts: string; action: string; actor: string; note?: string }>;
}

export interface SubmitInput {
  target: ProposalTarget;
  kind: string;
  payload: unknown;
  evidence_uris: string[];
  scope?: SessionScope;
  as_of: string;
  pit_strict: boolean;
  max_source_as_of: string;
  provenance: ProposalProvenance;
}

export type SubmitResult =
  | { ok: true; proposal: Proposal }
  | { ok: false; kind: 'E_PIT_VIOLATION' | 'E_INVALID_PARAMS'; reason: string; hint: string };

const DEFAULT_SCOPE: SessionScope = { kind: 'domain', subjects: [], tags: [] };

function nowIso(): string {
  return new Date().toISOString();
}

function proposalId(): string {
  return `prop_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
}

function dayOf(iso: string): string {
  return iso.slice(0, 10);
}

/**
 * PIT 判定：严格模式下 `max_source_as_of > as_of` 一律拒绝。
 * 与 `AciGate.checkPit` 同一口径（日期级比较）。
 */
export function pitRejects(pitStrict: boolean, asOf: string, maxSourceAsOf: string): boolean {
  if (!pitStrict) return false;
  if (!maxSourceAsOf) return false;
  return dayOf(maxSourceAsOf) > dayOf(asOf);
}

export interface ProposalInboxOptions {
  dataHome: string;
  /** 可选的 JEV 决策层；缺省时 triage 视为 need_human（不自动放行）。 */
  port?: DecisionPort;
  /** 预分拣置信度阈值，低于阈值视为 need_human。 */
  triageThreshold?: number;
}

export class ProposalInbox {
  private readonly file: string;
  private readonly auditFile: string;
  private readonly triageThreshold: number;
  private cache: Proposal[] | null = null;

  constructor(private readonly opts: ProposalInboxOptions) {
    const root = path.join(opts.dataHome, 'agent', 'inbox');
    fs.mkdirSync(root, { recursive: true });
    this.file = path.join(root, 'proposals.json');
    this.auditFile = path.join(root, 'audit.jsonl');
    this.triageThreshold = opts.triageThreshold ?? 0.6;
  }

  private read(): Proposal[] {
    if (this.cache) return this.cache;
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Proposal[];
      this.cache = Array.isArray(parsed) ? parsed : [];
    } catch {
      this.cache = [];
    }
    return this.cache;
  }

  private write(list: Proposal[]) {
    this.cache = list;
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(list, null, 2), 'utf8');
    fs.renameSync(tmp, this.file);
  }

  private audit(record: Record<string, unknown>) {
    fs.appendFileSync(this.auditFile, `${JSON.stringify(record)}\n`, 'utf8');
  }

  list(filter?: { status?: ProposalStatus; target?: ProposalTarget }): Proposal[] {
    return this.read().filter(
      (p) =>
        (!filter?.status || p.status === filter.status) && (!filter?.target || p.target === filter.target),
    );
  }

  get(id: string): Proposal | null {
    return this.read().find((p) => p.id === id) ?? null;
  }

  /** 提交提案：先做 PIT 硬校验，再入收件箱（候选态）。 */
  submit(input: SubmitInput): SubmitResult {
    if (input.evidence_uris.length === 0) {
      return {
        ok: false,
        kind: 'E_INVALID_PARAMS',
        reason: '提案必须绑定至少一条证据 URI',
        hint: '先用 find / read 获取证据句柄。',
      };
    }
    if (pitRejects(input.pit_strict, input.as_of, input.max_source_as_of)) {
      return {
        ok: false,
        kind: 'E_PIT_VIOLATION',
        reason: `提案引用的证据最早可用时点为 ${dayOf(input.max_source_as_of)}，晚于会话时点 ${dayOf(input.as_of)}`,
        hint: '当前是历史回放/论文模式，禁止沉淀未来信息。请改用该时点之前的证据。',
      };
    }
    const proposal: Proposal = {
      id: proposalId(),
      target: input.target,
      kind: input.kind,
      payload: input.payload,
      evidence_uris: input.evidence_uris,
      scope: input.scope ?? DEFAULT_SCOPE,
      as_of: input.as_of,
      max_source_as_of: input.max_source_as_of,
      provenance: input.provenance,
      status: 'candidate',
      audit: [{ ts: nowIso(), action: 'submit', actor: input.provenance.agent_id }],
    };
    this.write([proposal, ...this.read()]);
    this.audit({ ts: nowIso(), action: 'submit', proposal_id: proposal.id, target: proposal.target });
    return { ok: true, proposal };
  }

  /**
   * JEV 预分拣：把提案映射为四选一建议。
   * 不可用 / 低置信度 → `need_human`，状态保持候选，绝不自动晋升。
   */
  async triage(id: string): Promise<Proposal | null> {
    const list = this.read();
    const idx = list.findIndex((p) => p.id === id);
    if (idx < 0) return null;
    const proposal = list[idx];

    let choice = 'need_human';
    let confidence: number | null = null;
    let model = 'undecided';

    if (this.opts.port) {
      const res = await this.opts.port.decide({
        state: JSON.stringify({
          target: proposal.target,
          kind: proposal.kind,
          payload: proposal.payload,
          evidence_uris: proposal.evidence_uris,
        }),
        questions: {
          triage: {
            type: 'choice',
            instructions: '判断该提案是否应进入正式知识沉淀：内容有证据支撑、无跨会话泄漏风险则建议采纳。',
            criteria: {
              approve_candidate: '证据充分、可采纳',
              conflict_keep: '与既有知识冲突，需并列保留',
              reject: '证据不足或明显错误',
              need_human: '无法自动判断，需人工审核',
            },
          },
        },
      });
      model = res.model;
      const interpreted = interpretChoice(res.answers.triage, this.triageThreshold);
      choice = interpreted.undecided ? 'need_human' : (interpreted.choice ?? 'need_human');
      confidence = interpreted.confidence;
    }

    const status: ProposalStatus =
      choice === 'reject' ? 'rejected' : choice === 'conflict_keep' ? 'conflict_kept' : 'candidate';

    const next: Proposal = {
      ...proposal,
      status,
      triage: { choice, confidence, model },
      audit: [...proposal.audit, { ts: nowIso(), action: `triage:${choice}`, actor: 'jev' }],
    };
    const copy = [...list];
    copy[idx] = next;
    this.write(copy);
    this.audit({ ts: nowIso(), action: 'triage', proposal_id: id, choice, model });
    return next;
  }

  /** 人工批量批准：候选 / 冲突并列 → 晋升。 */
  approve(ids: string[], actor: string): Proposal[] {
    return this.transition(ids, actor, (p) =>
      p.status === 'candidate' || p.status === 'conflict_kept' ? 'promoted' : p.status,
    );
  }

  /** 人工批量驳回。 */
  reject(ids: string[], actor: string): Proposal[] {
    return this.transition(ids, actor, () => 'rejected');
  }

  /** 一键回滚：已晋升条目退回候选，等待重新审核。 */
  rollback(ids: string[], actor: string): Proposal[] {
    return this.transition(ids, actor, (p) => (p.status === 'promoted' ? 'candidate' : p.status));
  }

  private transition(ids: string[], actor: string, next: (p: Proposal) => ProposalStatus): Proposal[] {
    const wanted = new Set(ids);
    const list = this.read();
    const changed: Proposal[] = [];
    const copy = list.map((p) => {
      if (!wanted.has(p.id)) return p;
      const status = next(p);
      if (status === p.status) return p;
      const updated: Proposal = {
        ...p,
        status,
        audit: [...p.audit, { ts: nowIso(), action: `status:${status}`, actor }],
      };
      changed.push(updated);
      this.audit({ ts: nowIso(), action: `status:${status}`, proposal_id: p.id, actor });
      return updated;
    });
    if (changed.length > 0) this.write(copy);
    return changed;
  }
}
