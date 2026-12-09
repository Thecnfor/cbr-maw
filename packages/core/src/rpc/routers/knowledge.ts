import { os } from '@orpc/server';
import { z } from 'zod';
import {
  commitPreviewedUpload,
  commitUploadToKernel,
  dropUploadToKernel,
  previewUploadToKernel,
  recall,
  resolveResearchUnit,
  saveUploadedBytes,
  verbFetch,
  verbPropose,
  verbRead,
} from '../../index.js';
import type { CoreRpcContext } from '../router-context.js';

const base = os.$context<CoreRpcContext>();

function zipRows(columns: string[] = [], rows: unknown[][] = []) {
  return rows.map((row) => {
    const obj: Record<string, unknown> = {};
    columns.forEach((col, i) => {
      obj[col] = row[i];
    });
    return obj;
  });
}

export const knowledgeRouter = base.router({
  sources: base.handler(async ({ context }) => {
    try {
      const list = await context.runtime.collector.sourcesList();
      const health = await context.runtime.collector.sourcesHealth();
      return { list, health };
    } catch (err) {
      return {
        list: { sources: [] },
        health: { entries: [] },
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }),
  probeSource: base
    .input(z.object({ sourceId: z.string() }))
    .handler(({ input, context }) =>
      context.runtime.collector.sourcesProbe({ source_id: input.sourceId, timeout_s: 15 }),
    ),
  collectRun: base
    .input(z.object({ sourceId: z.string(), dryRun: z.boolean().optional(), asOf: z.string().optional() }))
    .handler(async ({ input, context }) => {
      if (input.dryRun) {
        return context.runtime.collector.collectRun({ source_id: input.sourceId, dry_run: true });
      }
      const outcome = await context.runtime.pipeline.collectAndIngest(input.sourceId, input.asOf);
      return { ok: true, ...outcome };
    }),
  collectAll: base
    .input(z.object({ asOf: z.string().optional() }).optional())
    .handler(async ({ input, context }) => {
      const list = (await context.runtime.collector.sourcesList()) as {
        sources?: Array<{ id: string; enabled?: boolean }>;
      };
      const ids = (list?.sources ?? []).filter((s) => s.enabled !== false).map((s) => s.id);
      const results: Array<{ source_id: string; ok: boolean; rows?: number; error?: string }> = [];
      for (const id of ids) {
        try {
          const outcome = await context.runtime.pipeline.collectAndIngest(id, input?.asOf);
          results.push({ source_id: id, ok: true, rows: outcome.rows });
        } catch (err) {
          results.push({
            source_id: id,
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
      return { ok: true, results };
    }),
  bootstrapSeed: base
    .input(z.object({ path: z.string().optional() }).optional())
    .handler(async ({ input, context }) => {
      const seedPath = input?.path ?? `${context.runtime.dataHome}/seed_primary_obs.jsonl`;
      const outcome = await context.runtime.pipeline.bootstrapSeed(seedPath);
      return { ok: true, ...outcome };
    }),
  kbIndex: base
    .input(z.object({ force: z.boolean().optional() }).optional())
    .handler(async ({ input, context }) => {
      const res = await context.runtime.pipeline.ensureKbIndex(Boolean(input?.force));
      return { ok: true, ...res };
    }),
  memory: base
    .input(z.object({ q: z.string().optional(), as_of: z.string().optional() }).optional())
    .handler(async ({ input, context }) => {
      const q = input?.q || '跨境金融风险';
      const asOf = input?.as_of || new Date().toISOString();
      try {
        const res = await context.runtime.kernel.raw.request('memory.search', {
          query: q,
          as_of: asOf,
          top_k: 20,
        });
        const stats = await context.runtime.kernel.raw.request('memory.stats', {});
        return { res, stats };
      } catch (err) {
        return {
          res: { hits: [] },
          stats: {},
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }),
  dataCards: base
    .input(z.object({ asOf: z.string().optional() }).optional())
    .handler(async ({ input, context }) => {
      const asOf = input?.asOf || new Date().toISOString();
      try {
        const raw = await context.runtime.kernel.raw.request<{ columns?: string[]; rows?: unknown[][] }>(
          'db.query',
          { view: 'data_cards', as_of: asOf, limit: 200 },
        );
        return { as_of: asOf, cards: zipRows(raw?.columns, raw?.rows) };
      } catch (err) {
        return { as_of: asOf, cards: [], error: err instanceof Error ? err.message : String(err) };
      }
    }),
  documents: base
    .input(
      z
        .object({
          asOf: z.string().optional(),
          category: z.string().optional(),
          domain: z.string().optional(),
          limit: z.number().int().min(1).max(200).optional(),
        })
        .optional(),
    )
    .handler(async ({ input, context }) => {
      const asOf = input?.asOf || new Date().toISOString();
      const filters: Record<string, unknown> = {};
      if (input?.category) filters.category = input.category;
      if (input?.domain) filters.domain = input.domain;
      try {
        const raw = await context.runtime.kernel.dbQuery<unknown[]>({
          view: 'documents',
          filters: Object.keys(filters).length > 0 ? filters : undefined,
          as_of: asOf,
          limit: input?.limit ?? 100,
          order: 'desc',
        });
        return { as_of: asOf, documents: zipRows(raw.columns, raw.rows) };
      } catch (err) {
        return {
          as_of: asOf,
          documents: [],
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }),
  docRead: base
    .input(
      z.object({
        uri: z.string().min(1),
        asOf: z.string().optional(),
        pitStrict: z.boolean().optional(),
        offset: z.number().int().min(0).optional(),
        limit: z.number().int().min(1).max(200).optional(),
        cursor: z.string().nullable().optional(),
      }),
    )
    .handler(async ({ input, context }) => {
      const asOf = input.asOf || new Date().toISOString();
      return context.runtime.kernel.docRead({
        uri: input.uri,
        as_of: asOf,
        pit_strict: input.pitStrict ?? false,
        offset: input.offset ?? 0,
        limit: input.limit ?? 40,
        cursor: input.cursor ?? null,
      });
    }),
  crawlBatch: base
    .input(
      z
        .object({
          sourceIds: z.array(z.string()).optional(),
          maxPages: z.number().int().min(1).max(500).optional(),
        })
        .optional(),
    )
    .handler(async ({ input, context }) => {
      await context.runtime.kernel.raw.ensureStarted();
      let targets = input?.sourceIds ?? [];
      if (targets.length === 0) {
        const list = (await context.runtime.collector.sourcesList()) as {
          sources?: Array<{ id: string; category?: string }>;
        };
        targets = (list?.sources ?? [])
          .filter((s) => s.category === 'policy_doc' || s.category === 'media_tone')
          .map((s) => s.id);
      }
      const jobId = `batch_${Date.now().toString(36)}`;
      if (targets.length === 0) {
        return { ok: true, job_id: jobId, fetched: 0, ingested: 0 };
      }
      const res = await context.runtime.collector.crawlBatch({
        job_id: jobId,
        source_ids: targets,
        discovery: 'ledger',
        max_pages: input?.maxPages ?? 80,
        max_depth: 1,
        retention_tier: 'permanent_corpus',
        sink: context.runtime.kernel.raw.rustUdsPath ? 'rust_uds' : 'spool_only',
      });
      return { ok: true, ...res };
    }),
  fetchUrl: base
    .input(
      z.object({
        url: z.string().url(),
        mode: z.enum(['auto', 'static', 'browser']).default('auto'),
        followAttachments: z.boolean().optional(),
        captureXhr: z.boolean().optional(),
        asOf: z.string().optional(),
      }),
    )
    .handler(async ({ input, context }) => {
      const asOf = input.asOf || new Date().toISOString();
      const out = await verbFetch(
        {
          kernel: context.runtime.kernel.raw,
          collector: context.runtime.collector.raw,
          dataHome: context.runtime.dataHome,
          osint: context.runtime.osint,
          gate: context.runtime.aciGate,
          workspaceDir: context.runtime.dataHome,
        },
        {
          sessionId: 'library_ui',
          roleId: 'single',
          asOf,
          pitStrict: false,
          tainted: false,
          workspaceDir: context.runtime.dataHome,
        },
        {
          url: input.url,
          mode: input.mode,
          follow_attachments: input.followAttachments ?? false,
          capture_xhr: input.captureXhr ?? true,
        },
      );
      return out.payload as Record<string, unknown>;
    }),
  openLogin: base.input(z.object({ url: z.string().url() })).handler(async ({ input, context }) => {
    if (!context.runtime.osint) {
      throw new Error('当前环境未启用桌面端隔离登录窗');
    }
    await context.runtime.osint.openLogin(input.url);
    return { ok: true };
  }),
  mediatone: base
    .input(
      z
        .object({
          asOf: z.string().optional(),
          domain: z.enum(['cn', 'global']).optional(),
          start: z.string().optional(),
          end: z.string().optional(),
        })
        .optional(),
    )
    .handler(async ({ input, context }) => {
      const asOf = input?.asOf || new Date().toISOString();
      return context.runtime.kernel.mediatoneCompute({
        as_of: asOf,
        domain: input?.domain ?? 'cn',
        start: input?.start ?? null,
        end: input?.end ?? null,
      });
    }),
  recall: base
    .input(
      z.object({
        query: z.string(),
        scope: z.enum(['session', 'domain', 'global']).optional(),
        as_of: z.string().optional(),
        pit_strict: z.boolean().optional(),
        sources: z
          .array(z.enum(['session', 'memory', 'kb', 'wiki', 'skills', 'blackboard', 'situation', 'series']))
          .optional(),
        mode: z.enum(['hybrid', 'semantic', 'keyword']).optional(),
        limit: z.number().optional(),
      }),
    )
    .handler(async ({ input, context }) => {
      const query = input.query.trim();
      if (!query) throw new Error('缺少 query');
      const hits = await recall(
        { kernel: context.runtime.kernel.raw, sessions: context.runtime.sessions },
        {
          query,
          scope: input.scope ?? 'session',
          as_of: input.as_of ?? new Date().toISOString(),
          pit_strict: input.pit_strict ?? false,
          sources: input.sources ?? ['memory', 'kb', 'series'],
          mode: input.mode ?? 'hybrid',
          limit: Math.min(Math.max(input.limit ?? 10, 1), 50),
        },
      );
      return { hits };
    }),
  /**
   * 全局搜索：Cmd+K 专用。一次并发召回会话正文、记忆、知识库与序列目录，
   * 统一 PIT 过滤后按来源分组返回；命令与页面由前端命令表另行匹配。
   */
  globalSearch: base
    .input(
      z.object({
        query: z.string(),
        as_of: z.string().optional(),
        limit: z.number().min(1).max(50).optional(),
      }),
    )
    .handler(async ({ input, context }) => {
      const query = input.query.trim();
      if (query.length < 2) return { hits: [] };
      const limit = Math.min(Math.max(input.limit ?? 8, 1), 20);
      const hits = await recall(
        { kernel: context.runtime.kernel.raw, sessions: context.runtime.sessions },
        {
          query,
          scope: 'global',
          as_of: input.as_of ?? new Date().toISOString(),
          pit_strict: false,
          sources: ['session', 'memory', 'kb', 'series'],
          mode: 'hybrid',
          limit,
        },
      );
      return { hits };
    }),
  aciInvoke: base
    .input(
      z.object({
        verb: z.enum(['read', 'propose']),
        session_id: z.string(),
        input: z.record(z.string(), z.unknown()),
      }),
    )
    .handler(async ({ input, context }) => {
      const session = context.runtime.sessions.get(input.session_id);
      if (!session) throw new Error('缺少有效会话');
      const unit = resolveResearchUnit({ session, dataHome: context.runtime.dataHome });
      const ctx = {
        sessionId: unit.sessionId,
        roleId: 'single',
        asOf: unit.asOf,
        pitStrict: unit.pitStrict,
        tainted: false,
        workspaceDir: unit.workspaceDir,
      };
      const deps = {
        kernel: context.runtime.kernel.raw,
        collector: context.runtime.collector.raw,
        dataHome: context.runtime.dataHome,
        osint: context.runtime.osint,
        gate: context.runtime.aciGate,
        workspaceDir: unit.workspaceDir,
        inbox: context.runtime.inbox,
      };
      if (input.verb === 'read') {
        const out = await verbRead(deps, ctx, {
          uri: String(input.input.uri ?? ''),
          offset: Number(input.input.offset ?? 0),
          limit: Number(input.input.limit ?? 40),
          cursor: typeof input.input.cursor === 'string' ? input.input.cursor : null,
        });
        return out.payload as Record<string, unknown>;
      }
      const out = await verbPropose(deps, ctx, {
        target: String(input.input.target ?? 'wiki') as 'blackboard' | 'wiki' | 'skill',
        kind: String(input.input.kind ?? 'note'),
        payload: input.input.payload ?? {},
        evidence_uris: Array.isArray(input.input.evidence_uris) ? input.input.evidence_uris.map(String) : [],
      });
      return out.payload as Record<string, unknown>;
    }),
  uploadDrop: base
    .input(z.object({ name: z.string(), bytes: z.instanceof(Uint8Array), asOf: z.string().optional() }))
    .handler(({ input, context }) => dropUploadToKernel(context.runtime, input)),
  /** 对话附件：落盘并返回 id/类型；真正的解析与入库由 agent 在发送后自主调用。 */
  attachmentSave: base
    .input(z.object({ name: z.string(), bytes: z.instanceof(Uint8Array) }))
    .handler(async ({ input, context }) => {
      const { saveAttachment } = await import('../../ingest/attachments.js');
      return { attachment: await saveAttachment(context.runtime.dataHome, input) };
    }),
  uploadPreview: base
    .input(z.object({ name: z.string(), bytes: z.instanceof(Uint8Array), asOf: z.string().optional() }))
    .handler(({ input, context }) => previewUploadToKernel(context.runtime, input)),
  uploadPreviewCommit: base
    .input(
      z.object({
        upload_id: z.string(),
        overrides: z.record(z.string(), z.string()).optional(),
        as_of: z.string().optional(),
      }),
    )
    .handler(({ input, context }) => commitPreviewedUpload(context.runtime, input)),
  uploadBytes: base
    .input(z.object({ name: z.string(), bytes: z.instanceof(Uint8Array) }))
    .handler(({ input, context }) => saveUploadedBytes(context.runtime, input)),
  commitUpload: base
    .input(
      z.object({
        filePath: z.string(),
        declaredSource: z.string().optional(),
        asOf: z.string().optional(),
      }),
    )
    .handler(({ input, context }) => commitUploadToKernel(context.runtime, input)),
});
