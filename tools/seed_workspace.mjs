import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { SidecarSupervisor } from '../packages/core/dist/sidecar/supervisor.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_HOME = path.join(ROOT, '.local-workspace');
const WS_DIR = path.join(DATA_HOME, 'workspace');
fs.mkdirSync(WS_DIR, { recursive: true });
const WS_DB = path.join(WS_DIR, 'cbr.duckdb');

const ext = process.platform === 'win32' ? '.exe' : '';
const kernelBin = path.join(ROOT, `build/bin/cbr-kernel${ext}`);
if (!fs.existsSync(kernelBin)) {
  console.error('cbr-kernel binary not found at', kernelBin);
  process.exit(1);
}

const kernel = new SidecarSupervisor({
  name: 'kernel',
  binaryPath: kernelBin,
  args: ['--workspace', WS_DB, '--data-home', DATA_HOME, '--resource-home', ROOT],
  workspace: WS_DB,
  dataHome: DATA_HOME,
  resourceHome: ROOT,
});

async function main() {
  await kernel.ensureStarted();
  // 仓库自带 gz 种子；本地也可用 `--seed` 覆盖。
  const gz = path.join(ROOT, 'data/seed/pit_primary_obs.jsonl.gz');
  const rawObsPath = fs.existsSync(gz) ? gz : path.join(ROOT, 'data/campaigns/jpy-carry-2024/obs.jsonl');

  const DERIVED = new Set([
    'market.cn_bond.cgb_index',
    'market.cn_bond.term_spread',
    'market.fx.cnh_cny_gap',
    'market.global.cn_us_spread',
  ]);
  const filteredPath = path.join(DATA_HOME, 'seed_primary_obs.jsonl');
  const raw = rawObsPath.endsWith('.gz')
    ? gunzipSync(fs.readFileSync(rawObsPath)).toString('utf8')
    : fs.readFileSync(rawObsPath, 'utf8');
  const lines = raw.split('\n').filter((l) => {
    if (!l.trim()) return false;
    const row = JSON.parse(l);
    return !DERIVED.has(row.series_id);
  });
  fs.writeFileSync(filteredPath, lines.join('\n') + '\n', 'utf8');

  console.log(`Ingesting ${lines.length} primary PIT observations...`);
  const ingestRes = await kernel.request(
    'pit.ingest',
    {
      source: 'seed-real-pit',
      path: filteredPath,
      idempotency_key: 'seed_workspace_v1',
    },
    600000,
  );
  console.log('pit.ingest:', JSON.stringify(ingestRes).slice(0, 220));

  for (const d of ['2024-08-05T18:00:00+08:00', '2022-03-16T18:00:00+08:00', '2020-03-19T18:00:00+08:00']) {
    const cfsi = await kernel.request('cfsi.compute', { as_of: d }, 30000);
    console.log(`cfsi.compute(${d.slice(0, 10)}):`, JSON.stringify(cfsi).slice(0, 160));
  }

  const info = await kernel.request('workspace.info', {});
  console.log('workspace.info:', JSON.stringify(info));
  await kernel.shutdown();
}

main().catch(async (err) => {
  console.error(err);
  await kernel.shutdown();
  process.exit(1);
});
