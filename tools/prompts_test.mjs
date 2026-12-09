import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';

/**
 * `pnpm prompts:test` —— Prompt 渲染与硬约束断言。
 *
 * 不依赖 LLM：用占位值渲染每个 prompt，检查
 * 1. 渲染后不残留 {{变量}}；
 * 2. 不含被禁止的确定性表述（必涨/必跌/稳赚）。
 *
 * 快照是本地生成的审阅产物，不随 Git 分发：
 * - `--check` 额外要求已有快照与当前渲染结果逐字一致；
 * - `--update` 重写快照。
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PROMPTS_DIR = path.join(ROOT, 'configs/prompts');
const SNAP_DIR = path.join(PROMPTS_DIR, '__snapshots__');
const VAR_RE = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g;
const FORBIDDEN = ['必涨', '必跌', '稳赚'];

const update = process.argv.includes('--update');
const checkSnapshot = process.argv.includes('--check');
if (update && checkSnapshot) {
  console.error('--update 与 --check 不能同时使用');
  process.exit(2);
}
const registry = parseYaml(fs.readFileSync(path.join(PROMPTS_DIR, 'registry.yaml'), 'utf8'));
const declaredFragments = registry.fragments ?? {};

function fragmentPath(ref) {
  const [category, name] = ref.split(':');
  const declared = declaredFragments?.[category]?.[name];
  if (declared) return path.join(PROMPTS_DIR, declared);
  return path.join(PROMPTS_DIR, 'fragments', category, `${name}.md`);
}

if (update) fs.mkdirSync(SNAP_DIR, { recursive: true });

const problems = [];
let written = 0;
let checked = 0;

for (const prompt of registry.prompts ?? []) {
  const vars = {};
  for (const v of prompt.variables ?? []) vars[v] = `<${v}>`;

  const parts = [];
  for (const ref of prompt.compose) {
    const file = fragmentPath(ref);
    if (!fs.existsSync(file)) {
      problems.push(`${prompt.id}: 片段不存在 ${ref}`);
      continue;
    }
    parts.push(
      fs
        .readFileSync(file, 'utf8')
        .replace(/\r\n/g, '\n')
        .replace(VAR_RE, (_all, name) => (name in vars ? vars[name] : `{{${name}}}`)),
    );
  }
  const rendered = parts.join('\n\n---\n\n');

  if (/\{\{\s*[a-zA-Z0-9_]+\s*\}\}/.test(rendered)) problems.push(`${prompt.id}: 渲染后仍残留未替换变量`);
  // 只在「正面宣称」时判违规：出现在禁止性语句里的词是规则本身，不算问题。
  const NEGATION = /禁止|不得|不使用|不要|严禁|不得使用/;
  for (const line of rendered.split('\n')) {
    if (NEGATION.test(line)) continue;
    for (const word of FORBIDDEN) {
      if (line.includes(word)) problems.push(`${prompt.id}: 含被禁确定性表述「${word}」`);
    }
  }

  const snapFile = path.join(SNAP_DIR, `${prompt.id}.md`);
  if (update) {
    fs.writeFileSync(snapFile, rendered, 'utf8');
    written++;
  } else if (checkSnapshot) {
    if (!fs.existsSync(snapFile)) {
      problems.push(`${prompt.id}: 快照不存在（先运行 pnpm prompts:test -- --update）`);
    } else {
      const prev = fs.readFileSync(snapFile, 'utf8').replace(/\r\n/g, '\n');
      if (prev !== rendered) {
        problems.push(`${prompt.id}: 快照不一致（如属预期变更，运行 pnpm prompts:test -- --update）`);
      }
    }
  }
  checked++;
}

if (problems.length) {
  for (const p of problems) console.error(`FAIL  ${p}`);
  console.error(`\nprompts:test 失败：${problems.length} 个问题`);
  process.exit(1);
}
const mode = update ? `已写入快照 ${written} 个` : checkSnapshot ? '本地快照一致' : '未启用快照比对';
console.log(`prompts:test 通过：${checked} 个 prompt（${mode}）`);
