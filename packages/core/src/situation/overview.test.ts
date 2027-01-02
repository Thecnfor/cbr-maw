import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import type { CoreRuntime } from '../runtime/context.js';
import { getSituationOverview } from './overview.js';

const home = mkdtempSync(join(tmpdir(), 'cbr-overview-'));
afterEach(() => rmSync(home, { recursive: true, force: true }));

it('按时点返回真实案卷、缺口和各期限独立概率', async () => {
  mkdirSync(join(home, 'traces'), { recursive: true });
  for (const [run_id, as_of, created_at] of [
    ['run_c', '2025-02-02', '2025-02-02T10:00:00Z'],
    ['run_b', '2025-02-01', '2025-02-01T10:00:00Z'],
    ['run_a', '2025-02-01', '2025-02-01T11:00:00Z'],
  ]) {
    writeFileSync(join(home, 'traces', run_id + '.json'), JSON.stringify({ run_id, as_of, created_at }));
  }
  const runtime = {
    dataHome: home,
    inbox: { list: () => [] },
    collector: { sourcesHealth: async () => ({ entries: [] }), sourcesList: async () => ({ sources: [] }) },
    kernel: {
      cfsiCompute: async () => ({ dims: { equity: {}, bond: {}, global: {} } }),
      signalCompute: async () => ({ horizons: { '5': 0, '10': null, '20': 0.7 } }),
    },
  } as unknown as CoreRuntime;
  const result = await getSituationOverview(runtime, '2025-02-01T12:00:00Z');
  expect(result.investigations).toMatchObject([{ run_id: 'run_a' }, { run_id: 'run_b' }]);
  expect(result.latest).toMatchObject({ run_id: 'run_a' });
  expect(result.horizons).toEqual({ h5: 0, h10: null, h20: 0.7 });
  expect(result.coverage).toMatchObject({ dimsCovered: 3, gaps: [
    { dimension: 'crossborder' }, { dimension: 'credit' }, { dimension: 'fx' },
  ] });
});
