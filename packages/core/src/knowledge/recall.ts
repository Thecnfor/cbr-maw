import type { RecallHit, RecallRequest } from '@cbr-maw/contracts';
import type { AgentStore } from '../agent/session-store.js';
import type { SidecarSupervisor } from '../sidecar/supervisor.js';

/**
 * 统一召回 `knowledge.recall`。
 *
 * 作为 ACI `find` 的底座，UI 的 Cmd+K 与 Agent 共用同一条路径：
 * memory.search + kb.search + series 目录三路合并，强制 PIT 与权限过滤。
 *
 * 不新增 Rust 方法：三路检索都是既有 RPC，这里只做归一化、PIT 复核与排序。
 */

export interface RecallDeps {
  kernel: SidecarSupervisor;
  /**
   * 角色可见的信息域（`roles.json` 的 `info_permissions`）。
   * - `undefined` / `null`：不做域过滤（UI 的 Cmd+K 全局搜索、`single` 角色）。
   * - 数组：只保留能判定落在可见域内的命中；空数组（未知角色）拒绝全部命中。
   *   无域标签的记忆/知识命中在非空可见域下保守保留。
   */
  allowedDomains?: string[] | null;
  /** 可选：会话全文检索。Cmd+K 与 agent 都通过这里检索历史对话。 */
  sessions?: AgentStore;
}

interface MemoryHit {
  id?: string;
  text?: string;
  subject?: string;
  kind?: string;
  store?: string;
  score?: number;
  available_at?: string;
  /** 可选的信息域标签，由内核在具备时回填。 */
  domain?: string;
}

interface KbHit {
  chunk_id?: string;
  text?: string;
  document_id?: string;
  source_id?: string;
  score?: number;
  published_at?: string;
  available_at?: string;
  pit_grade?: string;
  modality_origin?: string;
  ocr_confidence?: number | null;
  /** 可选的信息域标签，由内核在具备时回填。 */
  domain?: string;
}

/** PIT 复核：可用时点晚于 as_of 的条目一律剔除（严格模式下同时看 max_source_as_of）。 */
function pitOk(record: { available_at?: string; max_source_as_of?: string }, req: RecallRequest): boolean {
  const limit = req.as_of.slice(0, 10);
  if (record.available_at && record.available_at.slice(0, 10) > limit) return false;
  if (req.pit_strict) {
    if (!record.available_at) return false;
    if (record.max_source_as_of && record.max_source_as_of.slice(0, 10) > limit) return false;
  }
  return true;
}

function wants(req: RecallRequest, source: RecallRequest['sources'][number]): boolean {
  return req.sources.length === 0 || req.sources.includes(source);
}

/**
 * 信息域过滤。
 *
 * - 序列：`series_id` 本身就是域路径（`market.cn_equity.csi300` → 域 `market.cn_equity`），
 *   按段前缀匹配 allowed 域（`macro` 可匹配 `macro.cpi.cn`）。
 * - 记忆/知识：若内核回填了 `domain` 则同样按前缀判定；未回填则保守保留，
 *   避免把已授权的会话知识误杀。
 */
function domainAllowed(allowed: string[], domain: string): boolean {
  return allowed.some((d) => domain === d || domain.startsWith(`${d}.`));
}

function seriesDomainAllowed(allowed: string[], seriesId: string): boolean {
  return domainAllowed(allowed, seriesId);
}

function tagDomainAllowed(allowed: string[], domain: string | undefined): boolean {
  if (allowed.length === 0) return false;
  // 无域标签时不拒绝：跨域泄漏的主要风险面是序列目录，记忆/知识来自已授权知识库。
  if (!domain) return true;
  return domainAllowed(allowed, domain);
}

