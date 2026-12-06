import { z } from 'zod';

/**
 * Typed JSON-RPC 2.0 contracts for `cbr-kernel` and `cbr-collector`.
 * Single source of truth for `SidecarSupervisor` typed clients and JSON Schema export.
 */

export const RetentionTierSchema = z.enum(['ephemeral_snap', 'session_pinned', 'permanent_corpus']);
export type RetentionTier = z.infer<typeof RetentionTierSchema>;

export const CrawlSinkSchema = z.enum(['rust_uds', 'spool_only']);
export type CrawlSink = z.infer<typeof CrawlSinkSchema>;

export const CrawlCategorySchema = z.enum(['policy_doc', 'media_tone', 'osint_general']);
export type CrawlCategory = z.infer<typeof CrawlCategorySchema>;

export const KernelInitializeParamsSchema = z.object({
  contract_version: z.string(),
  client_version: z.string(),
  workspace: z.string(),
  data_home: z.string(),
  resource_home: z.string(),
  capabilities: z.array(z.string()).default([]),
  enable_uds: z.boolean().optional(),
  rust_uds_path: z.string().optional(),
  ipc_auth_token: z.string().optional(),
  model_dir: z.string().optional(),
});

export const KernelInitializeResultSchema = z.object({
  sidecar: z.string(),
  version: z.string(),
  contract_version: z.string(),
  schema_version: z.number().int(),
  capabilities: z.array(z.string()),
  uds_enabled: z.boolean().optional(),
  rust_uds_path: z.string().nullable().optional(),
});

export const KernelInternalAuthParamsSchema = z.object({
  token: z.string(),
  contract_version: z.string().optional(),
});

export const DbQueryParamsSchema = z.object({
  view: z.string(),
  filters: z.record(z.string(), z.unknown()).optional(),
  as_of: z.string().optional(),
  limit: z.number().int().positive().optional(),
  offset: z.number().int().nonnegative().optional(),
  order: z.enum(['asc', 'desc']).optional(),
});

export const KbSearchParamsSchema = z.object({
  query: z.string(),
  as_of: z.string(),
  top_k: z.number().int().positive().optional(),
  filters: z.record(z.string(), z.unknown()).optional(),
});

export const KernelDocIngestParamsSchema = z.object({
  spool_path: z.string().min(1),
  bundle_sha256: z.string().min(1),
  blobs_dir: z.string().nullable().optional(),
  retention_tier: RetentionTierSchema.nullable().optional(),
  cleanup_spool: z.boolean().nullable().optional(),
  idempotency_key: z.string().min(1),
});

export const KernelDocReadParamsSchema = z.object({
  uri: z.string().min(1),
  as_of: z.string().min(1),
  pit_strict: z.boolean().nullable().optional(),
  offset: z.number().int().nonnegative().nullable().optional(),
  limit: z.number().int().min(1).max(200).nullable().optional(),
  cursor: z.string().nullable().optional(),
});

export const KernelCrawlWatermarksParamsSchema = z.object({
  source_id: z.string().nullable().optional(),
  canonical_urls: z.array(z.string()).optional(),
});

export const KernelMediatoneComputeParamsSchema = z.object({
  as_of: z.string().min(1),
  domain: z.enum(['cn', 'global']).nullable().optional(),
  start: z.string().nullable().optional(),
  end: z.string().nullable().optional(),
  aggregation: z.enum(['mean', 'median']).nullable().optional(),
});

export const KernelArchiveCompactParamsSchema = z.object({
  prune_ephemeral_before: z.string().nullable().optional(),
  compact_vectors: z.boolean().nullable().optional(),
  checkpoint_duckdb: z.boolean().nullable().optional(),
  verify_cas: z.boolean().nullable().optional(),
  idempotency_key: z.string().min(1),
});

export const ToolsInvokeParamsSchema = z.object({
  tool: z.string(),
  params: z.record(z.string(), z.unknown()),
  idempotency_key: z.string().optional(),
});

export const EvalWilsoCiParamsSchema = z.object({
  k: z.number().int().nonnegative(),
  n: z.number().int().nonnegative(),
  z: z.number().positive().optional(),
});

