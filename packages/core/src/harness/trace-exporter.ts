import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Tracer } from '@opentelemetry/api';
import {
  BasicTracerProvider,
  type ReadableSpan,
  SimpleSpanProcessor,
  type SpanExporter,
} from '@opentelemetry/sdk-trace-base';

export type TraceLevel = 'off' | 'summary' | 'full';

const LARGE_ATTR_BYTES = 16 * 1024;
const SUMMARY_OMIT_KEYS = new Set([
  'ai.prompt.messages',
  'ai.response.text',
  'ai.toolCall.args',
  'ai.toolCall.result',
]);

/** 解析 `CBR_AGENT_TRACE` 级别，兼容 `0` / `1`。 */
export function resolveTraceLevel(raw: string | undefined, profile?: string): TraceLevel {
  const v = raw?.trim().toLowerCase();
  if (!v) return profile === 'dev' ? 'summary' : 'off';
  if (v === '0' || v === 'off' || v === 'false') return 'off';
  if (v === '1' || v === 'full') return 'full';
  if (v === 'summary') return 'summary';
  return 'off';
}

function redactText(input: string, secrets: readonly string[]): string {
  let out = input;
  for (const s of secrets) {
    if (s.length >= 6 && out.includes(s)) {
      out = out.split(s).join('[REDACTED]');
    }
  }
  return out;
}

/**
 * 将 OpenTelemetry Span 序列化为按会话/轮次分片的 JSONL，
 * 自动脱敏密钥并把超过 16KB 的载荷外置到 `blobs/<sha256>.txt`。
 */
export class JsonlTraceSpanExporter implements SpanExporter {
  private readonly traceFile: string;
  private readonly blobsDir: string;

  constructor(
    private readonly opts: {
      traceDir: string;
      sessionId: string;
      runId: string;
      level: Exclude<TraceLevel, 'off'>;
      secrets?: readonly string[];
      now?: Date;
    },
  ) {
    const day = (opts.now ?? new Date()).toISOString().slice(0, 10);
    this.traceFile = path.join(opts.traceDir, day, opts.sessionId, `${opts.runId}.trace.jsonl`);
    this.blobsDir = path.join(opts.traceDir, 'blobs');
  }

  export(spans: ReadableSpan[], resultCallback: (result: { code: number; error?: Error }) => void): void {
    try {
      fs.mkdirSync(path.dirname(this.traceFile), { recursive: true });
      const secrets = this.opts.secrets ?? [];
      const lines = spans.map((span) => JSON.stringify(this.formatSpan(span, secrets)));
      if (lines.length > 0) {
        fs.appendFileSync(this.traceFile, `${lines.join('\n')}\n`, 'utf8');
      }
      resultCallback({ code: 0 });
    } catch (error) {
      resultCallback({
        code: 1,
        error: error instanceof Error ? error : new Error(String(error)),
      });
    }
  }

  async shutdown(): Promise<void> {}

  private formatSpan(span: ReadableSpan, secrets: readonly string[]): Record<string, unknown> {
    const ctx = span.spanContext();
    const attrs: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(span.attributes)) {
      if (this.opts.level === 'summary' && SUMMARY_OMIT_KEYS.has(k)) continue;
      attrs[k] = this.sanitizeValue(v, secrets);
    }
    return {
      traceId: ctx.traceId,
      spanId: ctx.spanId,
      parentSpanId: span.parentSpanContext?.spanId ?? null,
      name: span.name,
      startTime: span.startTime,
      endTime: span.endTime,
      status: span.status,
      attributes: attrs,
    };
  }

  private sanitizeValue(value: unknown, secrets: readonly string[]): unknown {
    if (typeof value !== 'string') {
      if (Array.isArray(value)) return value.map((item) => this.sanitizeValue(item, secrets));
      return value;
    }
    const clean = redactText(value, secrets);
    if (Buffer.byteLength(clean, 'utf8') <= LARGE_ATTR_BYTES) return clean;
    fs.mkdirSync(this.blobsDir, { recursive: true });
    const hash = crypto.createHash('sha256').update(clean, 'utf8').digest('hex');
    const blobFile = path.join(this.blobsDir, `${hash}.txt`);
    if (!fs.existsSync(blobFile)) {
      fs.writeFileSync(blobFile, clean, 'utf8');
    }
    return `blob://${hash}`;
  }
}

export interface AgentTracerHandle {
  tracer?: Tracer;
  recordSpan: (name: string, attrs: Record<string, unknown>, ok?: boolean, message?: string) => void;
  flush: () => Promise<void>;
  shutdown: () => Promise<void>;
}

/** 为单次探索回合解析环境级别并创建脱敏 Tracer。 */
export function createExploreTracer(opts: {
  dataHome?: string;
  workspaceDir: string;
  sessionId: string;
  env: {
    CBR_AGENT_TRACE?: string;
    CBR_PROFILE?: string;
    CBR_AGENT_TRACE_DIR?: string;
  };
  secrets: readonly string[];
}): { level: TraceLevel; handle: AgentTracerHandle } {
  const level = resolveTraceLevel(opts.env.CBR_AGENT_TRACE, opts.env.CBR_PROFILE);
  const handle = createAgentTracer({
    dataHome: opts.dataHome ?? path.dirname(path.dirname(opts.workspaceDir)),
    sessionId: opts.sessionId,
    runId: `run_${Date.now().toString(36)}`,
    level,
    traceDir: opts.env.CBR_AGENT_TRACE_DIR,
    secrets: opts.secrets,
  });
  return { level, handle };
}

/** 创建绑定到单次 Agent 执行的 OTel Tracer；`level === 'off'` 时返回空操作句柄。 */
export function createAgentTracer(opts: {
  dataHome: string;
  sessionId: string;
  runId: string;
  level: TraceLevel;
  traceDir?: string;
  secrets?: readonly string[];
}): AgentTracerHandle {
  if (opts.level === 'off') {
    return { recordSpan: () => {}, flush: async () => {}, shutdown: async () => {} };
  }
  const traceDir = opts.traceDir ?? path.join(opts.dataHome, 'traces');
  const exporter = new JsonlTraceSpanExporter({
    traceDir,
    sessionId: opts.sessionId,
    runId: opts.runId,
    level: opts.level,
    secrets: opts.secrets,
  });
  const provider = new BasicTracerProvider({
    spanProcessors: [new SimpleSpanProcessor(exporter)],
  });
  const tracer = provider.getTracer('cbr-maw.explore-agent', '1.0.0');
  return {
    tracer,
    recordSpan(name, attrs, ok = true, message) {
      const span = tracer.startSpan(name);
      for (const [k, v] of Object.entries(attrs)) {
        if (v !== undefined) {
          span.setAttribute(k, typeof v === 'object' ? JSON.stringify(v) : (v as string | number | boolean));
        }
      }
      span.setStatus({ code: ok ? 1 : 2, message });
      span.end();
    },
    flush: () => provider.forceFlush(),
    shutdown: () => provider.shutdown(),
  };
}