export async function recall(deps: RecallDeps, req: RecallRequest): Promise<RecallHit[]> {
  const hits: RecallHit[] = [];
  const restricted = deps.allowedDomains !== undefined && deps.allowedDomains !== null;
  const allowed = (deps.allowedDomains ?? []).filter((d) => d.length > 0);

  if (wants(req, 'memory')) {
    try {
      const res = (await deps.kernel.request('memory.search', {
        query: req.query,
        as_of: req.as_of,
        top_k: req.limit,
      })) as { hits?: MemoryHit[] };
      for (const hit of res?.hits ?? []) {
        const record = { available_at: hit.available_at };
        if (!pitOk(record, req)) continue;
        if (restricted && !tagDomainAllowed(allowed, hit.domain)) continue;
        hits.push({
          uri: `mem://${String(hit.id ?? '')}`,
          kind: 'memory',
          title: String(hit.subject ?? hit.kind ?? '记忆条目').slice(0, 120),
          excerpt: String(hit.text ?? '').slice(0, 240),
          score: typeof hit.score === 'number' ? hit.score : null,
          ...(hit.available_at ? { available_at: hit.available_at } : {}),
          provenance: { store: hit.store ?? 'mi' },
        });
      }
    } catch {
      /* 记忆库未就绪时按空处理；调用方能看到缺项，不会拿到伪造数据。 */
    }
  }

  if (wants(req, 'kb')) {
    try {
      const res = (await deps.kernel.request('kb.search', {
        query: req.query,
        as_of: req.as_of,
        top_k: req.limit,
        filters: { pit_strict: req.pit_strict },
      })) as { hits?: KbHit[] };
      for (const hit of res?.hits ?? []) {
        if (req.pit_strict && hit.pit_grade === 'unverified_publish_time') continue;
        const effectiveAvail = hit.available_at ?? hit.published_at;
        const record = { available_at: effectiveAvail };
        if (!pitOk(record, req)) continue;
        if (restricted && !tagDomainAllowed(allowed, hit.domain)) continue;
        hits.push({
          uri: `kb://${String(hit.chunk_id ?? '')}`,
          kind: 'kb',
          title: String(hit.document_id ?? '知识库片段').slice(0, 120),
          excerpt: String(hit.text ?? '').slice(0, 240),
          score: typeof hit.score === 'number' ? hit.score : null,
          ...(effectiveAvail ? { available_at: effectiveAvail } : {}),
          provenance: {
            source_id: hit.source_id ?? null,
            ...(hit.pit_grade ? { pit_grade: hit.pit_grade } : {}),
            ...(hit.modality_origin ? { modality_origin: hit.modality_origin } : {}),
            ...(hit.ocr_confidence !== undefined ? { ocr_confidence: hit.ocr_confidence } : {}),
          },
        });
      }
    } catch {
      /* 索引未建时是 E_DATA_MISSING，属预期降级。 */
    }
  }

  if (wants(req, 'series')) {
    try {
      const res = (await deps.kernel.request('series.suggest', { q: req.query, limit: req.limit })) as {
        suggestions?: Array<{ series_id?: string; name?: string; score?: number }>;
      };
      for (const s of res?.suggestions ?? []) {
        if (!s.series_id) continue;
        if (restricted && !seriesDomainAllowed(allowed, s.series_id)) continue;
        hits.push({
          uri: `series://${s.series_id}`,
          kind: 'series',
          title: s.name || s.series_id,
          excerpt: `序列 ${s.series_id}`,
          score: typeof s.score === 'number' ? s.score : null,
          provenance: { source: 'series_catalog' },
        });
      }
    } catch {
      /* 目录为空时不产生候选。 */
    }
  }

  if (wants(req, 'session') && deps.sessions) {
    for (const hit of deps.sessions.search(req.query, req.limit)) {
      hits.push({
        uri: `session://${hit.session_id}#${hit.message_id}`,
        kind: 'session',
        title: hit.session_title,
        excerpt: hit.excerpt,
        score: null,
        available_at: hit.created_at,
        provenance: { message_id: hit.message_id, role: hit.role },
      });
    }
  }

  hits.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  return hits.slice(0, req.limit);
}
