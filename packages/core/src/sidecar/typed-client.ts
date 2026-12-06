import type {
  EvalPredictionResult,
  MeanIntervalResult,
  PairedCiResult,
  WilsonIntervalResult,
} from '@cbr-maw/contracts';
import type { SidecarSupervisor } from './supervisor.js';

export class KernelClient {
  constructor(private readonly supervisor: SidecarSupervisor) {}

  get raw(): SidecarSupervisor {
    return this.supervisor;
  }

  dbQuery<T = Record<string, unknown>>(params: {
    view: string;
    filters?: Record<string, unknown>;
    as_of?: string;
    limit?: number;
    offset?: number;
    order?: 'asc' | 'desc';
  }): Promise<{ columns: string[]; rows: T[]; as_of?: string; truncated: boolean }> {
    return this.supervisor.request('db.query', params);
  }

  dbWrite(params: { table: string; rows: unknown[]; idempotency_key: string }): Promise<{ written: number }> {
    return this.supervisor.request('db.write', params);
  }

  pitIngest(params: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.supervisor.request('pit.ingest', params, 120_000);
  }

  kbIndex(params: { corpus_dir: string; force?: boolean }): Promise<{ documents: number; chunks: number }> {
    return this.supervisor.request('kb.index', params, 120_000);
  }

  kbSearch(params: {
    query: string;
    as_of: string;
    top_k?: number;
    filters?: Record<string, unknown>;
  }): Promise<{ hits: Array<Record<string, unknown>> }> {
    return this.supervisor.request('kb.search', params);
  }

  docIngest(params: {
    spool_path: string;
    bundle_sha256: string;
    blobs_dir?: string | null;
    retention_tier?: 'ephemeral_snap' | 'session_pinned' | 'permanent_corpus' | null;
    cleanup_spool?: boolean | null;
    idempotency_key: string;
  }): Promise<Record<string, unknown>> {
    return this.supervisor.request('doc.ingest', params, 120_000);
  }

  docRead(params: {
    uri: string;
    as_of: string;
    pit_strict?: boolean;
    offset?: number;
    limit?: number;
    cursor?: string | null;
  }): Promise<Record<string, unknown>> {
    return this.supervisor.request('doc.read', params);
  }

  crawlWatermarks(
    params: { source_id?: string | null; canonical_urls?: string[] } = {},
  ): Promise<{ watermarks: Array<Record<string, unknown>> }> {
    return this.supervisor.request('crawl.watermarks', params);
  }

  mediatoneCompute(params: {
    as_of: string;
    domain?: 'cn' | 'global' | null;
    start?: string | null;
    end?: string | null;
    aggregation?: 'mean' | 'median' | null;
  }): Promise<Record<string, unknown>> {
    return this.supervisor.request('mediatone.compute', params, 60_000);
  }

  archiveCompact(params: {
    prune_ephemeral_before?: string | null;
    compact_vectors?: boolean | null;
    checkpoint_duckdb?: boolean | null;
    verify_cas?: boolean | null;
    idempotency_key: string;
  }): Promise<Record<string, unknown>> {
    return this.supervisor.request('archive.compact', params, 60_000);
  }

  seriesSuggest(params: { q: string; limit?: number }): Promise<{
    suggestions: Array<{ series_id: string; name?: string; score?: number }>;
  }> {
    return this.supervisor.request('series.suggest', params);
  }

  workspaceInfo(): Promise<Record<string, unknown>> {
    return this.supervisor.request('workspace.info', {});
  }

  workspaceMigrate(params: { target_version: number }): Promise<{ from: number; to: number }> {
    return this.supervisor.request('workspace.migrate', params);
  }

  featuresBuild(params: { series_ids: string[]; as_of: string }): Promise<Record<string, unknown>> {
    return this.supervisor.request('features.build', params, 60_000);
  }

  signalCompute(params: { as_of: string }): Promise<Record<string, unknown>> {
    return this.supervisor.request('signal.compute', params);
  }

  cfsiCompute(params: { as_of: string }): Promise<Record<string, unknown>> {
    return this.supervisor.request('cfsi.compute', params);
  }

  toolsInvoke(params: {
    tool: string;
    params: Record<string, unknown>;
    idempotency_key?: string;
  }): Promise<{ evidence: Record<string, unknown> }> {
    return this.supervisor.request('tools.invoke', params, 60_000);
  }

  evalPrediction(params: Record<string, unknown>): Promise<EvalPredictionResult> {
    return this.supervisor.request('eval.prediction', params, 60_000);
  }

  evalPairedCi(params: {
    a: number[];
    b: number[];
    n_bootstrap?: number;
    seed?: number;
  }): Promise<PairedCiResult> {
    return this.supervisor.request('eval.paired_ci', params);
  }

