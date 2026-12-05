import type {
  A2uiMessage,
  AgentDreamResult,
  AgentMessage,
  AgentSession,
  AgentToolTrace,
  CampaignMeta,
  CardDelta,
  DecisionCard,
  InitStatus,
  LedgerStats,
  MonitorConfig,
  MonitorState,
  RunEvent,
} from '@cbr-maw/contracts';
import { createParser } from 'eventsource-parser';
import { resolveTransport } from './bridge.js';

/**
 * 统一请求层。
 *
 * 约定：
 * 1. 所有响应必须检查 ok，非 2xx 抛 ApiError，调用方只需 catch 一种类型。
 * 2. 默认 20s 超时；外部 AbortSignal 与超时共同生效，任一触发即中断。
 * 3. SSE 用 eventsource-parser 解析，不再手写 event:/data: 拆行。
 * 4. 传输层由 `lib/bridge.ts` 决定：桌面端走 utilityProcess 的 MessagePort 桥，
 *    只有开发态才回退同源 fetch；生产态无桥显式 `E_BRIDGE_NOT_READY`
 *    （harness-redesign §4 / D12）。
 */

export class ApiError extends Error {
  readonly status: number;
  readonly path: string;

  constructor(message: string, status: number, path: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.path = path;
  }
}

const DEFAULT_TIMEOUT = 20_000;

interface RequestOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  method?: string;
  body?: FormData | string;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { signal, timeoutMs = DEFAULT_TIMEOUT, body } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException('请求超时', 'TimeoutError')), timeoutMs);
  const onExternalAbort = () => controller.abort(signal?.reason);
  if (signal) {
    if (signal.aborted) controller.abort(signal.reason);
    else signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    const res = await resolveTransport().request(
      { method: options.method ?? 'GET', path, body },
      controller.signal,
    );
    if (res.status < 200 || res.status >= 300) {
      throw new ApiError(`请求失败（HTTP ${res.status}）`, res.status, path);
    }
    const text = res.text;
    if (!text) return undefined as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new ApiError('响应不是合法 JSON', res.status, path);
    }
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onExternalAbort);
  }
}

type SseHandler = (event: { event?: string; data: string }) => void;

async function streamSse(
  path: string,
  payload: unknown,
  signal: AbortSignal | undefined,
  onEvent: SseHandler,
) {
  const parser = createParser({ onEvent });
  const status = await resolveTransport().stream(
    { method: 'POST', path, body: JSON.stringify(payload) },
    signal,
    (chunk) => parser.feed(chunk),
  );
  parser.reset({ consume: true });
  if (status < 200 || status >= 300) {
    throw new ApiError(`流式请求失败（HTTP ${status}）`, status, path);
  }
}

function parseData<T>(raw: string): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export async function fetchInitStatus(): Promise<InitStatus> {
  return request<InitStatus>('/api/init/status');
}

export async function verifyLlmKey(payload: {
  apiKey?: string;
  provider?: string;
  baseUrl?: string;
  model?: string;
}): Promise<{ ok: boolean; latencyMs: number; model: string; error?: string }> {
  return request('/api/init/verify-key', {
    method: 'POST',
    body: JSON.stringify(payload),
    timeoutMs: 40_000,
  });
}

export async function fetchCampaigns(): Promise<CampaignMeta[]> {
  return request<CampaignMeta[]>('/api/campaigns');
}

export async function activateCampaign(id: string): Promise<{ ok: boolean; error?: string }> {
  return request(`/api/campaigns/${encodeURIComponent(id)}/activate`, { method: 'POST' });
}

export async function runInvestigationStream(params: {
  asOf: string;
  campaignId?: string;
  mode: string;
  signal?: AbortSignal;
  onEvent: (ev: RunEvent) => void;
  onCard: (card: DecisionCard) => void;
  onError: (msg: string) => void;
}) {
  await streamSse(
    '/api/investigations/run',
    { asOf: params.asOf, campaignId: params.campaignId, flags: { mode: params.mode } },
    params.signal,
    ({ event, data }) => {
      const parsed = parseData<Record<string, unknown>>(data);
      if (!parsed) return;
      if (event === 'run_event') params.onEvent(parsed as RunEvent);
      else if (event === 'decision_card') params.onCard(parsed as DecisionCard);
      else if (event === 'error') params.onError(String(parsed.message ?? '运行失败'));
    },
  );
}

