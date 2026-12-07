import fs from 'node:fs';
import path from 'node:path';

export interface TraceEntry {
  id: string;
  kind: 'otel' | 'decision_card' | 'trajectory' | 'jev';
  file: string;
  mtime: string;
  bytes: number;
}

/** 扫描 `<dataHome>/traces` 下的 OTel JSONL、决策卡与轨迹文件。 */
export function listTraces(dataHome: string, limit = 30): TraceEntry[] {
  const tracesDir = path.join(dataHome, 'traces');
  if (!fs.existsSync(tracesDir)) return [];

  const entries: TraceEntry[] = [];
  const walk = (dir: string, depth: number) => {
    if (depth > 3) return;
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      if (item.name === 'blobs') continue;
      const full = path.join(dir, item.name);
      if (item.isDirectory()) {
        walk(full, depth + 1);
        continue;
      }
      if (!item.isFile()) continue;
      const stat = fs.statSync(full);
      const rel = path.relative(tracesDir, full);
      let kind: TraceEntry['kind'] | null = null;
      if (item.name.endsWith('.trace.jsonl')) kind = 'otel';
      else if (item.name.startsWith('run_') && item.name.endsWith('.json')) kind = 'decision_card';
      else if (item.name === 'trajectory.jsonl' || item.name === 'r0-trajectory.jsonl') kind = 'trajectory';
      else if (item.name === 'jev-decisions.jsonl') kind = 'jev';
      if (!kind) continue;
      entries.push({
        id: rel.replace(/\.trace\.jsonl$|\.json$/, ''),
        kind,
        file: full,
        mtime: stat.mtime.toISOString(),
        bytes: stat.size,
      });
    }
  };
  walk(tracesDir, 0);
  entries.sort((a, b) => b.mtime.localeCompare(a.mtime));
  return entries.slice(0, limit);
}

function resolveBlobValue(blobsDir: string, val: unknown): unknown {
  if (typeof val === 'string' && val.startsWith('blob://')) {
    const hash = val.slice('blob://'.length);
    const blobPath = path.join(blobsDir, `${hash}.txt`);
    if (fs.existsSync(blobPath)) {
      return fs.readFileSync(blobPath, 'utf8');
    }
    return val;
  }
  if (Array.isArray(val)) return val.map((v) => resolveBlobValue(blobsDir, v));
  if (val && typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      out[k] = resolveBlobValue(blobsDir, v);
    }
    return out;
  }
  return val;
}

/** 读取指定 trace 文件或 runId，支持展开 `blob://<sha256>` 外置载荷。 */
export function readTrace(
  dataHome: string,
  target: string,
  opts: { expandBlobs?: boolean } = {},
): { file: string; kind: TraceEntry['kind']; records: unknown[] } {
  const tracesDir = path.join(dataHome, 'traces');
  const blobsDir = path.join(tracesDir, 'blobs');
  let resolvedFile = fs.existsSync(target) ? target : '';
  let kind: TraceEntry['kind'] = 'otel';

  if (!resolvedFile) {
    const all = listTraces(dataHome, 500);
    const hit =
      all.find((e) => e.id === target || path.basename(e.file) === target) ??
      all.find((e) => e.id.includes(target) || e.file.includes(target));
    if (!hit) {
      throw new Error(`未找到匹配的 trace：${target}`);
    }
    resolvedFile = hit.file;
    kind = hit.kind;
  } else if (resolvedFile.endsWith('.json')) {
    kind = 'decision_card';
  }

  const raw = fs.readFileSync(resolvedFile, 'utf8');
  let records: unknown[];
  if (resolvedFile.endsWith('.json') && !resolvedFile.endsWith('.jsonl')) {
    records = [JSON.parse(raw)];
  } else {
    records = raw
      .split(/\r?\n/)
      .filter((l) => l.trim().length > 0)
      .map((l) => JSON.parse(l));
  }

  if (opts.expandBlobs) {
    records = records.map((r) => resolveBlobValue(blobsDir, r));
  }

  return { file: resolvedFile, kind, records };
}
