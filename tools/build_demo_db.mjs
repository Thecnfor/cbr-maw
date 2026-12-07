#!/usr/bin/env node
import { spawn } from 'node:child_process';
/**
 * 构建教程演示库 `data/demo/demo.duckdb`（构建产物，不入 git）。
 *
 * 为什么需要预构建：
 *   - 教程必须能“完整体验所有功能”，而工具链需要 120/252 日滚动窗口，
 *     33 天的危机档案窗口只能跑通 3/9 个工具；
 *   - 现场灌 4.9 万行约需 4~4.5 分钟，对首次进入教程的用户不可接受；
 *   - 预构建后教程启动只是拷贝文件（约 2 秒）。
 *
 * 用法：node tools/build_demo_db.mjs [--seed <path>] [--out <path>]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXT = process.platform === 'win32' ? '.exe' : '';
const KERNEL = path.join(ROOT, `build/bin/cbr-kernel${EXT}`);

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

/**
 * 种子：仓库自带 `data/seed/pit_primary_obs.jsonl.gz`（23 序列 / 4.9 万观测，
 * 2015-01-05 → 2026-10-28）。CI 与全新克隆都只有这一份，因此默认用它；
 * 本地若有解压版（`--seed` 指定或 `.local-workspace/seed_primary_obs.jsonl`）优先。
 */
function resolveSeed() {
  const explicit = arg('seed', null);
  if (explicit) return explicit;
  const local = path.join(ROOT, '.local-workspace/seed_primary_obs.jsonl');
  if (fs.existsSync(local)) return local;
  return path.join(ROOT, 'data/seed/pit_primary_obs.jsonl.gz');
}

/** .gz 种子解到临时文件，内核只吃明文 NDJSON。 */
function materializeSeed(seed) {
  if (!seed.endsWith('.gz')) return seed;
  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cbr-demo-seed-')), 'seed.jsonl');
  fs.writeFileSync(tmp, gunzipSync(fs.readFileSync(seed)));
  return tmp;
}

const seedPath = materializeSeed(resolveSeed());
const outPath = arg('out', path.join(ROOT, 'data/demo/demo.duckdb'));
const corpusDir = path.join(ROOT, 'data/knowledge/corpus');

if (!fs.existsSync(KERNEL)) {
  console.error(`缺少内核可执行体：${KERNEL}`);
  process.exit(1);
}
if (!fs.existsSync(seedPath)) {
  console.error(`缺少种子文件：${seedPath}`);
  process.exit(1);
}

for (const suffix of ['', '.wal', '.tmp', '.memory']) {
  fs.rmSync(`${outPath}${suffix}`, { recursive: true, force: true });
}
fs.mkdirSync(path.dirname(outPath), { recursive: true });

