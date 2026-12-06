import crypto from 'node:crypto';
import type { SidecarSupervisor } from '../sidecar/supervisor.js';

export interface ReflectionLessonInput {
  sessionId: string;
  runId: string;
  role: string;
  asOf: string;
  pitStrict: boolean;
  llrSummary?: string;
  hlrSummary?: string;
  evidenceUris?: string[];
}

export interface ReflectionMemoryResult {
  memoryWritten: boolean;
  wikiWritten: boolean;
  skippedReason?: string;
}

/**
 * 在线慢记忆沉淀（RSI 第一环）：
 * 将 LLR / HLR 反思摘要写入持久记忆与图谱 Wiki（携带 `max_source_as_of`），
 * 受双模式 PIT 约束，不修改确定性参数或正式黑板。
 */
export async function recordReflectionMemory(
  kernel: SidecarSupervisor,
  input: ReflectionLessonInput,
): Promise<ReflectionMemoryResult> {
  const parts = [input.llrSummary?.trim(), input.hlrSummary?.trim()].filter(Boolean);
  if (parts.length === 0) {
    return { memoryWritten: false, wikiWritten: false, skippedReason: 'empty_reflection' };
  }

  const content = parts.join('\n\n');
  const hash = crypto
    .createHash('sha256')
    .update(`${input.role}|${input.asOf}|${content}`, 'utf8')
    .digest('hex')
    .slice(0, 16);
  const id = `refl_${input.role}_${hash}`;

  let memoryWritten = false;
  let wikiWritten = false;

  try {
    await kernel.request('memory.upsert', {
      id,
      namespace: `role:${input.role}`,
      text: content,
      metadata: {
        kind: 'reflection_lesson',
        role: input.role,
        session_id: input.sessionId,
        run_id: input.runId,
        max_source_as_of: input.asOf,
        evidence_uris: input.evidenceUris ?? [],
      },
    });
    memoryWritten = true;
  } catch {
    // 非阻塞：记忆写入失败不中断主研判
  }

  try {
    await kernel.request('wiki.upsert', {
      node_id: id,
      kind: 'reflection_lesson',
      title: `${input.role} 研判复盘 (${input.asOf.slice(0, 10)})`,
      markdown: content,
      max_source_as_of: input.asOf,
      tags: [input.role, 'reflection', input.pitStrict ? 'pit_strict' : 'live'],
      edges: (input.evidenceUris ?? []).slice(0, 8).map((uri) => ({
        relation: 'SUPPORTS',
        target_id: uri,
      })),
    });
    wikiWritten = true;
  } catch {
    // 非阻塞
  }

  return { memoryWritten, wikiWritten };
}
