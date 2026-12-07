import fs from 'node:fs';
import path from 'node:path';
import type { AgentCitation, AgentMessage } from '@cbr-maw/contracts';
import { AciGate } from '../aci/gate.js';
import { loadRegistry } from '../prompts/registry.js';
import type { CoreRuntime } from '../runtime/context.js';
import { type ActiveAgentRun, newAgentMessageId } from './run-manager.js';

export type AgentStreamPacket = { event: string; data: unknown };

const TOOL_LABELS: Record<string, string> = {
  find: '检索资源',
  read: '读取内容',
  fetch: '外部抓取',
  note: '写入工作区',
  cite: '引用核验',
  propose: '提交提案',
  ask_human: '请求人工',
  tool_search: '发现工具',
  risk_measure: '风险度量',
  systemic_risk: '系统性风险',
  capital_flow: '资金流',
  funding_cost: '融资成本',
  scenario: '情景推演',
  forecast: '预测',
  knowledge_search: '知识检索',
  dimension_dispersion: '维度离散度',
  capital_linkage: '资本关联',
};

export function toolLabel(name: string) {
  return TOOL_LABELS[name] ?? name;
}

export function summarizeToolOutput(output: unknown): string {
  if (typeof output === 'string') return output.slice(0, 220);
  if (!output || typeof output !== 'object') return '完成';
  const r = output as Record<string, unknown>;
  if (r.ok === false) {
    const kind = typeof r.kind === 'string' ? r.kind : '工具失败';
    const reason = typeof r.reason === 'string' ? r.reason : '';
    return reason ? `${kind}：${reason}` : kind;
  }
  if (typeof r.summary === 'string' && r.summary.trim()) return r.summary;
  if (typeof r.filtered === 'boolean' && r.filtered) return '内容相关性偏低，已过滤';
  return '已返回结果';
}

function citationKind(handle: string): AgentCitation['kind'] {
  if (handle.startsWith('kb://')) return 'kb';
  if (handle.startsWith('mem://')) return 'memory';
  return 'card';
}

export function collectCitations(output: unknown): AgentCitation[] {
  if (!output || typeof output !== 'object') return [];
  const result: AgentCitation[] = [];
  const record = output as Record<string, unknown>;
  const handle = typeof record.handle === 'string' && record.handle.length > 0 ? record.handle : null;
  const summary = summarizeToolOutput(output);
  if (handle && !handle.startsWith('view://')) {
    result.push({
      id: handle,
      kind: citationKind(handle),
      title: summary.slice(0, 60) || handle,
      excerpt: summary.slice(0, 220),
      source: handle,
      score: null,
    });
  }
  const hits = Array.isArray(record.hits) ? record.hits : [];
  for (const hit of hits.slice(0, 3)) {
    if (!hit || typeof hit !== 'object') continue;
    const item = hit as Record<string, unknown>;
    const uri = typeof item.uri === 'string' ? item.uri : '';
    if (!uri || uri.startsWith('view://')) continue;
    const kind = typeof item.kind === 'string' ? item.kind : '';
    result.push({
      id: uri,
      kind: kind === 'memory' ? 'memory' : kind === 'kb' ? 'kb' : citationKind(uri),
      title: typeof item.title === 'string' ? item.title.slice(0, 60) : uri,
      excerpt: typeof item.excerpt === 'string' ? item.excerpt.slice(0, 220) : undefined,
      source: uri,
      score: typeof item.score === 'number' ? item.score : null,
    });
  }
  return result;
}

export function loadRolesAndGate(runtime: CoreRuntime) {
  const registry = loadRegistry(path.join(runtime.repoRoot, 'configs', 'prompts'));
  const rolesConfig = JSON.parse(
    fs.readFileSync(path.join(runtime.repoRoot, 'configs', 'roles.json'), 'utf8'),
  ) as { roles: ConstructorParameters<typeof AciGate>[0]['roles'] };
  return { registry, gate: new AciGate({ roles: rolesConfig.roles }) };
}

export function createEmptyRun(
  runtime: CoreRuntime,
  opts: {
    sessionId: string;
    userMessage: AgentMessage;
    phase: ActiveAgentRun['phase'];
    statusText: string;
  },
): ActiveAgentRun {
  const runId = `run_${newAgentMessageId()}`;
  const run: ActiveAgentRun = {
    runId,
    sessionId: opts.sessionId,
    assistantId: newAgentMessageId(),
    userMessage: opts.userMessage,
    controller: new AbortController(),
    phase: opts.phase,
    statusText: opts.statusText,
    startedAt: Date.now(),
    parts: [],
    content: '',
    retry: null,
    error: null,
    pendingAction: null,
    listeners: new Set(),
    done: Promise.resolve(),
    resolveDone: () => undefined,
  };
  run.done = new Promise<void>((resolve) => {
    run.resolveDone = resolve;
  });
  runtime.runManager.runs.set(runId, run);
  runtime.runManager.sessionRun.set(opts.sessionId, runId);
  runtime.sessions.setRunStatus(opts.sessionId, 'running', { unread: false });
  return run;
}

export async function* streamRunEvents(
  run: ActiveAgentRun,
  initial: AgentStreamPacket,
  signal?: AbortSignal,
): AsyncGenerator<AgentStreamPacket> {
  const queue: AgentStreamPacket[] = [initial];
  let wake: (() => void) | null = null;
  let closed = false;

  const listener = (event: string, data: unknown) => {
    if (closed) return;
    queue.push({ event, data });
    wake?.();
    wake = null;
  };
  run.listeners.add(listener);

  const onAbort = () => {
    closed = true;
    wake?.();
    wake = null;
  };
  signal?.addEventListener('abort', onAbort, { once: true });

  let finished = false;
  void run.done.finally(() => {
    finished = true;
    wake?.();
    wake = null;
  });

  try {
    while (!closed && (!finished || queue.length > 0)) {
      while (queue.length > 0) {
        yield queue.shift()!;
      }
      if (!closed && !finished) {
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
      }
    }
  } finally {
    closed = true;
    run.listeners.delete(listener);
    signal?.removeEventListener('abort', onAbort);
  }
}