const requests = [
  {
    jsonrpc: '2.0',
    id: '1',
    method: 'initialize',
    params: {
      contract_version: '2.0.0',
      client_version: '1.0.0',
      workspace: outPath,
      data_home: path.dirname(outPath),
      resource_home: ROOT,
    },
  },
  {
    jsonrpc: '2.0',
    id: '2',
    method: 'pit.ingest',
    params: { source: 'tutorial-seed', path: seedPath, idempotency_key: 'tutorial_seed_v1' },
  },
  {
    jsonrpc: '2.0',
    id: '3',
    method: 'kb.index',
    params: { corpus_dir: corpusDir, force: true },
  },
  {
    jsonrpc: '2.0',
    id: '3b',
    method: 'memory.upsert',
    params: {
      rows: [
        {
          id: 'mi_crisis_2018_trade',
          store: 'mi',
          text: '2018中美贸易摩擦冲击：关税预期升温引发A股波动率与人民币汇率压力上升，跨境资本短线流出，信用利差走阔。',
          available_at: '2018-10-15T18:00:00+08:00',
          payload: { crisis: 'trade-friction-2018', risk_level: 'high' },
        },
        {
          id: 'mi_crisis_2019_cny7',
          store: 'mi',
          text: '2019人民币汇率破7冲击：离岸汇率突破7.0关口引发跨境资金流动警惕，外汇逆周期调节与流动性维稳工具介入。',
          available_at: '2019-08-06T18:00:00+08:00',
          payload: { crisis: 'cny-break7-2019', risk_level: 'high' },
        },
        {
          id: 'mi_crisis_2020_covid',
          store: 'mi',
          text: '2020全球疫情流动性冲击：VIX飙升至历史高位，美元流动性紧缩引发全球股债汇同步承压，CFSI跃升至极端压力分位。',
          available_at: '2020-03-16T18:00:00+08:00',
          payload: { crisis: 'covid-liquidity-2020', risk_level: 'critical' },
        },
        {
          id: 'mi_crisis_2022_fed',
          store: 'mi',
          text: '2022美联储激进加息冲击：美债10Y与2Y倒挂叠加美元走强，新兴市场资本外流压力与跨境融资成本显著抬升。',
          available_at: '2022-09-26T18:00:00+08:00',
          payload: { crisis: 'fed-hike-2022', risk_level: 'critical' },
        },
        {
          id: 'mi_crisis_2024_jpy',
          store: 'mi',
          text: '2024日元套息交易逆转：日本央行加息叠加美国就业数据走弱，套息平仓触发全球权益与汇率高波动共振。',
          available_at: '2024-08-05T18:00:00+08:00',
          payload: { crisis: 'jpy-carry-2024', risk_level: 'high' },
        },
      ],
    },
  },
  { jsonrpc: '2.0', id: '4', method: 'workspace.info', params: {} },
  { jsonrpc: '2.0', id: '5', method: 'shutdown', params: {} },
];

const child = spawn(
  KERNEL,
  ['--workspace', outPath, '--data-home', path.dirname(outPath), '--resource-home', ROOT],
  {
    stdio: ['pipe', 'pipe', 'pipe'],
  },
);

let stdout = '';
child.stdout.on('data', (b) => {
  stdout += b.toString('utf8');
});
child.stderr.on('data', (b) => process.stderr.write(b));

child.on('error', (err) => {
  console.error(`无法启动内核可执行体：${err.message}`);
  process.exit(1);
});

// 兜底超时：内核挂起（如首次向量化模型下载、机器很慢）时不能让 CI job 无限等待。
const WATCHDOG_MS = 45 * 60 * 1000;
let timedOut = false;
const watchdog = setTimeout(() => {
  timedOut = true;
  console.error(`内核在 ${WATCHDOG_MS / 60000} 分钟内未退出，终止子进程`);
  child.kill();
}, WATCHDOG_MS);

for (const req of requests) child.stdin.write(`${JSON.stringify(req)}\n`);

const code = await new Promise((resolve) => child.on('exit', resolve));
clearTimeout(watchdog);
const lines = stdout
  .split('\n')
  .filter(Boolean)
  .map((l) => {
    try {
      return JSON.parse(l);
    } catch {
      return null;
    }
  })
  .filter(Boolean);

const ingest = lines.find((l) => l.id === '2');
if (code !== 0 || timedOut || !ingest || ingest.error) {
  // 失败时把每一步的响应都打出来：initialize 失败（如工作区锁冲突）会让后续
  // 请求统一报 E_NOT_INITIALIZED，只打 ingest 会把真因埋在初始化阶段。
  console.error('教程库构建失败', {
    code,
    timedOut,
    initialize: lines.find((l) => l.id === '1'),
    ingest,
    kbIndex: lines.find((l) => l.id === '3'),
    memoryUpsert: lines.find((l) => l.id === '3b'),
  });
  process.exit(1);
}
const info = lines.find((l) => l.id === '4')?.result ?? {};
const sizeMb = (fs.statSync(outPath).size / 1024 / 1024).toFixed(1);
console.log(
  `教程库已生成：${path.relative(ROOT, outPath)}  ${sizeMb} MB  序列 ${info.series_count ?? '?'}  观测 ${info.obs_count ?? '?'}`,
);
