import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildDualPathMeasure,
  buildDualTrackBundle,
  computeHlrWeightUpdate,
  computeMediaToneSeries,
  evaluateMoeExperts,
  semanticize8Dimensions,
} from './index.js';
import { getResearchValidation } from './research/validation.js';

describe('M2 research engines (PRD v3.5)', () => {
  it('FR-02: semanticizes 8 dimensions and marks missing without filling 0', () => {
    const dims = semanticize8Dimensions({ text_formality: 0.85, audio_sentiment: null });
    expect(dims).toHaveLength(8);
    expect(dims[0].semantic_label).toBe('极高');
    expect(dims[1].missing).toBe(true);
    expect(dims[1].raw_value).toBeNull();
  });

  it('FR-03: builds dual-track evidence bundle with 40-80 char summary & slice link', () => {
    const b = buildDualTrackBundle({
      eventId: 'ev_01',
      title: '央行例会',
      source: 'PBOC',
      publishedAt: '2024-08-05T18:00:00+08:00',
      rawText: '日本央行加息引发全球日元套息交易集中平仓，跨境流动性出现短期波动。',
      sliceLink: 'doc_1#p2',
      modalityConflict: true,
    });
    expect(b.track_a.summary_zh.length).toBeLessThanOrEqual(80);
    expect(b.track_a.slice_link).toBe('doc_1#p2');
    expect(b.track_b.modality_conflict).toBe(true);
  });

  it('FR-04: renormalizes Softmax weights when a modality is missing', () => {
    const res = evaluateMoeExperts({
      authorityScore: 0.8,
      sentimentScore: null,
      activityScore: 0.6,
      divergenceScore: 0.7,
    });
    const sum = res.experts.reduce((s, e) => s + e.softmax_weight, 0);
    expect(sum).toBeCloseTo(1, 3);
    expect(res.experts.find((e) => e.expert_id === 'sensory_sentiment')?.softmax_weight).toBe(0);
  });

  it('FR-05: caps confidence at 0.45 when Path A quantitative measure is missing', () => {
    const m = buildDualPathMeasure({ pathAVar: null, pathAEs: null, pathBLlmVar: 0.05 });
    expect(m.path_a_available).toBe(false);
    expect(m.confidence_cap).toBe(0.45);
  });

  it('FR-10 & FR-14: computes MediaTone series and HLR weight update', () => {
    const mt = computeMediaToneSeries([{ date: '2024-08-05', text: '市场暴跌引发恐慌与外流' }]);
    expect(mt.series[0].media_tone).toBeLessThan(0);
    const upd = computeHlrWeightUpdate({
      caseId: 'c1',
      oldWeight: 1.0,
      predictedProb: 0.85,
      realizedHighStress: true,
    });
    expect(upd.new_weight).toBeGreaterThan(1.0);
  });

  it('marks historical crises as server data unavailable instead of synthesizing cases', async () => {
    const dataHome = fs.mkdtempSync(path.join(os.tmpdir(), 'cbr-research-no-data-'));
    try {
      const runtime = {
        dataHome,
        slotRouter: { getConfig: () => ({ provider: 'test', model: 'test' }) },
        kernel: {
          raw: { request: async () => Promise.reject(new Error('kernel unavailable')) },
          evalWilsonCi: async () => ({ ci_low: 0, ci_high: 0 }),
          evalMeanCi: async () => ({ ci_low: null, ci_high: null }),
        },
        experimentStore: new Map(),
      };
      const result = await getResearchValidation(runtime as never);
      expect(result.crises).toEqual([]);
      expect(result.crisis_summary).toMatchObject({
        total: 0,
        predicted_high: 0,
        hits: 0,
        hit_rate: null,
        status: 'not_connected',
      });
      expect(result.crisis_summary.reason).toContain('E_DATA_MISSING');
      expect(result.configuration.sample_start).toBeNull();
      expect(result.configuration.eval_date_count).toBe(0);
    } finally {
      fs.rmSync(dataHome, { recursive: true, force: true });
    }
  });
});
