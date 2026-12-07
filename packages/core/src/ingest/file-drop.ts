import fs from 'node:fs';
import path from 'node:path';
import type { SidecarSupervisor } from '../sidecar/supervisor.js';

export interface FileDropResult {
  file_name: string;
  kind: 'tabular' | 'document';
  status: 'accepted' | 'rejected';
  summary: string;
  details: Record<string, unknown>;
}

interface InboxAccepted {
  file: string;
  series_id: string;
  rows: number;
  release_time_rule: string;
  intermediate_path?: string;
  mapping_basis?: string;
}

interface InboxIngestResponse {
  batch_id?: string;
  accepted?: InboxAccepted[];
  rejected?: Array<{ file?: string; reason: string }>;
}

/**
 * 投喂箱 → 工作区。两段式（与 collect.run 同构）：
 *   1. collector `inbox.ingest` 清洗并产出规范化 NDJSON 中间文件（Go 侧不写 DuckDB）
 *   2. kernel `pit.ingest` 把每个中间文件落库（release_time 推导、派生序列重算、覆盖率守门）
 *
 * 只做第 1 步会造成“UI 报告已入库、数据库实际 0 行”的虚假反馈。
 */
export async function handleDroppedFile(params: {
  fileName: string;
  buffer: Buffer;
  dataHome: string;
  collector: SidecarSupervisor;
  kernel: SidecarSupervisor;
  asOf?: string;
}): Promise<FileDropResult> {
  const ext = path.extname(params.fileName).toLowerCase();
  const inboxDir = path.join(params.dataHome, 'inbox');
  fs.mkdirSync(inboxDir, { recursive: true });
  const safeName =
    path
      .basename(params.fileName)
      .replace(/[^\w.\-()\u4e00-\u9fa5 ]+/g, '_')
      .slice(0, 120) || 'upload';
  const savedPath = path.join(inboxDir, `${Date.now()}_${safeName}`);
  fs.writeFileSync(savedPath, params.buffer);

  if (['.csv', '.xlsx', '.xls', '.tsv', '.json', '.jsonl', '.zip'].includes(ext)) {
    let ingestRes: InboxIngestResponse;
    try {
      ingestRes = await params.collector.request<InboxIngestResponse>(
        'inbox.ingest',
        { path: savedPath, as_of: params.asOf },
        120000,
      );
    } catch (err) {
      return {
        file_name: params.fileName,
        kind: 'tabular',
        status: 'rejected',
        summary: `采集器清洗失败：${err instanceof Error ? err.message : String(err)}`,
        details: {},
      };
    }

    const accepted = ingestRes?.accepted ?? [];
    if (accepted.length === 0) {
      return {
        file_name: params.fileName,
        kind: 'tabular',
        status: 'rejected',
        summary: ingestRes?.rejected?.[0]?.reason ?? '表格未能匹配标准序列格式，已隔离至 rejected 目录。',
        details: { rejected: ingestRes?.rejected ?? [] },
      };
    }

    // 逐个中间文件落库。单条失败不阻断其它序列，但必须如实上报。
    const persisted: Array<{ series_id: string; rows: number; db_rows: number }> = [];
    const failures: Array<{ series_id: string; reason: string }> = [];
    for (const item of accepted) {
      const ndjsonPath = item.intermediate_path;
      if (!ndjsonPath) {
        failures.push({ series_id: item.series_id, reason: '采集器未返回中间文件路径，无法落库' });
        continue;
      }
      try {
        const res = await params.kernel.request<{
          series?: Array<{ series_id: string; rows: number }>;
        }>(
          'pit.ingest',
          {
            source: `upload:${params.fileName}`,
            path: ndjsonPath,
            idempotency_key: `upload_${ingestRes.batch_id ?? Date.now()}_${item.series_id}`,
          },
          120000,
        );
        const written = res?.series?.find((s) => s.series_id === item.series_id);
        persisted.push({
          series_id: item.series_id,
          rows: item.rows,
          db_rows: written?.rows ?? 0,
        });
      } catch (err) {
        failures.push({
          series_id: item.series_id,
          reason: err instanceof Error ? err.message : String(err),
        });
      }
    }

    const dbRows = persisted.reduce((s, p) => s + p.db_rows, 0);
    if (persisted.length === 0) {
      return {
        file_name: params.fileName,
        kind: 'tabular',
        status: 'rejected',
        summary: `清洗通过但落库失败：${failures[0]?.reason ?? '未知原因'}`,
        details: { failures },
      };
    }

    const summaryParts = [`已入库 ${persisted.length} 条序列 / ${dbRows} 行观测`];
    if (failures.length > 0) summaryParts.push(`${failures.length} 条序列落库失败`);

    return {
      file_name: params.fileName,
      kind: 'tabular',
      status: 'accepted',
      summary: `${summaryParts.join('，')}。`,
      details: { batch_id: ingestRes.batch_id, persisted, failures, rejected: ingestRes.rejected ?? [] },
    };
  }

  // 文本/研报类文件：索引进知识记忆库，并额外落一份文档到 KB 语料目录供 kb.index 检索。
  const textContent = params.buffer.toString('utf8').slice(0, 50000);
  const docId = `doc_drop_${Date.now()}`;
  try {
    await params.kernel.request('memory.upsert', {
      rows: [
        {
          id: docId,
          store: 'mi',
          text: textContent,
          available_at: new Date().toISOString(),
          payload: { title: params.fileName, source: 'user_upload' },
        },
      ],
    });
  } catch (err) {
    return {
      file_name: params.fileName,
      kind: 'document',
      status: 'rejected',
      summary: `写入知识记忆库失败：${err instanceof Error ? err.message : String(err)}`,
      details: { saved_path: savedPath },
    };
  }

  return {
    file_name: params.fileName,
    kind: 'document',
    status: 'accepted',
    summary: `已将文本资料《${params.fileName}》写入时点知识记忆库，可在研判与追问中直接引用。`,
    details: { bytes: params.buffer.length, saved_path: savedPath, doc_id: docId },
  };
}
