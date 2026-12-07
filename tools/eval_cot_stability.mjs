import fs from 'node:fs';
import { createCoreRuntime } from '../packages/core/dist/index.js';

const DATES = ['2024-08-05T18:00:00+08:00', '2022-09-26T18:00:00+08:00', '2020-03-16T18:00:00+08:00'];
const dataHome = '/tmp/cbr-cot-eval';
fs.rmSync(dataHome, { recursive: true, force: true });
fs.mkdirSync(dataHome, { recursive: true });

const rt = await createCoreRuntime({ repoRoot: process.cwd(), dataHome });
const results = [];

for (const asOf of DATES) {
  const card = await rt.orchestrator.run({ asOf, flags: { mode: 'collaborative' } });
  const roleScores = (card.role_cards ?? []).map((r) => ({
    role: r.role,
    action: r.recommended_action,
    tools: r.tool_calls_count,
    claims: r.claims.length,
    nonRepeatRationale: r.action_rationale !== r.headline,
    headline: r.headline,
    rationale: r.action_rationale.slice(0, 120),
  }));
  const pass =
    Boolean(card.quantitative_verified) &&
    card.cfsi_value !== null &&
    Boolean(card.harness_fingerprint) &&
    roleScores.every((r) => r.tools >= 2 && r.claims >= 2 && r.nonRepeatRationale);

  results.push({
    asOf: asOf.slice(0, 10),
    run_id: card.run_id,
    risk_level: card.risk_level,
    confidence: card.confidence,
    cfsi: card.cfsi_value,
    verified: card.quantitative_verified,
    evidence: card.evidence.length,
    tokens: card.total_tokens,
    latency_ms: card.total_latency_ms,
    pass,
    roles: roleScores,
  });
}

console.log(
  JSON.stringify({ total: results.length, passed: results.filter((r) => r.pass).length, results }, null, 2),
);
await rt.close?.();
process.exit(results.every((r) => r.pass) ? 0 : 1);
