import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ChatAttachment } from '@cbr-maw/contracts';
import { getCbrEnv } from '../config/env.js';
import { deepSeekOcr } from '../llm/deepseek-ocr.js';
import type { SidecarSupervisor } from '../sidecar/supervisor.js';
import { handleDroppedFile } from './file-drop.js';

export interface AttachmentDeps {
  dataHome: string;
  kernel: SidecarSupervisor;
  collector: SidecarSupervisor;
  /** DeepSeek 密钥；缺省读进程环境。 */
  resolveEnv?: () => Promise<Partial<import('@cbr-maw/contracts').CbrEnv>>;
}

/**
 * 对话附件：先落到工作区 inbox/attachments，发送时把清单交给 agent。
 * agent 调用 attachment_process 自主决定入库、抽取或 OCR，不在上传时产生云端费用。
 */

const EXT_KIND: Record<string, ChatAttachment['kind']> = {
  '.csv': 'tabular',
  '.tsv': 'tabular',
  '.xlsx': 'tabular',
  '.xls': 'tabular',
  '.json': 'tabular',
  '.jsonl': 'tabular',
  '.ndjson': 'tabular',
  '.zip': 'archive',
  '.txt': 'text',
  '.md': 'text',
  '.markdown': 'text',
  '.html': 'text',
  '.htm': 'text',
  '.xml': 'text',
  '.yaml': 'text',
  '.yml': 'text',
  '.pdf': 'document',
  '.doc': 'document',
  '.docx': 'document',
  '.ppt': 'document',
  '.pptx': 'document',
  '.epub': 'ebook',
  '.mobi': 'ebook',
  '.png': 'image',
  '.jpg': 'image',
  '.jpeg': 'image',
  '.webp': 'image',
  '.gif': 'image',
  '.bmp': 'image',
  '.tif': 'image',
  '.tiff': 'image',
};

export function attachmentKind(fileName: string): ChatAttachment['kind'] {
  return EXT_KIND[path.extname(fileName).toLowerCase()] ?? 'unknown';
}

function safeName(fileName: string): string {
  return (
    path
      .basename(fileName)
      .replace(/[^\w.\-()\u4e00-\u9fa5 ]+/g, '_')
      .slice(0, 120) || 'attachment'
  );
}

