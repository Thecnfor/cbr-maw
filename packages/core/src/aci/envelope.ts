import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AciErr, AciErrKind, AciOk, AciProvenance } from '@cbr-maw/contracts';

/**
 * ACI 统一返回信封（harness-redesign §7.3）。
 *
 * 关键约束：
 * - 单条工具返回硬限 ≤ 1.5k tokens（按字符数近似，中文按 1 字 1 token 保守估计）；
 * - 超限结果自动落盘为 `ws://artifacts/<id>` 句柄，只回传摘要 + 游标；
 * - 报错必须可自纠错：`hint` 给出下一步动作，`suggestions` 给出最相近的合法 URI。
 */

/** 保守 token 估算：中文按 1 字 1 token，ASCII 按 4 字符 1 token。 */
export function estimateTokens(text: string): number {
  let cjk = 0;
  let ascii = 0;
  for (const ch of text) {
    if (ch.codePointAt(0)! > 0x2e80) cjk++;
    else ascii++;
  }
  return cjk + Math.ceil(ascii / 4);
}

export const MAX_ENVELOPE_TOKENS = 1500;

export interface OkInput {
  handle: string;
  summary: string;
  preview?: unknown;
  cursor?: string | null;
  asOf: string;
  provenance: AciProvenance;
}

export function aciOk(input: OkInput): AciOk {
  return {
    ok: true,
    handle: input.handle,
    summary: input.summary,
    preview: input.preview,
    cursor: input.cursor ?? null,
    as_of: input.asOf,
    provenance: input.provenance,
  };
}

export function aciErr(input: {
  kind: AciErrKind;
  reason: string;
  hint: string;
  suggestions?: string[];
  retryable?: boolean;
}): AciErr {
  return {
    ok: false,
    kind: input.kind,
    reason: input.reason,
    hint: input.hint,
    ...(input.suggestions && input.suggestions.length > 0 ? { suggestions: input.suggestions } : {}),
    retryable: input.retryable ?? (input.kind === 'E_RATE_LIMITED' || input.kind === 'E_TIMEOUT'),
  };
}

/** 游标：base64url(JSON)，避免把偏移量语义暴露给模型。 */
export function encodeCursor(offset: number): string {
  return Buffer.from(JSON.stringify({ o: offset }), 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string | null | undefined): number {
  if (!cursor) return 0;
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { o?: number };
    return typeof parsed.o === 'number' && parsed.o >= 0 ? parsed.o : 0;
  } catch {
    return 0;
  }
}

export interface ArtifactStore {
  /** 把大结果写入会话工作区，返回 ws:// 句柄。 */
  write(content: string, ext?: string): string;
  read(relPath: string): string | null;
}

export function createArtifactStore(workspaceDir: string): ArtifactStore {
  const artifactsDir = path.join(workspaceDir, 'artifacts');
  return {
    write(content: string, ext = 'txt') {
      fs.mkdirSync(artifactsDir, { recursive: true });
      const id = `${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}.${ext}`;
      fs.writeFileSync(path.join(artifactsDir, id), content, 'utf8');
      return `ws://artifacts/${id}`;
    },
    read(relPath: string) {
      const rel = relPath.replace(/^artifacts\//, '');
      if (!/^[A-Za-z0-9._-]+$/.test(rel)) return null;
      const file = path.join(artifactsDir, rel);
      if (!fs.existsSync(file)) return null;
      return fs.readFileSync(file, 'utf8');
    },
  };
}

/**
 * 分页切片。返回 `{ slice, cursor, hasMore }`。
 * 用于 `read` 动词与超限预览。
 */
export function paginate<T>(
  items: T[],
  offset: number,
  limit: number,
): { slice: T[]; nextCursor: string | null } {
  const slice = items.slice(offset, offset + limit);
  const next = offset + limit < items.length ? encodeCursor(offset + limit) : null;
  return { slice, nextCursor: next };
}

/**
 * 把超限结果折叠为「摘要 + 句柄」。
 * 阈值按整条信封估算，确保返回不会把上下文顶爆。
 */
export function fitEnvelope(input: OkInput, artifacts: ArtifactStore, fullText: string): AciOk {
  // 用「完整内容作为 preview」估算真实体量；超过预算才落盘并折叠。
  const candidate = aciOk({ ...input, preview: input.preview ?? fullText });
  if (estimateTokens(JSON.stringify(candidate)) <= MAX_ENVELOPE_TOKENS) return candidate;
  const handle = artifacts.write(fullText, 'txt');
  const truncatedPreview = typeof input.preview === 'string' ? input.preview.slice(0, 600) : input.preview;
  return aciOk({
    ...input,
    handle,
    summary: `${input.summary}（结果超限，已落盘；用 read("${handle}") 分片读取）`,
    preview: truncatedPreview,
  });
}