  evalWilsonCi(params: { k: number; n: number; z?: number }): Promise<WilsonIntervalResult> {
    return this.supervisor.request('eval.wilson_ci', params);
  }

  evalMeanCi(params: { values: number[]; z?: number }): Promise<MeanIntervalResult> {
    return this.supervisor.request('eval.mean_ci', params);
  }

  memoryUpsert(params: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.supervisor.request('memory.upsert', params);
  }

  memorySearch(params: Record<string, unknown>): Promise<{ hits: Array<Record<string, unknown>> }> {
    return this.supervisor.request('memory.search', params);
  }

  memoryStats(): Promise<Record<string, unknown>> {
    return this.supervisor.request('memory.stats', {});
  }

  reflectionShallow(params: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.supervisor.request('reflection.shallow', params);
  }

  reflectionDeep(params: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.supervisor.request('reflection.deep', params, 60_000);
  }

  kernelHash(params: { payload: unknown; kind: 'inputs_hash' | 'evidence_id' | 'evidence_hash' }): Promise<{
    hash: string;
  }> {
    return this.supervisor.request('kernel.hash', params);
  }

  switchWorkspace(workspace: string): Promise<void> {
    return this.supervisor.switchWorkspace(workspace);
  }

  shutdown(timeoutMs = 60_000): Promise<void> {
    return this.supervisor.shutdown(timeoutMs);
  }
}

export class CollectorClient {
  constructor(private readonly supervisor: SidecarSupervisor) {}

  get raw(): SidecarSupervisor {
    return this.supervisor;
  }

  sourcesList(
    params: { include_disabled?: boolean } = {},
  ): Promise<{ sources: Array<Record<string, unknown>> }> {
    return this.supervisor.request('sources.list', params);
  }

  sourcesProbe(params: { source_id: string; timeout_s?: number }): Promise<Record<string, unknown>> {
    return this.supervisor.request('sources.probe', params);
  }

  sourcesHealth(): Promise<{ entries: Array<Record<string, unknown>> }> {
    return this.supervisor.request('sources.health', {});
  }

  collectRun(params: {
    source_id: string;
    range?: Record<string, unknown>;
    dry_run?: boolean;
  }): Promise<Record<string, unknown>> {
    return this.supervisor.request('collect.run', params, 120_000);
  }

  inboxIngest(params: {
    path: string;
    declared_source?: string;
    as_of?: string;
  }): Promise<Record<string, unknown>> {
    return this.supervisor.request('inbox.ingest', params, 120_000);
  }

  eventsPoll(params: { job_id?: string } = {}): Promise<{ events: Array<Record<string, unknown>> }> {
    return this.supervisor.request('events.poll', params);
  }

  crawlFetch(params: {
    url: string;
    source_id?: string | null;
    category?: 'policy_doc' | 'media_tone' | 'osint_general' | null;
    domain?: string | null;
    etag?: string | null;
    last_modified?: string | null;
    follow_attachments?: boolean | null;
    retention_tier?: 'ephemeral_snap' | 'session_pinned' | 'permanent_corpus' | null;
    sink?: 'rust_uds' | 'spool_only' | null;
    idempotency_key?: string | null;
  }): Promise<Record<string, unknown>> {
    return this.supervisor.request('crawl.fetch', params, 60_000);
  }

  crawlBatch(params: {
    job_id: string;
    source_ids?: string[];
    seed_urls?: string[];
    discovery?: 'ledger' | 'sitemap' | 'feed' | 'css_links' | 'none' | null;
    allow_prefixes?: string[];
    max_pages?: number | null;
    max_depth?: number | null;
    retention_tier?: 'ephemeral_snap' | 'session_pinned' | 'permanent_corpus' | null;
    sink?: 'rust_uds' | 'spool_only' | null;
  }): Promise<Record<string, unknown>> {
    return this.supervisor.request('crawl.batch', params, 180_000);
  }

  crawlTransform(params: {
    input_kind: 'browser_capture' | 'local_file';
    url: string;
    raw_path: string;
    xhr_json_path?: string | null;
    fetched_at: string;
    source_id?: string | null;
    category?: 'policy_doc' | 'media_tone' | 'osint_general' | null;
    domain?: string | null;
    retention_tier?: 'ephemeral_snap' | 'session_pinned' | 'permanent_corpus' | null;
    sink?: 'rust_uds' | 'spool_only' | null;
    idempotency_key?: string | null;
  }): Promise<Record<string, unknown>> {
    return this.supervisor.request('crawl.transform', params, 60_000);
  }

  shutdown(timeoutMs = 60_000): Promise<void> {
    return this.supervisor.shutdown(timeoutMs);
  }
}