export function attachmentsDir(dataHome: string): string {
  const dir = path.join(dataHome, 'inbox', 'attachments');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export async function saveAttachment(
  dataHome: string,
  input: { name: string; bytes: Uint8Array },
): Promise<ChatAttachment> {
  const id = `att_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const name = safeName(input.name);
  const filePath = path.join(attachmentsDir(dataHome), `${id}_${name}`);
  fs.writeFileSync(filePath, Buffer.from(input.bytes));
  const kind = attachmentKind(name);
  return {
    id,
    name,
    kind,
    size: input.bytes.byteLength,
    hint:
      kind === 'tabular'
        ? '表格类，可走本地清洗与 pit.ingest 入库'
        : kind === 'document' || kind === 'image' || kind === 'ebook'
          ? '文档/图片类，可抽取文字；本地无法解析时用 DeepSeek OCR 兜底'
          : '纯文本，可直接写入知识记忆库',
  };
}

export function findAttachment(dataHome: string, id: string): string | null {
  if (!/^att_[a-f0-9]{8,32}$/.test(id)) return null;
  const dir = attachmentsDir(dataHome);
  const match = fs.readdirSync(dir).find((name) => name.startsWith(`${id}_`));
  return match ? path.join(dir, match) : null;
}

function textFromFile(filePath: string): string {
  return fs.readFileSync(filePath, 'utf8').slice(0, 200_000);
}

interface CrawlTransformResult {
  status?: string;
  doc_id?: string;
  title?: string;
  summary_lead?: string;
  spool_path?: string;
  bundle_sha256?: string;
  rust_receipt?: {
    accepted_docs?: Array<Record<string, unknown>>;
    rejected_docs?: Array<Record<string, unknown>>;
  };
  reason?: string;
}

/**
 * 走与网页抓取相同的 Spool → doc.ingest 链路：
 * collector 负责 PDF/DOCX/图片结构化，kernel 负责本地 OCR、去重、CAS 与 kb_chunks 切块。
 * 返回 doc_id / chunks_written，附件因此能被 kb.search 与 find 检索。
 */
async function ingestStructuredDocument(
  deps: AttachmentDeps,
  input: { id: string; filePath: string; name: string; asOf?: string },
): Promise<Record<string, unknown>> {
  const idem = `att_${input.id}`;
  const transformed = await deps.collector.request<CrawlTransformResult>(
    'crawl.transform',
    {
      input_kind: 'local_file',
      url: '',
      raw_path: input.filePath,
      // 上传时间就是当前可用时点；不能借用会话历史 as_of，否则会把今天的文件
      // 伪装成历史时点已存在的证据，造成前视偏差。
      fetched_at: new Date().toISOString(),
      source_id: 'user_attachment',
      category: 'user_upload',
      domain: 'attachment',
      retention_tier: 'permanent_corpus',
      // 显式走 spool_only，再由 core 调 kernel；避免 collector/kernel 两侧重复写。
      sink: 'spool_only',
      idempotency_key: idem,
    },
    180_000,
  );
  if (transformed.status === 'need_login' || transformed.status === 'need_render') {
    return { ok: false, error: transformed.reason ?? '文件需要额外渲染或授权，无法解析' };
  }
  if (!transformed.spool_path || !transformed.bundle_sha256) {
    return { ok: false, error: transformed.reason ?? '采集器未生成文档 Spool' };
  }

  const receipt = await deps.kernel.request<{
    accepted_docs?: Array<{
      doc_id: string;
      dedup_action?: string;
      chunks_written?: number;
      tables_written?: number;
      ocr_pages?: number;
      ocr_confidence?: number | null;
    }>;
    rejected_docs?: Array<{ reason?: string }>;
  }>(
    'doc.ingest',
    {
      spool_path: transformed.spool_path,
      bundle_sha256: transformed.bundle_sha256,
      blobs_dir: path.dirname(transformed.spool_path),
      idempotency_key: idem,
      retention_tier: 'permanent_corpus',
      cleanup_spool: true,
    },
    300_000,
  );
  const doc = receipt.accepted_docs?.[0];
  if (!doc) {
    return {
      ok: false,
      error: receipt.rejected_docs?.[0]?.reason ?? '内核未接受该文档',
      spool_path: transformed.spool_path,
    };
  }

  // 本地 OCR 不可用时由云端识别补齐；OCR 文本通过 doc.ocr_apply 写回同一文档，
  // 并重切正文分片，保证 kb.search 能检索到扫描件内容。
  const env = deps.resolveEnv ? await deps.resolveEnv() : getCbrEnv();
  const localOcr: { ready?: boolean; reason?: string } = await deps.kernel
    .request<{ ready?: boolean; reason?: string }>('ocr.status', {})
    .catch(() => ({}));
  const ocrMissing =
    (doc.ocr_pages ?? 0) > 0 &&
    (!localOcr.ready || doc.ocr_confidence == null || (doc.ocr_confidence ?? 0) <= 0);
  if (ocrMissing && env.DEEPSEEK_API_KEY) {
    // 本地 OCR 不可用时由云端识别补齐；结果仍写回同一文档的记忆索引，
    // kb_chunks 中已有的正文/表格分片保留，不覆盖用户原始文件。
    try {
      const ocr = await deepSeekOcr({ filePath: input.filePath, purpose: 'text_recognition', env });
      if (ocr.text.trim()) {
        const applied = await deps.kernel.request<{ chunks_written?: number }>('doc.ocr_apply', {
          doc_id: doc.doc_id,
          text: ocr.text,
          parser: 'deepseek-ocr',
        });
        return {
          ok: true,
          attachment_id: input.id,
          doc_id: doc.doc_id,
          handle: `kb://doc/${doc.doc_id}`,
          chunks_written: applied.chunks_written ?? doc.chunks_written ?? 0,
          ocr_pages: doc.ocr_pages ?? 0,
          parser: 'deepseek-ocr',
          summary: `《${input.name}》已入库，云端 OCR 补齐 ${ocr.text.length} 字并重写正文分片。文档句柄 kb://doc/${doc.doc_id}，可用 read 阅读原文。`,
        };
      }
    } catch (err) {
      return {
        ok: true,
        warning: `文档已入库，但 DeepSeek OCR 补齐失败：${err instanceof Error ? err.message : String(err)}`,
        doc_id: doc.doc_id,
        chunks_written: doc.chunks_written ?? 0,
      };
    }
  }

  return {
    ok: true,
    attachment_id: input.id,
    file_name: input.name,
    doc_id: doc.doc_id,
    dedup_action: doc.dedup_action ?? 'inserted',
    chunks_written: doc.chunks_written ?? 0,
    tables_written: doc.tables_written ?? 0,
    ocr_pages: doc.ocr_pages ?? 0,
    ocr_confidence: doc.ocr_confidence ?? null,
    ...(input.asOf && input.asOf.slice(0, 10) < new Date().toISOString().slice(0, 10)
      ? {
          warning:
            '附件按实际上传时间登记 available_at；当前会话 as_of 早于该时点，PIT 检索不会命中它。历史回放中不要把它当作当时已存在的证据。',
        }
      : {}),
    handle: `kb://doc/${doc.doc_id}`,
    read_hint: `需要阅读原文时调用 read，uri=kb://doc/${doc.doc_id}，limit=200；需要检索分片时调用 find(kb, query)。不要把 doc_id 直接拼成 kb://<doc_id>。`,
    summary: `《${input.name}》已进入 documents/kb_chunks：${doc.chunks_written ?? 0} 个正文/表格分片。文档句柄 kb://doc/${doc.doc_id}；阅读原文用 read(uri=kb://doc/${doc.doc_id})，检索分片用 find(kb)。`,
  };
}

