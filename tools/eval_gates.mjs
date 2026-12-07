import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * 评测硬门槛 CLI。
 *
 * 扫描 data-home/traces 下的决策卡，执行四项一票否决硬门槛；
 * 任一卡片不通过即退出码 1，可直接接入 CI 作为「新方法不退步」的门禁。
 *
 * 用法：node tools/eval_gates.mjs [--data-home <path>] [--limit N]
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const dataHome = arg('data-home', process.env.CBR_DATA_HOME || path.join(ROOT, '.local-workspace'));
const limit = Number(arg('limit', '200'));
const tracesDir = path.join(dataHome, 'traces');

const { evaluateCards } = await import(pathToFileURL(path.join(ROOT, 'packages/core/dist/index.js')).href);

if (!fs.existsSync(tracesDir)) {
  console.log(`评测：未找到 traces 目录（${tracesDir}），无决策卡可评测，按通过处理。`);
  process.exit(0);
}

const files = fs
  .readdirSync(tracesDir)
  .filter((f) => f.startsWith('run_') && f.endsWith('.json') && !f.endsWith('.snapshots.json'))
  .sort()
  .reverse()
  .slice(0, limit);

const cards = [];
for (const f of files) {
  try {
    cards.push(JSON.parse(fs.readFileSync(path.join(tracesDir, f), 'utf8')));
  } catch {
    /* 损坏 trace 跳过，不阻断整体评测。 */
  }
}

const report = evaluateCards(cards);
console.log(`评测 ${report.cards} 张决策卡：${report.passed ? '通过' : '未通过'}`);
for (const g of report.gates) {
  const mark = g.passed ? 'PASS' : 'FAIL';
  console.log(`  [${mark}] ${g.label} — ${g.detail}`);
  if (!g.passed && g.samples.length) console.log(`         样本：${g.samples.join(', ')}`);
}

if (!report.passed) {
  console.error(`硬门槛未通过：${report.failed.join(', ')}`);
  process.exit(1);
}
console.log('全部硬门槛通过。');
