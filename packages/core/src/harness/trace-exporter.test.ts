import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createAgentTracer, resolveTraceLevel } from './trace-exporter.js';

describe('trace-exporter', () => {
  it('resolves trace levels including legacy 0/1 flags', () => {
    expect(resolveTraceLevel(undefined)).toBe('off');
    expect(resolveTraceLevel(undefined, 'dev')).toBe('summary');
    expect(resolveTraceLevel('0', 'dev')).toBe('off');
    expect(resolveTraceLevel('1')).toBe('full');
    expect(resolveTraceLevel('summary')).toBe('summary');
    expect(resolveTraceLevel('full')).toBe('full');
  });

  it('writes redacted JSONL spans and externalizes large payloads to blobs', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cbr-trace-'));
    const secret = 'sk-secret-token-123456';
    const handle = createAgentTracer({
      dataHome: tmp,
      sessionId: 'sess_1',
      runId: 'run_1',
      level: 'full',
      secrets: [secret],
    });
    expect(handle.tracer).toBeDefined();

    const span = handle.tracer!.startSpan('ai.generateText');
    span.setAttribute('api.key.leak', `Bearer ${secret}`);
    span.setAttribute('ai.response.text', 'x'.repeat(20 * 1024));
    span.end();

    await handle.shutdown();

    const day = new Date().toISOString().slice(0, 10);
    const traceFile = path.join(tmp, 'traces', day, 'sess_1', 'run_1.trace.jsonl');
    expect(fs.existsSync(traceFile)).toBe(true);
    const lines = fs.readFileSync(traceFile, 'utf8').trim().split('\n');
    expect(lines.length).toBe(1);
    const parsed = JSON.parse(lines[0]) as {
      name: string;
      attributes: Record<string, string>;
    };
    expect(parsed.name).toBe('ai.generateText');
    expect(parsed.attributes['api.key.leak']).toBe('Bearer [REDACTED]');
    expect(parsed.attributes['ai.response.text']).toMatch(/^blob:\/\/[a-f0-9]{64}$/);
  });
});