/**
 * 处理单个附件并返回给 agent 的结构化结果。
 * 表格走本地清洗与 pit.ingest；文档/图片走 Spool → doc.ingest（本地 OCR/切块/CAS），
 * 本地 OCR 不可用时用 DeepSeek OCR 补齐记忆。任何失败都如实返回，不伪造入库行数。
 */
export async function processAttachment(
  deps: AttachmentDeps,
  input: { id: string; asOf?: string; instruction?: string },
): Promise<Record<string, unknown>> {
  const filePath = findAttachment(deps.dataHome, input.id);
  if (!filePath) {
    return { ok: false, error: `未找到附件 ${input.id}，可能已被清理` };
  }
  const name = path.basename(filePath).replace(/^att_[a-f0-9]+_/, '');
  const kind = attachmentKind(name);

  if (kind === 'tabular' || kind === 'archive') {
    const result = await handleDroppedFile({
      fileName: name,
      buffer: fs.readFileSync(filePath),
      dataHome: deps.dataHome,
      collector: deps.collector,
      kernel: deps.kernel,
      asOf: input.asOf,
    });
    return { ...result, attachment_id: input.id };
  }

  if (kind === 'document' || kind === 'image' || kind === 'ebook' || kind === 'unknown') {
    try {
      return await ingestStructuredDocument(deps, {
        id: input.id,
        filePath,
        name,
        asOf: input.asOf,
      });
    } catch (err) {
      // 结构化编译失败时退化为纯文本/云端 OCR，仍保留可检索内容。
      const env = deps.resolveEnv ? await deps.resolveEnv() : getCbrEnv();
      if (env.DEEPSEEK_API_KEY) {
        try {
          const ocr = await deepSeekOcr({ filePath, purpose: 'text_recognition', env });
          if (ocr.text.trim()) {
            const docId = `att_doc_${input.id}`;
            await deps.kernel.request('memory.upsert', {
              rows: [
                {
                  id: docId,
                  store: 'mi',
                  text: ocr.text.slice(0, 50_000),
                  available_at: new Date().toISOString(),
                  payload: {
                    title: name,
                    source: 'user_attachment',
                    attachment_id: input.id,
                    parser: 'deepseek-ocr',
                    instruction: input.instruction ?? null,
                  },
                },
              ],
            });
            return {
              ok: true,
              attachment_id: input.id,
              file_name: name,
              parser: 'deepseek-ocr',
              doc_id: docId,
              handle: `mem://${docId}`,
              chars: ocr.text.length,
              warning: `结构化文档入库失败，已降级为记忆文本：${err instanceof Error ? err.message : String(err)}`,
              summary: `已抽取 ${ocr.text.length} 字写入记忆库，句柄 mem://${docId}；可用 read(uri=mem://${docId}) 检索或 find/memory 查找。`,
            };
          }
        } catch (ocrErr) {
          return {
            ok: false,
            attachment_id: input.id,
            error: `文档解析失败：${err instanceof Error ? err.message : String(err)}；DeepSeek OCR 也失败：${ocrErr instanceof Error ? ocrErr.message : String(ocrErr)}`,
          };
        }
      }
      return {
        ok: false,
        attachment_id: input.id,
        error: `文档解析失败：${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  const text = textFromFile(filePath);
  if (!text.trim()) {
    return {
      ok: false,
      attachment_id: input.id,
      error: '文件为空或没有可读取的文本。',
    };
  }

  // 纯文本也走文档链路，保证与 PDF/DOCX 一样进入 kb_chunks；失败时再退回记忆库。
  try {
    return await ingestStructuredDocument(deps, {
      id: input.id,
      filePath,
      name,
      asOf: input.asOf,
    });
  } catch {
    const docId = `att_doc_${input.id}`;
    await deps.kernel.request('memory.upsert', {
      rows: [
        {
          id: docId,
          store: 'mi',
          text: text.slice(0, 50_000),
          available_at: new Date().toISOString(),
          payload: {
            title: name,
            source: 'user_attachment',
            attachment_id: input.id,
            parser: 'local-text',
          },
        },
      ],
    });
    return {
      ok: true,
      attachment_id: input.id,
      file_name: name,
      kind,
      parser: 'local-text',
      chars: text.length,
      doc_id: docId,
      handle: `mem://${docId}`,
      summary: `已将文本写入时点知识记忆库，句柄 mem://${docId}；可用 read(uri=mem://${docId}) 检索或 find/memory 查找。`,
      preview: text.slice(0, 1_200),
    };
  }
}