// ---------------------------------------------------------------------------
// 研究单元 / 态势快照 / 统一召回 / ACI
// ---------------------------------------------------------------------------

export interface ResearchUnit {
  sessionId: string;
  asOf: string;
  pitStrict: boolean;
  recallScope: 'session' | 'domain' | 'global';
  workspaceDir: string;
  threadId: string;
  memoryNamespace: string;
  scope: { kind: 'domain' | 'asset' | 'region' | 'topic'; subjects: string[]; tags: string[] };
  situationSnapshotRef: string | null;
  focus: unknown;
}

export async function fetchResearchUnit(sessionId: string): Promise<ResearchUnit> {
  const data = await request<{ unit: ResearchUnit }>(`/api/agent/sessions/${sessionId}/research-unit`);
  return data.unit;
}

export async function updateResearchUnit(
  sessionId: string,
  patch: {
    as_of?: string;
    pit_strict?: boolean;
    recall_scope?: 'session' | 'domain' | 'global';
    scope?: Partial<ResearchUnit['scope']>;
    situation_snapshot_ref?: string | null;
  },
): Promise<{ session: AgentSession; unit: ResearchUnit }> {
  return request<{ session: AgentSession; unit: ResearchUnit }>(
    `/api/agent/sessions/${sessionId}/research-unit`,
    { method: 'PATCH', body: JSON.stringify(patch) },
  );
}

export async function fetchSituationSnapshot(
  asOf?: string,
): Promise<{ snapshot: Record<string, unknown> | null; error?: string }> {
  const qs = asOf ? `?as_of=${encodeURIComponent(asOf)}` : '';
  return request(`/api/situation/snapshot${qs}`);
}

export async function fetchSituationFocus(payload: {
  session_id: string;
  subjects?: string[];
  indicators?: string[];
  horizons?: number[];
  baseline?: string | null;
}): Promise<{ focus: Record<string, unknown> }> {
  return request('/api/situation/focus', { method: 'POST', body: JSON.stringify(payload) });
}

export async function recallKnowledge(payload: {
  query: string;
  scope?: 'session' | 'domain' | 'global';
  as_of?: string;
  pit_strict?: boolean;
  sources?: string[];
  mode?: 'hybrid' | 'semantic' | 'keyword';
  limit?: number;
}): Promise<{ hits: Array<Record<string, unknown>> }> {
  return request('/api/knowledge/recall', { method: 'POST', body: JSON.stringify(payload) });
}

export async function invokeAci(payload: {
  verb: 'read';
  session_id: string;
  input: Record<string, unknown>;
}): Promise<Record<string, unknown>> {
  return request('/api/aci/invoke', { method: 'POST', body: JSON.stringify(payload) });
}

// ---------------------------------------------------------------------------
// Agent 工作台
// ---------------------------------------------------------------------------

export async function fetchAgentSessions(): Promise<AgentSession[]> {
  const data = await request<{ sessions: AgentSession[] }>('/api/agent/sessions');
  return data.sessions ?? [];
}

export async function createAgentSession(title?: string): Promise<AgentSession> {
  const data = await request<{ session: AgentSession }>('/api/agent/sessions', {
    method: 'POST',
    body: JSON.stringify({ title }),
  });
  return data.session;
}

export interface AgentSessionDetail {
  session: AgentSession;
  messages: AgentMessage[];
  events: Array<Record<string, unknown>>;
}

export async function fetchAgentSession(id: string): Promise<AgentSessionDetail> {
  return request<AgentSessionDetail>(`/api/agent/sessions/${encodeURIComponent(id)}`);
}

