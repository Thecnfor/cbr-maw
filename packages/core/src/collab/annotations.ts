import crypto from 'node:crypto';
import type { DecisionCard } from '@cbr-maw/contracts';
import type { SidecarSupervisor } from '../sidecar/supervisor.js';

/**
 * 研判标注与审计链。
 *
 * 存储选择：复用内核已有的 `audit_events` 表（`db.write` 允许写入），
 * 不新增表结构。标注本质上是审计证据的一部分——和证据、研判同库，
 * 才能做到"导出这一份研判 = 数据 + 证据 + 模型 + 人的判断"。
 *
 * 产品约束（已确认）：标注**只做记录，不改变系统结论**。
 * 一旦允许覆盖，命中台账就变成"人和系统的混合体"，无法证明系统本身的能力。
 */

export type AnnotationTarget = 'card' | 'role' | 'evidence';

export interface Annotation {
  id: string;
  run_id: string;
  target: AnnotationTarget;
  target_id: string;
  text: string;
  author: string;
  created_at: string;
  quote?: string;
  anchor_id?: string;
  parent_id?: string;
  status?: 'open' | 'resolved';
}

export type ReviewDecision = 'approved' | 'rejected' | 'overridden';

export interface ReviewRecord {
  id: string;
  run_id: string;
  decision: ReviewDecision;
  comment: string;
  reviewer: string;
  created_at: string;
}

const ANNOTATION_EVENT = 'annotation';
const REVIEW_EVENT = 'review';

