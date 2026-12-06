import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AnalysisMode,
  DecisionCard,
  InterruptPayload,
  ResumeCommand,
  RoleId,
  RoleStreamEvent,
  RunEvent,
  StageSnapshot,
  TopologyPatchEvent,
} from '@cbr-maw/contracts';
import { AblationFlagsSchema, CONTRACT_VERSION } from '@cbr-maw/contracts';
import {
  type AnnotationTarget,
  buildCaseFile,
  digestCaseFile,
  type ReviewDecision,
} from '../collab/annotations.js';
import { exportDecisionBriefMarkdown } from '../export/brief.js';
import type { CoreRuntime } from '../runtime/context.js';
import { InvestigationStoppedError } from './orchestrator.js';
import { listSuspendedRuns, pushSteeringDirective } from './steering-store.js';

export type InvestigationStreamItem =
  | { event: 'run_event'; data: RunEvent }
  | { event: 'stage_snapshot'; data: StageSnapshot }
  | { event: 'role_stream'; data: RoleStreamEvent }
  | { event: 'topology_patch'; data: TopologyPatchEvent }
  | { event: 'interrupt'; data: InterruptPayload }
  | { event: 'decision_card'; data: DecisionCard }
  | { event: 'error'; data: { message: string; stopped: boolean; run_id: string; thread_id?: string } };

