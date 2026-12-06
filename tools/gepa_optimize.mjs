import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  acceptGepaProposals,
  createGepaOptimizer,
  extractTraceCorpusForGepa,
  ProposalInbox,
  submitGepaProposals,
} from '../packages/core/dist/index.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataHome = process.env.CBR_DATA_HOME || path.join(ROOT, '.local-workspace');
const traceDir = process.env.CBR_AGENT_TRACE_DIR || path.join(dataHome, 'traces');

async function main() {
  const corpus = extractTraceCorpusForGepa({ traceDir, repoRoot: ROOT });
  console.log(
    `[eval:gepa] scanned ${corpus.scannedFiles} trace files, found ${corpus.failedSpans} failed/incomplete spans, ${corpus.components.length} prompt components.`,
  );
  if (corpus.examples.length === 0) {
    console.log('[eval:gepa] no failed trace spans found; skipping AxGEPA run.');
    return;
  }

  const optimizer = await createGepaOptimizer({
    ax: {
      apiKey: process.env.DEEPSEEK_API_KEY || process.env.OPENAI_API_KEY,
      baseURL: process.env.DEEPSEEK_BASE_URL,
      model: process.env.DEEPSEEK_MODEL,
    },
  });
  const result = await optimizer.propose({
    components: corpus.components,
    feedback: corpus.feedback,
    examples: corpus.examples,
  });
  const report = acceptGepaProposals({
    proposals: result.proposals,
    hardGates: { pitLeaks: 0, llmNumericCount: 0, evidenceBindingRate: 1, unauthorizedCount: 0 },
    baselineSoft: {},
    candidateSoft: {},
  });
  if (report.accepted.length > 0) {
    const inbox = new ProposalInbox(dataHome);
    submitGepaProposals(inbox, report.accepted, {
      sessionId: 'gepa-offline',
      asOf: new Date().toISOString(),
    });
  }
  console.log(`GEPA offline run complete: ${report.accepted.length} accepted proposals.`);
}

if (fs.existsSync(path.join(ROOT, 'packages/core/dist/index.js'))) {
  main().catch((err) => {
    console.error('[eval:gepa] failed:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
} else {
  console.error('Build packages/core first: pnpm --filter @cbr-maw/core build');
  process.exit(1);
}
