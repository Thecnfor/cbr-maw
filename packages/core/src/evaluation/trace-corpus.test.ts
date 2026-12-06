import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { extractTraceCorpusForGepa } from './trace-corpus.js';

describe('extractTraceCorpusForGepa', () => {
  it('extracts failed OTel spans into GEPA feedback and examples', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cbr-gepa-corpus-'));
    const traceDir = path.join(tmp, 'traces', '2026-12-07', 'sess_1');
    fs.mkdirSync(traceDir, { recursive: true });
    fs.writeFileSync(
      path.join(traceDir, 'run_1.trace.jsonl'),
      [
        JSON.stringify({
          traceId: 't1',
          spanId: 's1',
          name: 'ai.toolCall',
          status: { code: 2, message: 'E_INVALID_PARAMS' },
          attributes: { 'ai.toolCall.name': 'risk_measure' },
        }),
        JSON.stringify({
          traceId: 't1',
          spanId: 's2',
          name: 'ai.generateText',
          status: { code: 1 },
          attributes: { 'ai.response.finishReason': 'stop' },
        }),
      ].join('\n'),
      'utf8',
    );

    const repoRoot = path.resolve(import.meta.dirname, '../../../..');
    const corpus = extractTraceCorpusForGepa({
      traceDir: path.join(tmp, 'traces'),
      repoRoot,
    });
    expect(corpus.scannedFiles).toBe(1);
    expect(corpus.failedSpans).toBe(1);
    expect(corpus.feedback[0]?.feedback).toContain('risk_measure');
    expect(corpus.examples).toHaveLength(1);
  });
});
