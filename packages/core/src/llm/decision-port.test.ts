import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createDecisionPort, interpretChoice, verifyClaims } from './decision-port.js';
import type { SecretStore } from '../secrets/secret-store.js';

class NoKeyStore implements SecretStore {
  async get(): Promise<string | null> {
    return null;
  }
  async set(): Promise<void> {}
  async delete(): Promise<void> {}
}

describe('decision port', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cbr-jev-'));

  it('returns refusal (not confirmed) when the JEV key is missing', async () => {
    const port = createDecisionPort({
      secrets: new NoKeyStore(),
      cacheDir: path.join(tmp, 'cache'),
      tracePath: path.join(tmp, 'trace.jsonl'),
    });
    const res = await port.decide({
      state: 'CFSI=1.2',
      questions: {
        verdict: { type: 'choice', criteria: { confirmed: 'a', refuted: 'b', uncertain: 'c' } },
      },
    });
    expect(res.answers.verdict).toEqual({ type: 'refusal' });
    const interpreted = interpretChoice(res.answers.verdict);
    expect(interpreted.undecided).toBe(true);
    expect(interpreted.choice).toBeNull();
    expect(fs.existsSync(path.join(tmp, 'trace.jsonl'))).toBe(true);
  });

  it('treats low-confidence choices as undecided', () => {
    const low = interpretChoice({
      type: 'choice',
      choice: 'confirmed',
      probabilities: { confirmed: 0.4, refuted: 0.35, uncertain: 0.25 },
    });
    expect(low.undecided).toBe(true);

    const high = interpretChoice({
      type: 'choice',
      choice: 'confirmed',
      probabilities: { confirmed: 0.9, refuted: 0.05, uncertain: 0.05 },
    });
    expect(high.undecided).toBe(false);
    expect(high.choice).toBe('confirmed');
  });

  it('treats refusal answers as undecided', () => {
    expect(interpretChoice({ type: 'refusal' }).undecided).toBe(true);
    expect(interpretChoice(undefined).undecided).toBe(true);
  });

  it('verifyClaims returns undecided for all when no port is configured', async () => {
    const verdicts = await verifyClaims(undefined, [
      { claimId: 'c1', claimText: 'x', evidenceText: 'ev_1: 1.2' },
    ]);
    expect(verdicts).toHaveLength(1);
    expect(verdicts[0].choice).toBe('undecided');
    expect(verdicts[0].judge_available).toBe(false);
  });

  it('verifyClaims maps high-confidence choices and downgrades low confidence to undecided', async () => {
    const port = {
      model: 'fake',
      decide: async () => ({
        answers: {
          c1: { type: 'choice', choice: 'confirmed', probabilities: { confirmed: 0.92 } },
          c2: { type: 'choice', choice: 'refuted', probabilities: { refuted: 0.3 } },
        },
        model: 'fake',
        cached: false,
        latencyMs: 1,
      }),
    };
    const verdicts = await verifyClaims(port as never, [
      { claimId: 'c1', claimText: 'a', evidenceText: 'e1' },
      { claimId: 'c2', claimText: 'b', evidenceText: 'e2' },
    ]);
    expect(verdicts.find((v) => v.claim_id === 'c1')?.choice).toBe('confirmed');
    // 低置信度 refuted 被降级为 undecided，绝不误判为否定结论。
    expect(verdicts.find((v) => v.claim_id === 'c2')?.choice).toBe('undecided');
  });
});
