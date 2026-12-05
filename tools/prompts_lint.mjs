import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';

/**
 * `pnpm prompts:lint` —— Prompt Registry 静态校验。
 *
 * 校验项（对应 harness-redesign D5 门禁）：
 * 1. registry.yaml 结构合法，id 唯一；
 * 2. 每个 compose 引用的片段文件存在；
 * 3. 片段里出现的 {{变量}} 与 manifest.variables 完全一致（双向）；
 * 4. owner 非空；
 * 5. compose 顺序符合 base → domain → role → task → output。
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PROMPTS_DIR = path.join(ROOT, 'configs/prompts');
const ORDER = ['base', 'domain', 'role', 'task', 'output'];
const VAR_RE = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g;

const errors = [];
const warnings = [];

function fail(msg) {
  errors.push(msg);
}

const raw = fs.readFileSync(path.join(PROMPTS_DIR, 'registry.yaml'), 'utf8');
const registry = parseYaml(raw);

if (!registry || !Array.isArray(registry.prompts)) {
  fail('registry.yaml 缺少 prompts 数组');
}

const declaredFragments = registry?.fragments ?? {};

function fragmentPath(ref) {
  const [category, name] = ref.split(':');
  const declared = declaredFragments?.[category]?.[name];
  if (declared) return path.join(PROMPTS_DIR, declared);
  return path.join(PROMPTS_DIR, 'fragments', category, `${name}.md`);
}

const seenIds = new Set();

for (const prompt of registry?.prompts ?? []) {
  const id = prompt.id;
  if (!id) {
    fail('存在缺少 id 的 prompt');
    continue;
  }
  if (seenIds.has(id)) fail(`prompt id 重复：${id}`);
  seenIds.add(id);

  if (!prompt.owner || !String(prompt.owner).trim()) fail(`${id} 缺少 owner`);
  if (!prompt.version) warnings.push(`${id} 未声明 version`);
  if (!Array.isArray(prompt.compose) || prompt.compose.length === 0) {
    fail(`${id} 的 compose 为空`);
    continue;
  }

  // 顺序
  let last = -1;
  for (const ref of prompt.compose) {
    const idx = ORDER.indexOf(ref.split(':')[0]);
    if (idx < 0) {
      fail(`${id} 引用未知片段类别：${ref}`);
      continue;
    }
    if (idx < last) fail(`${id} 片段顺序错误：${ref}`);
    last = Math.max(last, idx);
  }

  // 片段存在性 + 变量一致性
  const found = new Set();
  for (const ref of prompt.compose) {
    const file = fragmentPath(ref);
    if (!fs.existsSync(file)) {
      fail(`${id} 引用的片段不存在：${ref} → ${path.relative(ROOT, file)}`);
      continue;
    }
    const text = fs.readFileSync(file, 'utf8');
    for (const m of text.matchAll(VAR_RE)) found.add(m[1]);
  }

  const declared = new Set(prompt.variables ?? []);
  const missingDecl = [...found].filter((v) => !declared.has(v));
  const unusedDecl = [...declared].filter((v) => !found.has(v));
  if (missingDecl.length) fail(`${id} 片段使用了未声明变量：${missingDecl.join(', ')}`);
  if (unusedDecl.length) fail(`${id} 声明了未使用变量：${unusedDecl.join(', ')}`);
}

for (const w of warnings) console.warn(`WARN  ${w}`);
if (errors.length) {
  for (const e of errors) console.error(`FAIL  ${e}`);
  console.error(`\nprompts:lint 失败：${errors.length} 个问题`);
  process.exit(1);
}
console.log(
  `prompts:lint 通过：${seenIds.size} 个 prompt，${Object.values(declaredFragments).length} 组显式片段映射`,
);