export const EvalMeanCiParamsSchema = z.object({
  values: z.array(z.number()),
  z: z.number().positive().optional(),
});

export const CollectorInitializeParamsSchema = z.object({
  contract_version: z.string(),
  client_version: z.string(),
  workspace: z.string(),
  data_home: z.string(),
  resource_home: z.string(),
  capabilities: z.array(z.string()).default([]),
  rust_uds_path: z.string().optional(),
  ipc_auth_token: z.string().optional(),
});

export const CollectorSourcesProbeParamsSchema = z.object({
  source_id: z.string(),
  timeout_s: z.number().positive().optional(),
});

export const CollectorRunParamsSchema = z.object({
  source_id: z.string(),
  range: z.record(z.string(), z.unknown()).optional(),
  dry_run: z.boolean().optional(),
});

export const CollectorCrawlFetchParamsSchema = z.object({
  url: z.string().min(1),
  source_id: z.string().nullable().optional(),
  category: CrawlCategorySchema.nullable().optional(),
  domain: z.string().nullable().optional(),
  etag: z.string().nullable().optional(),
  last_modified: z.string().nullable().optional(),
  follow_attachments: z.boolean().nullable().optional(),
  retention_tier: RetentionTierSchema.nullable().optional(),
  sink: CrawlSinkSchema.nullable().optional(),
  idempotency_key: z.string().nullable().optional(),
});

export const CollectorCrawlBatchParamsSchema = z.object({
  job_id: z.string().min(1),
  source_ids: z.array(z.string()).optional(),
  seed_urls: z.array(z.string()).optional(),
  discovery: z.enum(['ledger', 'sitemap', 'feed', 'css_links', 'none']).nullable().optional(),
  allow_prefixes: z.array(z.string()).optional(),
  max_pages: z.number().int().min(1).max(500).nullable().optional(),
  max_depth: z.number().int().min(0).max(2).nullable().optional(),
  retention_tier: RetentionTierSchema.nullable().optional(),
  sink: CrawlSinkSchema.nullable().optional(),
});

export const CollectorCrawlTransformParamsSchema = z.object({
  input_kind: z.enum(['browser_capture', 'local_file']),
  url: z.string().min(1),
  raw_path: z.string().min(1),
  xhr_json_path: z.string().nullable().optional(),
  fetched_at: z.string().min(1),
  source_id: z.string().nullable().optional(),
  category: CrawlCategorySchema.nullable().optional(),
  domain: z.string().nullable().optional(),
  retention_tier: RetentionTierSchema.nullable().optional(),
  sink: CrawlSinkSchema.nullable().optional(),
  idempotency_key: z.string().nullable().optional(),
});

export const KERNEL_RPC_SCHEMAS = {
  initialize: { params: KernelInitializeParamsSchema, result: KernelInitializeResultSchema },
  'internal.auth': { params: KernelInternalAuthParamsSchema },
  'db.query': { params: DbQueryParamsSchema },
  'kb.search': { params: KbSearchParamsSchema },
  'doc.ingest': { params: KernelDocIngestParamsSchema },
  'doc.read': { params: KernelDocReadParamsSchema },
  'crawl.watermarks': { params: KernelCrawlWatermarksParamsSchema },
  'mediatone.compute': { params: KernelMediatoneComputeParamsSchema },
  'archive.compact': { params: KernelArchiveCompactParamsSchema },
  'tools.invoke': { params: ToolsInvokeParamsSchema },
  'eval.wilson_ci': { params: EvalWilsoCiParamsSchema },
  'eval.mean_ci': { params: EvalMeanCiParamsSchema },
} as const;

export const COLLECTOR_RPC_SCHEMAS = {
  initialize: { params: CollectorInitializeParamsSchema },
  'sources.probe': { params: CollectorSourcesProbeParamsSchema },
  'collect.run': { params: CollectorRunParamsSchema },
  'crawl.fetch': { params: CollectorCrawlFetchParamsSchema },
  'crawl.batch': { params: CollectorCrawlBatchParamsSchema },
  'crawl.transform': { params: CollectorCrawlTransformParamsSchema },
} as const;
