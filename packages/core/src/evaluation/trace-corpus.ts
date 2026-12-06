import fs from 'node:fs';
import path from 'node:path';
import type { GepaComponent, GepaExample, GepaFeedback } from './gepa.js';

export interface TraceSpanRecord {
  traceId?: string;
  spanId?: string;
  name?: string;
  status?: { code?: number; message?: string };
  attributes?: Record<string, unknown>;
}

export interface TraceCorpus {
  components: GepaComponent[];
  feedback: GepaFeedback[];
  examples: GepaExample[];
  scannedFiles: number;
  failedSpans: number;
}

function walkTraceFiles(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'blobs') walkTraceFiles(full, out);
    } else if (entry.name.endsWith('.trace.jsonl')) {
      out.push(full);
    }
  }
  return out;
}

function loadPromptFragments(repoRoot: string): GepaComponent[] {
  const dir = path.join(repoRoot, 'configs', 'prompts', 'fragments', 'task');
  if (!fs.existsSync(dir)) return [];
  const components: GepaComponent[] = [];
  for (const file of fs.readdirSync(dir)) {
    if (!file.endsWith('.md')) continue;
    const text = fs.readFileSync(path.join(dir, file), 'utf8');
    components.push({ id: `task/${file.replace(/\.md$/, '')}`, text });
  }
  return components;
}

/**
 * 从 OTel JSONL 轨迹目录抽取失败/错误/低效 Span，组装为 `@ax-llm/ax` `AxGEPA` 优化语料。
 */
export function extractTraceCorpusForGepa(opts: {
  traceDir: string;
  repoRoot: string;
  maxFiles?: number;
  maxExamples?: number;
}): TraceCorpus {
  const files = walkTraceFiles(opts.traceDir)
    .sort()
    .slice(-(opts.maxFiles ?? 50));
  const components = loadPromptFragments(opts.repoRoot);
  const feedback: GepaFeedback[] = [];
  const examples: GepaExample[] = [];
  let failedSpans = 0;

  const defaultComponent = components[0] ?? { id: 'task/chat', text: '{{as_of}}' };

  for (const file of files) {
    const raw = fs.readFileSync(file, 'utf8');
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue;
      let span: TraceSpanRecord;
      try {
        span = JSON.parse(line) as TraceSpanRecord;
      } catch {
        continue;
      }
      const attrs = span.attributes ?? {};
      const isError = span.status?.code === 2 || typeof attrs['error.type'] === 'string';
      const finishReason = String(attrs['ai.response.finishReason'] ?? '');
      const isIncomplete = finishReason === 'error' || finishReason === 'length';
      if (!isError && !isIncomplete) continue;

      failedSpans++;
      const toolName = String(attrs['ai.toolCall.name'] ?? span.name ?? 'explore-agent');
      const reason = span.status?.message || String(attrs['error.message'] ?? finishReason ?? 'unknown');
      const key = `${path.basename(file, '.trace.jsonl')}:${span.spanId ?? failedSpans}`;
      const fbText = `tool=${toolName}; reason=${reason}`;

      feedback.push({ trajectory_key: key, feedback: fbText, score: isError ? 0.2 : 0.4 });
      if (examples.length < (opts.maxExamples ?? 20)) {
        examples.push({
          input: {
            component_id: defaultComponent.id,
            current_fragment: defaultComponent.text.slice(0, 1200),
            failure_feedback: fbText,
          },
          score: isError ? 0.2 : 0.4,
        });
      }
    }
  }

  return { components, feedback, examples, scannedFiles: files.length, failedSpans };
}
