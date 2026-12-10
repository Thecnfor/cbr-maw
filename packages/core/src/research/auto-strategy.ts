import fs from 'node:fs';
import path from 'node:path';
import type { DecisionCard } from '@cbr-maw/contracts';
import type { CoreRuntime } from '../runtime/context.js';
import { evaluateMoeExperts } from './moe-experts.js';
import { computeHlrWeightUpdate } from './reflection.js';
import { semanticize8Dimensions } from './semanticize.js';
import { getMediaTonePreview } from './service.js';

export interface AutoStrategyReport {
  report_id: string;
  run_id: string;
  as_of: string;
  risk_level: string;
  confidence: number;
  moe: ReturnType<typeof evaluateMoeExperts>;
  semantic_8d: ReturnType<typeof semanticize8Dimensions>;
  hlr_weights: ReturnType<typeof computeHlrWeightUpdate>;
  media_tone_points: number | null;
  evidence_refs: string[];
  created_at: string;
}

/**
 * R5 研判完成后自动衔接策略研究流水线：
 * 基于真实 DecisionCard 信号执行 MoE 专家评估、8 维语义化、HLR 反思权重更新与 MediaTone 聚合，
 * 并将策略研究报告持久化落盘到 dataHome/strategy-reports/。
 */
export function runAutoStrategyFromCard(runtime: CoreRuntime, card: DecisionCard): AutoStrategyReport {
  const conf = typeof card.confidence === 'number' ? card.confidence : 0.5;
  const evidenceRefs = (card.evidence ?? []).map((e) => (typeof e === 'string' ? e : e.evidence_id));
  const sentiment = card.risk_level === 'critical' || card.risk_level === 'high' ? 0.82 : 0.45;
  const activity = Math.min(1, evidenceRefs.length / 10);

  const moe = evaluateMoeExperts({
    authorityScore: Math.min(1, Math.max(0.1, conf)),
    sentimentScore: sentiment,
    activityScore: activity,
    divergenceScore: 0.5,
  });

  const semantic_8d = semanticize8Dimensions({
    text_formality: conf,
    audio_sentiment: sentiment,
    image_sentiment: null,
    video_persuasiveness: null,
    text_image_sentiment: sentiment,
    text_video_credibility: null,
    image_video_activity: activity,
    multimodal_state_score: moe.weighted_score,
  });

  const hlr_weights = computeHlrWeightUpdate({
    caseId: card.run_id,
    oldWeight: 1.0,
    predictedProb: conf,
    realizedHighStress: card.risk_level === 'high' || card.risk_level === 'critical',
  });

  const mediaTone = getMediaTonePreview(runtime, 'mean');

  const report: AutoStrategyReport = {
    report_id: `strat_${card.run_id}`,
    run_id: card.run_id,
    as_of: card.as_of,
    risk_level: card.risk_level,
    confidence: conf,
    moe,
    semantic_8d,
    hlr_weights,
    media_tone_points: mediaTone.series.length > 0 ? mediaTone.series.length : null,
    evidence_refs: [...new Set(evidenceRefs)],
    created_at: new Date().toISOString(),
  };

  const dir = path.join(runtime.dataHome, 'strategy-reports');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${card.run_id}.json`), JSON.stringify(report, null, 2), 'utf8');
  return report;
}

export function listAutoStrategyReports(runtime: CoreRuntime): AutoStrategyReport[] {
  const dir = path.join(runtime.dataHome, 'strategy-reports');
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .reverse()
    .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as AutoStrategyReport);
}