function newId(prefix: string): string {
  return `${prefix}_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
}

function auditRow(params: {
  eventId: string;
  ts: string;
  eventType: string;
  role: string;
  toolName: string;
  detail: Record<string, unknown>;
}): Record<string, unknown> {
  return {
    event_id: params.eventId,
    ts: params.ts,
    event_type: params.eventType,
    role: params.role,
    tool_name: params.toolName,
    detail: params.detail,
  };
}

/** 解析 audit_events 行；detail 在库里是字符串化的 JSON。 */
function parseAuditRows(
  res: { columns?: string[]; rows?: unknown[][] } | undefined,
): Array<Record<string, unknown>> {
  const cols = res?.columns ?? [];
  const rows = res?.rows ?? [];
  return rows.map((r) => {
    const obj: Record<string, unknown> = {};
    cols.forEach((c, i) => {
      obj[c] = r[i];
    });
    if (typeof obj.detail === 'string') {
      try {
        obj.detail = JSON.parse(obj.detail);
      } catch {
        obj.detail = {};
      }
    }
    return obj;
  });
}

export class AnnotationStore {
  constructor(private readonly kernel: SidecarSupervisor) {}

  private async listAudit(eventType: string, asOf: string): Promise<Array<Record<string, unknown>>> {
    const res = await this.kernel.request<{ columns?: string[]; rows?: unknown[][] }>('db.query', {
      view: 'audit_events',
      as_of: asOf,
      limit: 2000,
    });
    return parseAuditRows(res).filter((r) => r.event_type === eventType);
  }

  async add(params: {
    runId: string;
    target: AnnotationTarget;
    targetId: string;
    text: string;
    author?: string;
    quote?: string;
    anchorId?: string;
    parentId?: string;
  }): Promise<Annotation> {
    const id = newId('ann');
    const ts = new Date().toISOString().replace('T', ' ').replace('Z', '');
    const annotation: Annotation = {
      id,
      run_id: params.runId,
      target: params.target,
      target_id: params.targetId,
      text: params.text.slice(0, 4000),
      author: params.author?.trim() || 'local',
      created_at: new Date().toISOString(),
      ...(params.quote ? { quote: params.quote.slice(0, 400) } : {}),
      ...(params.anchorId ? { anchor_id: params.anchorId } : {}),
      ...(params.parentId ? { parent_id: params.parentId } : {}),
      status: 'open',
    };
    await this.kernel.request('db.write', {
      table: 'audit_events',
      idempotency_key: `ann_${id}`,
      rows: [
        auditRow({
          eventId: id,
          ts,
          eventType: ANNOTATION_EVENT,
          role: annotation.author,
          toolName: params.target,
          detail: {
            run_id: annotation.run_id,
            target: annotation.target,
            target_id: annotation.target_id,
            text: annotation.text,
            created_at: annotation.created_at,
            ...(annotation.quote ? { quote: annotation.quote } : {}),
            ...(annotation.anchor_id ? { anchor_id: annotation.anchor_id } : {}),
            ...(annotation.parent_id ? { parent_id: annotation.parent_id } : {}),
            status: 'open',
          },
        }),
      ],
    });
    return annotation;
  }

  async setStatus(params: {
    runId: string;
    annotationId: string;
    status: 'open' | 'resolved';
  }): Promise<void> {
    const id = newId('ann_st');
    const ts = new Date().toISOString().replace('T', ' ').replace('Z', '');
    await this.kernel.request('db.write', {
      table: 'audit_events',
      idempotency_key: `ann_st_${params.annotationId}_${Date.now()}`,
      rows: [
        auditRow({
          eventId: id,
          ts,
          eventType: 'annotation_status',
          role: 'local',
          toolName: 'card',
          detail: {
            run_id: params.runId,
            annotation_id: params.annotationId,
            status: params.status,
          },
        }),
      ],
    });
  }

  async list(runId: string): Promise<Annotation[]> {
    const [rows, statusRows] = await Promise.all([
      this.listAudit(ANNOTATION_EVENT, '9999-12-31'),
      this.listAudit('annotation_status', '9999-12-31'),
    ]);
    const statusMap = new Map<string, 'open' | 'resolved'>();
    for (const r of statusRows) {
      const d = (r.detail ?? {}) as Record<string, unknown>;
      if (String(d.run_id ?? '') === runId && d.annotation_id) {
        statusMap.set(String(d.annotation_id), d.status === 'resolved' ? 'resolved' : 'open');
      }
    }
    return rows
      .map((r) => {
        const d = (r.detail ?? {}) as Record<string, unknown>;
        const id = String(r.event_id ?? '');
        return {
          id,
          run_id: String(d.run_id ?? ''),
          target: (d.target as AnnotationTarget) ?? 'card',
          target_id: String(d.target_id ?? ''),
          text: String(d.text ?? ''),
          author: String(r.role ?? 'local'),
          created_at: String(d.created_at ?? r.ts ?? ''),
          ...(typeof d.quote === 'string' && d.quote ? { quote: d.quote } : {}),
          ...(typeof d.anchor_id === 'string' && d.anchor_id ? { anchor_id: d.anchor_id } : {}),
          ...(typeof d.parent_id === 'string' && d.parent_id ? { parent_id: d.parent_id } : {}),
          status: statusMap.get(id) ?? (d.status === 'resolved' ? 'resolved' : 'open'),
        };
      })
      .filter((a) => a.run_id === runId);
  }

  /** 人工复核记录：审计链的一部分，不覆盖系统结论。 */
  async addReview(params: {
    runId: string;
    decision: ReviewDecision;
    comment?: string;
    reviewer?: string;
  }): Promise<ReviewRecord> {
    const id = newId('rev');
    const ts = new Date().toISOString().replace('T', ' ').replace('Z', '');
    const record: ReviewRecord = {
      id,
      run_id: params.runId,
      decision: params.decision,
      comment: (params.comment ?? '').slice(0, 2000),
      reviewer: params.reviewer?.trim() || 'local',
      created_at: new Date().toISOString(),
    };
    await this.kernel.request('db.write', {
      table: 'audit_events',
      idempotency_key: `rev_${id}`,
      rows: [
        auditRow({
          eventId: id,
          ts,
          eventType: REVIEW_EVENT,
          role: record.reviewer,
          toolName: record.decision,
          detail: {
            run_id: record.run_id,
            decision: record.decision,
            comment: record.comment,
            created_at: record.created_at,
          },
        }),
      ],
    });
    return record;
  }

  async listReviews(runId: string): Promise<ReviewRecord[]> {
    const rows = await this.listAudit(REVIEW_EVENT, '9999-12-31');
    return rows
      .map((r) => {
        const d = (r.detail ?? {}) as Record<string, unknown>;
        return {
          id: String(r.event_id ?? ''),
          run_id: String(d.run_id ?? ''),
          decision: (d.decision as ReviewDecision) ?? 'approved',
          comment: String(d.comment ?? ''),
          reviewer: String(r.role ?? 'local'),
          created_at: String(d.created_at ?? r.ts ?? ''),
        };
      })
      .filter((r) => r.run_id === runId);
  }
}

/**
 * 自包含案卷：单个 JSON 文件即可完整复现一次研判。
 *
 * 为什么内嵌原始观测：案卷可能只有几百 KB，但换来"几年后换台机器打开仍能
 * 完整复现"——金融审计要的就是这个。只存引用等于把复现责任推给对方。
 */
export interface CaseFile {
  format: 'cbr-case-file';
  version: 1;
  exported_at: string;
  run_id: string;
  /** 决策卡全文（含证据、冲突、核验、损失、覆盖度）。 */
  card: DecisionCard;
  /** 本次研判涉及的原始观测（按序列分组，仅窗口内）。 */
  observations: Array<{ series_id: string; obs_date: string; value: number }>;
  /** 数据卡（序列口径与时点可得性）。 */
  data_cards: Array<Record<string, unknown>>;
  /** 人工标注与复核记录。 */
  annotations: Annotation[];
  reviews: ReviewRecord[];
  /** 运行参数与模型版本，便于复现。 */
  environment: {
    kernel_contract_version: string;
    schema_version: number | null;
    model_version: string | null;
  };
  /** 内容哈希：对除本字段外的全部内容做 SHA-256，用于防篡改校验。 */
  integrity: { algorithm: 'sha256'; digest: string };
}

/** 计算案卷完整性摘要（排除 integrity 字段本身）。 */
export function digestCaseFile(file: Omit<CaseFile, 'integrity'>): string {
  const payload = JSON.stringify(file, Object.keys(file).sort());
  return crypto.createHash('sha256').update(payload).digest('hex');
}

/** 案卷内嵌观测的交易日窗口：足够覆盖 252 日滚动窗口，同时控制文件体积。 */
export const CASE_FILE_WINDOW_DAYS = 400;

export async function buildCaseFile(params: {
  kernel: SidecarSupervisor;
  card: DecisionCard;
  annotations: Annotation[];
  reviews: ReviewRecord[];
  contractVersion: string;
}): Promise<CaseFile> {
  const { kernel, card, annotations, reviews, contractVersion } = params;
  const asOf = card.as_of;

  // 原始观测：仅取决策卡涉及时间窗内的序列，避免案卷膨胀。
  let observations: CaseFile['observations'] = [];
  try {
    const res = await kernel.request<{ columns?: string[]; rows?: unknown[][] }>('db.query', {
      view: 'pit_observations',
      as_of: asOf,
      limit: 100000,
    });
    const cols = res?.columns ?? [];
    const idx = {
      series: cols.indexOf('series_id'),
      date: cols.indexOf('obs_date'),
      value: cols.indexOf('value'),
    };
    if (idx.series >= 0 && idx.date >= 0 && idx.value >= 0) {
      const all = (res?.rows ?? []).map((r) => ({
        series_id: String(r[idx.series]),
        obs_date: String(r[idx.date]),
        value: Number(r[idx.value]),
      }));
      // 只保留最近 N 个交易日：覆盖 252 日滚动窗口，同时把案卷控制在 MB 级以下。
      // 更早的历史对"复现本次研判"没有贡献，嵌进来只增加体积。
      const dates = [...new Set(all.map((o) => o.obs_date))].sort();
      const keepFrom = dates[Math.max(0, dates.length - CASE_FILE_WINDOW_DAYS)] ?? '';
      observations = keepFrom ? all.filter((o) => o.obs_date >= keepFrom) : all;
    }
  } catch {
    // 观测不可读时案卷仍可导出（card 内含证据），但如实留空。
  }

  let dataCards: Array<Record<string, unknown>> = [];
  try {
    const res = await kernel.request<{ columns?: string[]; rows?: unknown[][] }>('db.query', {
      view: 'data_cards',
      as_of: asOf,
      limit: 500,
    });
    const cols = res?.columns ?? [];
    dataCards = (res?.rows ?? []).map((r) => {
      const obj: Record<string, unknown> = {};
      cols.forEach((c, i) => {
        obj[c] = r[i];
      });
      return obj;
    });
  } catch {
    dataCards = [];
  }

  const info = await kernel
    .request<{ schema_version?: number }>('workspace.info', {})
    .catch(() => ({ schema_version: undefined }));

  const base: Omit<CaseFile, 'integrity'> = {
    format: 'cbr-case-file',
    version: 1,
    exported_at: new Date().toISOString(),
    run_id: card.run_id,
    card,
    observations,
    data_cards: dataCards,
    annotations,
    reviews,
    environment: {
      kernel_contract_version: contractVersion,
      schema_version: info?.schema_version ?? null,
      model_version: null,
    },
  };

  return { ...base, integrity: { algorithm: 'sha256', digest: digestCaseFile(base) } };
}