export async function* streamInvestigation(
  runtime: CoreRuntime,
  input: {
    asOf: string;
    campaignId?: string;
    threadId?: string;
    mode?: AnalysisMode;
    weak_evidence?: boolean;
    flags?: Record<string, unknown>;
    resumeCommand?: ResumeCommand;
    abortSignal?: AbortSignal;
  },
): AsyncGenerator<InvestigationStreamItem> {
  const flags = AblationFlagsSchema.parse({
    mode: input.mode ?? 'collaborative',
    weak_evidence: input.weak_evidence ?? false,
    ...(input.flags ?? {}),
  });

  const threadId = input.threadId ?? `thr_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const queue: InvestigationStreamItem[] = [];
  let wake: (() => void) | null = null;
  const push = (item: InvestigationStreamItem) => {
    queue.push(item);
    wake?.();
    wake = null;
  };

  const snapshots: StageSnapshot[] = [];
  let runId = '';
  let lastStreamAt = 0;
  const pendingStreams: RoleStreamEvent[] = [];
  const flushStreams = () => {
    if (pendingStreams.length === 0) return;
    for (const ev of pendingStreams.splice(0, pendingStreams.length)) {
      push({ event: 'role_stream', data: ev });
    }
    lastStreamAt = Date.now();
  };

  let finished = false;
  const task = runtime.orchestrator
    .runInteractive({
      asOf: input.asOf,
      campaignId: input.campaignId,
      threadId,
      flags,
      resumeCommand: input.resumeCommand,
      abortSignal: input.abortSignal,
      onEvent: async (ev) => {
        runId = ev.run_id;
        try {
          const runDir = path.join(runtime.dataHome, 'runs');
          fs.mkdirSync(runDir, { recursive: true });
          fs.appendFileSync(path.join(runDir, `${ev.run_id}.jsonl`), `${JSON.stringify(ev)}\n`, 'utf8');
        } catch {
          /* 记录失败不应中断研判。 */
        }
        push({ event: 'run_event', data: ev });
      },
      onSnapshot: async (snap) => {
        const index = snapshots.findIndex((item) => item.stage === snap.stage);
        if (index >= 0) snapshots[index] = snap;
        else snapshots.push(snap);
        push({ event: 'stage_snapshot', data: snap });
      },
      onRoleStream: async (ev) => {
        pendingStreams.push(ev);
        if (Date.now() - lastStreamAt < 60) return;
        flushStreams();
      },
      onTopology: (patch) => {
        try {
          const topoDir = path.join(runtime.dataHome, 'traces');
          fs.mkdirSync(topoDir, { recursive: true });
          fs.appendFileSync(
            path.join(topoDir, `${patch.run_id}.topology.jsonl`),
            `${JSON.stringify(patch)}\n`,
            'utf8',
          );
        } catch {
          /* 拓扑留痕失败不阻断流程 */
        }
        push({ event: 'topology_patch', data: patch });
      },
    })
    .then((result) => {
      flushStreams();
      if (result.status === 'interrupted') {
        push({ event: 'interrupt', data: result.interrupt });
        return;
      }
      const card = result.card;
      try {
        const traceDir = path.join(runtime.dataHome, 'traces');
        fs.mkdirSync(traceDir, { recursive: true });
        fs.writeFileSync(
          path.join(traceDir, `${card.run_id}.snapshots.json`),
          JSON.stringify({ run_id: card.run_id, snapshots }, null, 2),
          'utf8',
        );
      } catch {
        /* 快照落盘失败不改变本次结论。 */
      }
      push({ event: 'decision_card', data: card });
    })
    .catch((err) => {
      const stopped = err instanceof InvestigationStoppedError;
      push({
        event: 'error',
        data: {
          message: stopped ? '已停止，断点已保存可恢复' : err instanceof Error ? err.message : String(err),
          stopped,
          run_id: runId,
          thread_id: threadId,
        },
      });
    })
    .finally(() => {
      finished = true;
      wake?.();
      wake = null;
    });

  while (!finished || queue.length > 0) {
    while (queue.length > 0) {
      yield queue.shift()!;
    }
    if (!finished) {
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
    }
  }
  await task;
}

export function listInvestigations(runtime: CoreRuntime) {
  const dir = path.join(runtime.dataHome, 'traces');
  if (!fs.existsSync(dir)) return [];
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json') && !f.endsWith('.snapshots.json'))
    .sort()
    .reverse()
    .slice(0, 30);
  return files.flatMap((f) => {
    try {
      const card = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as DecisionCard;
      return [
        {
          run_id: card.run_id,
          as_of: card.as_of,
          campaign_id: card.campaign_id,
          mode: card.mode,
          risk_level: card.risk_level,
          headline: card.headline,
          created_at: card.created_at,
        },
      ];
    } catch {
      return [];
    }
  });
}

export function getInvestigationCard(runtime: CoreRuntime, runId: string): DecisionCard | null {
  const p = path.join(runtime.dataHome, 'traces', `${runId}.json`);
  if (!fs.existsSync(p)) return null;
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8')) as DecisionCard;
  } catch {
    return null;
  }
}

export function getInvestigationSnapshots(runtime: CoreRuntime, runId: string) {
  const p = path.join(runtime.dataHome, 'traces', `${runId}.snapshots.json`);
  if (!fs.existsSync(p)) return { run_id: runId, snapshots: [] as StageSnapshot[] };
  try {
    const data = JSON.parse(fs.readFileSync(p, 'utf8')) as { snapshots?: StageSnapshot[] };
    return { run_id: runId, snapshots: data.snapshots ?? [] };
  } catch {
    return { run_id: runId, snapshots: [] as StageSnapshot[] };
  }
}

export function getInvestigationEvents(runtime: CoreRuntime, runId: string) {
  const p = path.join(runtime.dataHome, 'runs', `${runId}.jsonl`);
  if (!fs.existsSync(p)) return { events: [] as RunEvent[] };
  try {
    const events = fs
      .readFileSync(p, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as RunEvent)
      .slice(-5000);
    return { events };
  } catch {
    return { events: [] as RunEvent[] };
  }
}

export function updateInvestigationHitl(
  runtime: CoreRuntime,
  runId: string,
  status: 'approved' | 'rejected' | 'overridden',
): DecisionCard | { error: string } {
  const p = path.join(runtime.dataHome, 'traces', `${runId}.json`);
  if (!fs.existsSync(p)) return { error: '未找到研判记录' };
  const card = JSON.parse(fs.readFileSync(p, 'utf8')) as DecisionCard;
  card.hitl_status = status;
  fs.writeFileSync(p, JSON.stringify(card, null, 2), 'utf8');
  return card;
}

export async function listInvestigationAnnotations(runtime: CoreRuntime, runId: string) {
  try {
    return {
      annotations: await runtime.annotations.list(runId),
      reviews: await runtime.annotations.listReviews(runId),
    };
  } catch (err) {
    return {
      annotations: [],
      reviews: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function addInvestigationAnnotation(
  runtime: CoreRuntime,
  input: {
    runId: string;
    target: AnnotationTarget;
    targetId: string;
    text: string;
    author?: string;
    quote?: string;
    anchorId?: string;
    parentId?: string;
  },
) {
  if (!input.text.trim()) return { ok: false, error: '标注内容不能为空' };
  try {
    const annotation = await runtime.annotations.add({
      runId: input.runId,
      target: input.target,
      targetId: input.targetId,
      text: input.text,
      author: input.author,
      quote: input.quote,
      anchorId: input.anchorId,
      parentId: input.parentId,
    });
    return { ok: true, annotation };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function setInvestigationAnnotationStatus(
  runtime: CoreRuntime,
  input: { runId: string; annotationId: string; status: 'open' | 'resolved' },
) {
  try {
    await runtime.annotations.setStatus(input);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function addInvestigationReview(
  runtime: CoreRuntime,
  input: { runId: string; decision: ReviewDecision; comment?: string; reviewer?: string },
) {
  try {
    const review = await runtime.annotations.addReview({
      runId: input.runId,
      decision: input.decision,
      comment: input.comment,
      reviewer: input.reviewer,
    });
    const p = path.join(runtime.dataHome, 'traces', `${input.runId}.json`);
    if (fs.existsSync(p)) {
      const card = JSON.parse(fs.readFileSync(p, 'utf8')) as DecisionCard;
      card.hitl_status = input.decision;
      fs.writeFileSync(p, JSON.stringify(card, null, 2), 'utf8');
    }
    return { ok: true, review };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export function exportInvestigationBrief(
  runtime: CoreRuntime,
  runId: string,
  format: 'md' | 'json' | 'jsonl' = 'md',
): { filename: string; contentType: string; content: string } | null {
  const card = getInvestigationCard(runtime, runId);
  if (!card) return null;
  const ext = format === 'jsonl' ? 'jsonl' : format === 'json' ? 'json' : 'md';
  const filename = `${card.run_id}.${ext}`;
  if (format === 'json') {
    return {
      filename,
      contentType: 'application/json; charset=utf-8',
      content: JSON.stringify(card, null, 2),
    };
  }
  if (format === 'jsonl') {
    return {
      filename,
      contentType: 'application/x-ndjson; charset=utf-8',
      content: JSON.stringify(card),
    };
  }
  return {
    filename,
    contentType: 'text/markdown; charset=utf-8',
    content: exportDecisionBriefMarkdown(card),
  };
}

export async function buildInvestigationCaseFile(runtime: CoreRuntime, runId: string) {
  const card = getInvestigationCard(runtime, runId);
  if (!card) return { ok: false as const, error: '未找到研判记录' };
  const file = await buildCaseFile({
    kernel: runtime.kernel.raw,
    card,
    annotations: await runtime.annotations.list(runId),
    reviews: await runtime.annotations.listReviews(runId),
    contractVersion: CONTRACT_VERSION,
  });
  return {
    ok: true as const,
    filename: `${runId}.case.json`,
    content: JSON.stringify(file, null, 2),
    file,
  };
}

export function verifyInvestigationCaseFile(file: unknown) {
  const rec = file as { integrity?: { digest?: string } } | undefined;
  if (!rec?.integrity?.digest) {
    return { ok: false, error: '案卷缺少 integrity 字段' };
  }
  const { integrity, ...rest } = file as Record<string, unknown> & { integrity: { digest: string } };
  const actual = digestCaseFile(rest as Parameters<typeof digestCaseFile>[0]);
  return { ok: actual === integrity.digest, expected: integrity.digest, actual };
}

export function getInvestigationTopology(runtime: CoreRuntime, runId: string) {
  const p = path.join(runtime.dataHome, 'traces', `${runId}.topology.jsonl`);
  if (!fs.existsSync(p)) {
    return {
      nodes: [] as TopologyPatchEvent['upsert_nodes'],
      edges: [] as TopologyPatchEvent['upsert_edges'],
    };
  }
  const nodesMap = new Map<string, TopologyPatchEvent['upsert_nodes'][number]>();
  const edgesMap = new Map<string, TopologyPatchEvent['upsert_edges'][number]>();
  for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const patch = JSON.parse(line) as TopologyPatchEvent;
      for (const n of patch.upsert_nodes ?? []) nodesMap.set(n.id, n);
      for (const e of patch.upsert_edges ?? []) edgesMap.set(e.id, e);
    } catch {
      /* 忽略损坏行 */
    }
  }
  return {
    nodes: [...nodesMap.values()],
    edges: [...edgesMap.values()],
  };
}

export function listSuspendedInvestigations(runtime: CoreRuntime) {
  return listSuspendedRuns(runtime.dataHome);
}

export function steerInvestigation(
  _runtime: CoreRuntime,
  input: {
    runId: string;
    threadId: string;
    targetNodeId?: string;
    targetRole?: RoleId;
    instruction: string;
  },
) {
  if (!input.instruction.trim()) return { ok: false, error: '引导指令不能为空' };
  pushSteeringDirective({
    run_id: input.runId,
    thread_id: input.threadId,
    target_node_id: input.targetNodeId,
    target_role: input.targetRole,
    instruction: input.instruction.trim(),
    created_at: new Date().toISOString(),
  });
  return { ok: true };
}

export async function* branchInvestigation(
  runtime: CoreRuntime,
  input: {
    sourceThreadId: string;
    upToCheckpointId?: string;
    asOf: string;
    campaignId?: string;
    mode?: AnalysisMode;
    flags?: Record<string, unknown>;
    abortSignal?: AbortSignal;
  },
): AsyncGenerator<InvestigationStreamItem> {
  const newThreadId = runtime.orchestrator.branchThread(input.sourceThreadId, input.upToCheckpointId);
  yield* streamInvestigation(runtime, {
    asOf: input.asOf,
    campaignId: input.campaignId,
    threadId: newThreadId,
    mode: input.mode,
    flags: input.flags,
    abortSignal: input.abortSignal,
  });
}
