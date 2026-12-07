import type { WorkbenchRunner } from '../aci/workbench-tools.js';
import { activateCampaign } from '../campaigns/service.js';
import { runAndStoreExperiment } from '../research/service.js';
import { getResearchValidation } from '../research/validation.js';
import type { CoreRuntime } from '../runtime/context.js';
import { getSituationOverview } from '../situation/overview.js';

const CORE_FAST_SOURCES = [
  'em_csi300',
  'em_csi500',
  'em_sp500',
  'cboe_vix',
  'em_cgb_10y',
  'em_cgb_2y',
  'em_us10y',
  'em_shibor_1w',
  'fred_dexchus',
  'fred_dexjpus',
  'em_724_fastnews',
  'em_macro_news',
];

export function createWorkbenchRunner(runtime: CoreRuntime): WorkbenchRunner {
  return {
    collectSources: async (sourceIds) =>
      runtime.monitor.runCrawlerSweep(sourceIds && sourceIds.length > 0 ? sourceIds : CORE_FAST_SOURCES),
    refreshSituation: async (asOf) => getSituationOverview(runtime, asOf),
    runValidation: async (asOf) =>
      getResearchValidation(runtime, asOf) as unknown as Promise<Record<string, unknown>>,
    runAblation: async (input) =>
      runAndStoreExperiment(runtime, {
        preset: input.preset,
        arms: input.arms,
        weak_evidence: false,
        enable_mi_memory: true,
        lock_models: true,
        dates: input.dates,
      }) as unknown as Promise<Record<string, unknown>>,
    activateCrisis: async (campaignId) => activateCampaign(runtime, campaignId),
    runBrainstorm: async (topic, asOf) => {
      const thread = runtime.brainstorm.open({
        topic,
        scope: { kind: 'topic', subjects: [], tags: [] },
        as_of: asOf,
        pit_strict: true,
      });
      return { ok: true, thread_id: thread.id, topic: thread.topic, status: thread.status };
    },
  };
}
