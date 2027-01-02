import type { SituationFocus, SituationSnapshot } from '@cbr-maw/contracts';
import { getInvestigationCard, listInvestigations } from '../agents/investigation-service.js';
import { assessCoverage, CFSI_DIMENSIONS } from '../research/coverage.js';
import type { CoreRuntime } from '../runtime/context.js';

export async function getSituationSnapshot(runtime: CoreRuntime, asOf?: string): Promise<SituationSnapshot> {
  const targetAsOf = asOf ?? new Date().toISOString();
  const cfsi = await runtime.kernel.cfsiCompute({ as_of: targetAsOf });
  const dims = (cfsi.dims as Record<string, { value?: number | null; percentile?: number | null }>) ?? {};
  const missing = (cfsi.missing_dims as string[]) ?? [];
  const total = Object.keys(dims).length + missing.length;
  return {
    snapshot_id: `snap_${targetAsOf.slice(0, 10)}`,
    as_of: targetAsOf,
    data_version: '2.0.0',
    cfsi: typeof cfsi.cfsi === 'number' ? cfsi.cfsi : null,
    dims: Object.fromEntries(
      Object.entries(dims).map(([k, v]) => [k, typeof v?.percentile === 'number' ? v.percentile : null]),
    ),
    missing_dims: missing,
    coverage: { ratio: total > 0 ? Object.keys(dims).length / total : 0 },
    level: (cfsi.level as SituationSnapshot['level']) ?? 'low',
    computed_at: new Date().toISOString(),
  };
}

export async function computeSituationFocus(
  runtime: CoreRuntime,
  snapshotId: string,
  focus: Omit<SituationFocus, 'derived_from'>,
  asOf?: string,
): Promise<SituationFocus> {
  const targetAsOf = asOf ?? new Date().toISOString();
  await runtime.kernel.signalCompute({ as_of: targetAsOf });
  return { ...focus, derived_from: snapshotId };
}

export async function getSituationOverview(
  runtime: CoreRuntime,
  asOf?: string,
): Promise<Record<string, unknown>> {
  const targetAsOf = asOf ?? new Date().toISOString();
  const [cfsi, signal, health, listed] = await Promise.all([
    runtime.kernel.cfsiCompute({ as_of: targetAsOf }).catch(() => null),
    runtime.kernel.signalCompute({ as_of: targetAsOf }).catch(() => null),
    runtime.collector.sourcesHealth().catch(() => ({ entries: [] })),
    runtime.collector.sourcesList().catch(() => ({ sources: [] })),
  ]);
  const enabledSet = new Set(
    Array.isArray(listed.sources)
      ? listed.sources.filter((s) => s.enabled !== false).map((s) => String(s.id ?? ''))
      : [],
  );
  const dims = cfsi?.dims;
  const coverage =
    dims && typeof dims === 'object'
      ? assessCoverage({
          availableDims: Object.keys(dims),
          missingDims: CFSI_DIMENSIONS.filter((key) => !Object.hasOwn(dims, key)),
        })
      : null;
  const investigations = listInvestigations(runtime)
    .filter((run) => Date.parse(run.as_of) <= Date.parse(targetAsOf))
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  const latest = investigations[0] ? getInvestigationCard(runtime, investigations[0].run_id) : null;
  const probabilities = signal?.horizons as Record<string, unknown> | undefined;
  const probability = (days: number) => {
    const value = probabilities?.[days] ?? probabilities?.[`h${days}`];
    return typeof value === 'number' && value >= 0 && value <= 1 ? value : null;
  };
  const pendingInbox = runtime.inbox.list().filter((p) => p.status === 'candidate').length;
  return {
    as_of: targetAsOf,
    cfsi,
    signal,
    coverage,
    investigations,
    latest,
    horizons: { h5: probability(5), h10: probability(10), h20: probability(20) },
    horizon_diagnostics: signal?.horizon_diagnostics,
    todos: [
      ...(pendingInbox > 0
        ? [
            {
              kind: 'inbox',
              count: pendingInbox,
              title: `待审提案（${pendingInbox} 条）`,
              detail: '来自蜂群或记忆沉淀的候选提案等待人工审批',
              label: '待审提案',
            },
          ]
        : []),
      ...(Array.isArray(health.entries)
        ? health.entries
            .filter((e) => enabledSet.has(String(e.source_id ?? '')) && e.state !== 'reachable')
            .slice(0, 3)
            .map((e) => ({
              kind: 'data',
              id: e.source_id,
              title: `采集源异常：${String(e.source_id)}`,
              detail: `当前状态 ${String(e.state ?? 'unreachable')}，点击前往资料库排查`,
              label: `采集异常: ${String(e.source_id)}`,
            }))
        : []),
    ],
  };
}

export async function getSeriesCatalog(runtime: CoreRuntime): Promise<Record<string, unknown>> {
  return await runtime.kernel.dbQuery({ view: 'series_catalog', limit: 500 });
}