export async function updateAgentSession(
  id: string,
  patch: { title?: string; pinned?: boolean },
): Promise<AgentSession> {
  const data = await request<{ session: AgentSession }>(`/api/agent/sessions/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
  return data.session;
}

export async function deleteAgentSession(id: string): Promise<{ ok: boolean }> {
  return request(`/api/agent/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export interface AgentMemoryResponse {
  res?: { hits?: Array<Record<string, unknown>> };
  stats?: Record<string, unknown>;
  error?: string;
}

export async function fetchAgentMemory(q: string, asOf?: string, topK = 20): Promise<AgentMemoryResponse> {
  const params = new URLSearchParams({ q, top_k: String(topK) });
  if (asOf) params.set('as_of', asOf);
  return request(`/api/agent/memory?${params.toString()}`);
}

export interface AgentDreamResponse extends Partial<AgentDreamResult> {
  window?: Record<string, unknown>;
  performance?: Record<string, unknown>;
  cases?: number;
  limitations?: string[];
  backfilled_days?: number;
  stats?: Record<string, unknown>;
}

export async function runAgentDream(payload: {
  as_of?: string;
  lookback_days?: number;
  horizon?: number;
  session_id?: string;
}): Promise<AgentDreamResponse> {
  return request('/api/agent/dream', { method: 'POST', body: JSON.stringify(payload), timeoutMs: 150_000 });
}

export async function fetchAgentSuggestions(params: {
  asOf: string;
  pageContext?: {
    space: string;
    title: string;
    facts: Array<{ label: string; value: string }>;
  };
  contextCard?: DecisionCard | null;
}): Promise<{ ok: boolean; questions: string[]; error?: string }> {
  return request('/api/agent/suggestions', {
    method: 'POST',
    body: JSON.stringify(params),
    timeoutMs: 40_000,
  });
}

export async function streamAgentChat(params: {
  sessionId?: string;
  question: string;
  contextCard?: DecisionCard | null;
  asOf?: string;
  pageContext?: {
    space: string;
    title: string;
    facts: Array<{ label: string; value: string }>;
  };
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  signal?: AbortSignal;
  onSession: (s: AgentSession) => void;
  onTool: (t: AgentToolTrace) => void;
  onDelta: (d: string) => void;
  onA2ui: (m: A2uiMessage) => void;
  onDone: (payload: { message: AgentMessage; session: AgentSession }) => void;
  onError: (msg: string) => void;
}) {
  await streamSse(
    '/api/agent/chat',
    {
      sessionId: params.sessionId,
      question: params.question,
      contextCard: params.contextCard,
      asOf: params.asOf,
      pageContext: params.pageContext,
      history: params.history,
    },
    params.signal,
    ({ event, data }) => {
      const parsed = parseData<Record<string, unknown>>(data);
      if (!parsed) return;
      if (event === 'session') params.onSession(parsed.session as AgentSession);
      else if (event === 'tool') params.onTool(parsed as unknown as AgentToolTrace);
      else if (event === 'text_delta') params.onDelta(String(parsed.delta ?? ''));
      else if (event === 'a2ui') params.onA2ui(parsed as unknown as A2uiMessage);
      else if (event === 'done')
        params.onDone(parsed as unknown as { message: AgentMessage; session: AgentSession });
      else if (event === 'error') params.onError(String(parsed.message ?? '对话失败'));
    },
  );
}

export interface StewardConfig {
  enabled: boolean;
  intervalMinutes: number;
  probeTimeoutS: number;
  allowlist: string[];
  autoCollect: boolean;
  maxCollectPerRun: number;
}

export interface AgentRuntimeStatus {
  harness: 'pi' | 'builtin';
  ready: boolean;
  error: string | null;
  model: string;
  active_sessions: number;
}

export async function fetchAgentRuntime(): Promise<AgentRuntimeStatus> {
  return request<AgentRuntimeStatus>('/api/agent/runtime');
}

export interface StewardSnapshot {
  config: StewardConfig;
  state: {
    running: boolean;
    last_run_at: string | null;
    last_results: Array<Record<string, unknown>>;
  };
  audit: Array<Record<string, unknown>>;
}

export async function fetchSteward(): Promise<StewardSnapshot> {
  return request<StewardSnapshot>('/api/steward');
}

export async function updateSteward(patch: Partial<StewardConfig>): Promise<{ config: StewardConfig }> {
  return request('/api/steward', { method: 'PUT', body: JSON.stringify(patch) });
}

export async function runStewardNow(): Promise<{
  ok: boolean;
  ran?: boolean;
  count?: number;
  reason?: string;
}> {
  return request('/api/steward/run', { method: 'POST', timeoutMs: 180_000 });
}

export async function uploadDroppedFile(file: File) {
  const fd = new FormData();
  fd.append('file', file);
  return request<{ summary?: string; ok?: boolean; error?: string }>('/api/files/upload', {
    method: 'POST',
    body: fd,
    timeoutMs: 120_000,
  });
}

/** 提交 HITL 裁决。 */
export async function submitHitl(
  runId: string,
  status: 'approved' | 'rejected' | 'overridden',
): Promise<DecisionCard | { error: string }> {
  return request(`/api/investigations/${encodeURIComponent(runId)}/hitl`, {
    method: 'POST',
    body: JSON.stringify({ status }),
  });
}

/** A2UI 动作门卫：幂等键由组件携带，服务端去重。 */
export async function submitA2uiAction(actionId: string, idempotencyKey: string) {
  return request<{ ok: boolean; deduplicated?: boolean; error?: string }>('/api/a2ui/action', {
    method: 'POST',
    body: JSON.stringify({ action_id: actionId, idempotency_key: idempotencyKey }),
  });
}

export interface InvestigationSummary {
  run_id: string;
  as_of: string;
  campaign_id?: string;
  mode: string;
  risk_level: string;
  headline: string;
  created_at: string;
}

export async function fetchInvestigations(): Promise<InvestigationSummary[]> {
  return request<InvestigationSummary[]>('/api/investigations');
}

export interface LibrarySourcesResponse {
  list?: { sources?: Array<Record<string, unknown>> };
  health?: { entries?: Array<Record<string, unknown>> };
}

export async function fetchLibrarySources(): Promise<LibrarySourcesResponse> {
  return request<LibrarySourcesResponse>('/api/library/sources');
}

export async function fetchInvestigation(runId: string): Promise<DecisionCard> {
  return request<DecisionCard>(`/api/investigations/${encodeURIComponent(runId)}`);
}

/** 过程板历史回放：服务端落盘的 RunEvent 序列。 */
export async function fetchRunEvents(runId: string): Promise<RunEvent[]> {
  const data = await request<{ events: RunEvent[] }>(
    `/api/investigations/${encodeURIComponent(runId)}/events`,
  );
  return data.events ?? [];
}

/** 简报导出：PRD 要求 md / json / jsonl。 */
export function briefUrl(runId: string, format: 'md' | 'json' | 'jsonl' = 'md'): string {
  return `/api/brief/${encodeURIComponent(runId)}?format=${format}`;
}

export interface DataCard {
  series_id: string;
  name?: string;
  source?: string;
  frequency?: string;
  coverage_start?: string;
  coverage_end?: string;
  release_lag_days?: number;
  pit_grade?: string;
  unit?: string;
  notes?: string;
}

export async function fetchDataCards(
  asOf: string,
): Promise<{ as_of: string; cards: DataCard[]; error?: string }> {
  return request(`/api/data-cards?as_of=${encodeURIComponent(asOf)}`);
}

export interface TutorialStatus {
  active: boolean;
  demo_loaded: boolean;
  workspace: string;
}

export async function fetchTutorialStatus(): Promise<TutorialStatus> {
  return request<TutorialStatus>('/api/tutorial/status');
}

export async function startTutorialSession(): Promise<{
  ok: boolean;
  error?: string;
  series_count?: number;
}> {
  return request('/api/tutorial/start', { method: 'POST', body: '{}', timeoutMs: 60_000 });
}

export async function finishTutorialSession(): Promise<{
  ok: boolean;
  demo_removed?: boolean;
  error?: string;
}> {
  return request('/api/tutorial/finish', { method: 'POST' });
}

export interface MonitorSnapshotResponse {
  state: MonitorState;
  config: MonitorConfig;
  latest: DecisionCard | null;
  delta: CardDelta | null;
  ledger: { entries: Array<Record<string, unknown>>; stats: LedgerStats };
  events: Array<{ title: string; body: string; runId: string; level: string; ts: string }>;
  dataHome?: string;
}

export async function fetchMonitor(): Promise<MonitorSnapshotResponse> {
  return request<MonitorSnapshotResponse>('/api/monitor');
}

export interface UsageSummary {
  today: { tokens: number; runTokens: number; chatTokens: number; runs: number };
  total: { tokens: number; runs: number; sessions: number };
  lastRunAt: string | null;
}

/** 全局用量：研判轨迹 + AI 会话的 token 汇总。 */
export async function fetchUsage(): Promise<UsageSummary> {
  return request<UsageSummary>('/api/usage');
}

export async function updateMonitorConfig(
  patch: Partial<MonitorConfig>,
): Promise<{ ok: boolean; config?: MonitorConfig; error?: string }> {
  return request('/api/monitor/config', { method: 'PUT', body: JSON.stringify(patch) });
}

export async function triggerSweep(): Promise<{ ok: boolean; ran: boolean; reason: string }> {
  return request('/api/monitor/sweep', { method: 'POST', timeoutMs: 120_000 });
}

export async function triggerIntraday(): Promise<{
  ok: boolean;
  ran: boolean;
  reason: string;
  escalated: boolean;
}> {
  return request('/api/monitor/intraday', { method: 'POST', timeoutMs: 120_000 });
}

export async function triggerCollectAll(asOf?: string): Promise<{
  ok: boolean;
  results: Array<{ source_id: string; ok: boolean; rows?: number; error?: string }>;
}> {
  return request('/api/collect/all', {
    method: 'POST',
    body: JSON.stringify({ as_of: asOf }),
    timeoutMs: 180_000,
  });
}

export async function triggerKbIndex(force = false): Promise<{ ok: boolean; error?: string }> {
  return request('/api/kb/index', {
    method: 'POST',
    body: JSON.stringify({ force }),
    timeoutMs: 180_000,
  });
}

export interface Annotation {
  id: string;
  run_id: string;
  target: 'card' | 'role' | 'evidence';
  target_id: string;
  text: string;
  author: string;
  created_at: string;
}

export interface ReviewRecord {
  id: string;
  run_id: string;
  decision: 'approved' | 'rejected' | 'overridden';
  comment: string;
  reviewer: string;
  created_at: string;
}

export async function fetchAnnotations(
  runId: string,
): Promise<{ annotations: Annotation[]; reviews: ReviewRecord[] }> {
  return request(`/api/investigations/${encodeURIComponent(runId)}/annotations`);
}

export async function addAnnotation(
  runId: string,
  payload: { target: Annotation['target']; target_id: string; text: string; author?: string },
): Promise<{ ok: boolean; annotation?: Annotation; error?: string }> {
  return request(`/api/investigations/${encodeURIComponent(runId)}/annotations`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function addReview(
  runId: string,
  payload: { decision: ReviewRecord['decision']; comment?: string; reviewer?: string },
): Promise<{ ok: boolean; review?: ReviewRecord; error?: string }> {
  return request(`/api/investigations/${encodeURIComponent(runId)}/review`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

/** 自包含案卷下载地址（单文件，含原始观测与哈希校验）。 */
export function caseFileUrl(runId: string): string {
  return `/api/investigations/${encodeURIComponent(runId)}/case-file`;
}

export interface UploadMapping {
  file: string;
  series_id: string;
  rows: number;
  release_time_rule: string;
  mapping_basis?: string;
}

export interface UploadPreview {
  ok: boolean;
  upload_id?: string;
  file_name?: string;
  accepted?: UploadMapping[];
  rejected?: Array<{ file?: string; reason: string }>;
  error?: string;
}

export async function previewUpload(file: File, asOf?: string): Promise<UploadPreview> {
  const fd = new FormData();
  fd.append('file', file);
  const q = asOf ? `?as_of=${encodeURIComponent(asOf)}` : '';
  return request(`/api/upload/preview${q}`, { method: 'POST', body: fd, timeoutMs: 120_000 });
}

export async function commitUpload(payload: {
  upload_id: string;
  overrides?: Record<string, string>;
  as_of?: string;
}): Promise<{
  ok: boolean;
  persisted?: Array<{ series_id: string; db_rows: number }>;
  failures?: Array<{ series_id: string; reason: string }>;
  rows?: number;
  error?: string;
}> {
  return request('/api/upload/commit', {
    method: 'POST',
    body: JSON.stringify(payload),
    timeoutMs: 120_000,
  });
}

export interface SeriesMeta {
  series_id: string;
  name?: string;
  unit?: string;
  frequency?: string;
}

export async function fetchSeriesCatalog(): Promise<SeriesMeta[]> {
  const data = await request<{ series: SeriesMeta[] }>('/api/series/catalog');
  return data.series ?? [];
}

export interface SituationDimension {
  value?: number;
  weight?: number | null;
  name?: string;
}

export interface SituationCoverage {
  tier: 'official' | 'reference' | 'insufficient';
  dimsCovered: number;
  dimsTotal: number;
  ratio: number;
  alertEligible: boolean;
  ledgerEligible: boolean;
  label: string;
  gaps: Array<{ dimension: string; reason: string; action: 'collect' | 'upload' }>;
}

export interface SituationOverview {
  cfsi?: {
    cfsi?: number;
    level?: string;
    percentile?: number;
    tau?: number;
    dims?: Record<string, SituationDimension>;
    missing_dims?: string[];
    limitations?: string[];
  } | null;
  history?: { rows?: Array<Record<string, unknown>> };
  latest?: DecisionCard | null;
  investigations?: InvestigationSummary[];
  coverage?: SituationCoverage | null;
  error?: string;
}

export async function fetchSituationOverview(asOf: string): Promise<SituationOverview> {
  return request(`/api/situation/overview?as_of=${encodeURIComponent(asOf)}`);
}

export type BrainstormRole = 'proposer' | 'challenger' | 'devils_advocate' | 'moderator';

export interface BrainstormMessageView {
  id: string;
  thread_id: string;
  role: BrainstormRole;
  source_session: string;
  content: string;
  level: 'hypothesis';
  evidence_uris: string[];
  created_at: string;
}

export interface BrainstormThreadView {
  id: string;
  topic: string;
  as_of: string;
  pit_strict: boolean;
  max_turns: number;
  max_tokens: number;
  turns: number;
  tokens_used: number;
  messages: BrainstormMessageView[];
  status: 'open' | 'closed';
}

/** 开启 Brainstorm 群聊线程（写侧沙箱，§9.2）。 */
export async function openBrainstormThread(input: {
  session_id: string;
  topic: string;
  max_turns?: number;
  max_tokens?: number;
}): Promise<{ thread: BrainstormThreadView }> {
  return request('/api/brainstorm/threads', { method: 'POST', body: JSON.stringify(input) });
}

/** 追加一条沙箱发言（level 恒为 hypothesis，绝不自动晋升）。 */
export async function postBrainstormMessage(
  threadId: string,
  input: {
    role: BrainstormRole;
    source_session: string;
    content: string;
    evidence_uris?: string[];
  },
): Promise<{ ok: boolean; message?: BrainstormMessageView; reason?: string }> {
  return request(`/api/brainstorm/threads/${encodeURIComponent(threadId)}/post`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

/** 半透膜晋升：把某条沙箱发言提为正式提案（进收件箱人审）。 */
export async function promoteBrainstormMessage(
  threadId: string,
  input: { message_id: string; role?: string },
): Promise<{ ok: boolean; proposal_id?: string; reason?: string }> {
  return request(`/api/brainstorm/threads/${encodeURIComponent(threadId)}/promote`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}
