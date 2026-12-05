import fs from 'node:fs';
import path from 'node:path';
import type { PromptManifest } from '@cbr-maw/contracts';
import { PromptManifestSchema } from '@cbr-maw/contracts';
import { parse as parseYaml } from 'yaml';

/**
 * Prompt Registry：把 prompt 当数据管理。
 *
 * 设计要点（harness-redesign D5）：
 * - 组合顺序固定 `base → domain → role → task → output`，不允许调用方自定义；
 * - 变量强类型：片段里出现的每个 `{{var}}` 都必须在 `variables` 声明，
 *   缺失直接抛 `PromptVariableMissing`，不做空串兜底（避免静默降级）。
 */

export class PromptVariableMissing extends Error {
  constructor(
    readonly promptId: string,
    readonly variable: string,
  ) {
    super(`prompt ${promptId} 缺少变量 ${variable}`);
    this.name = 'PromptVariableMissing';
  }
}

export class PromptFragmentMissing extends Error {
  constructor(
    readonly promptId: string,
    readonly ref: string,
  ) {
    super(`prompt ${promptId} 引用的片段 ${ref} 不存在`);
    this.name = 'PromptFragmentMissing';
  }
}

const VARIABLE_RE = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g;
const CATEGORY_ORDER = ['base', 'domain', 'role', 'task', 'output'] as const;

interface RegistryFile {
  version: string;
  fragments?: Record<string, Record<string, string>>;
  prompts: Array<{
    id: string;
    version: string;
    owner: string;
    target?: string;
    eval_suite?: string;
    variables?: string[];
    compose: string[];
  }>;
}

export interface PromptRegistry {
  /** 相对路径（registry.yaml 所在目录）→ 绝对路径。 */
  readonly dir: string;
  readonly version: string;
  readonly prompts: Map<string, PromptManifest & { compose: string[] }>;
  /** 读取片段正文。 */
  readFragment(ref: string): string;
  /** 组合并渲染。 */
  compose(promptId: string, vars?: Record<string, string | number>): string;
  /** 收集某 prompt 全部片段里出现的变量名（用于 lint）。 */
  declaredVariables(promptId: string): string[];
}

function resolveFragmentPath(dir: string, fragments: RegistryFile['fragments'], ref: string): string {
  const [category, name] = ref.split(':');
  if (!category || !name) throw new PromptFragmentMissing('<unknown>', ref);
  const declared = fragments?.[category]?.[name];
  if (declared) return path.join(dir, declared);
  // role / task 片段按目录约定解析，避免 registry 里重复登记每条角色。
  return path.join(dir, 'fragments', category, `${name}.md`);
}

export function loadRegistry(promptsDir: string): PromptRegistry {
  const dir = path.resolve(promptsDir);
  const registryPath = path.join(dir, 'registry.yaml');
  const raw = fs.readFileSync(registryPath, 'utf8');
  const parsed = parseYaml(raw) as RegistryFile;
  if (!parsed || !Array.isArray(parsed.prompts)) {
    throw new Error(`registry.yaml 结构不合法：${registryPath}`);
  }

  const prompts = new Map<string, PromptManifest & { compose: string[] }>();
  for (const p of parsed.prompts) {
    const manifest = PromptManifestSchema.parse({
      id: p.id,
      version: p.version,
      owner: p.owner,
      variables: p.variables ?? [],
      compose: p.compose,
      target: p.target,
      eval_suite: p.eval_suite,
    });
    prompts.set(p.id, { ...manifest, compose: p.compose });
  }

  const readFragment = (ref: string): string => {
    const file = resolveFragmentPath(dir, parsed.fragments, ref);
    if (!fs.existsSync(file)) throw new PromptFragmentMissing('<unknown>', ref);
    return fs.readFileSync(file, 'utf8');
  };

  const declaredVariables = (promptId: string): string[] => {
    const manifest = prompts.get(promptId);
    if (!manifest) throw new Error(`prompt ${promptId} 未在 registry 登记`);
    const found = new Set<string>();
    for (const ref of manifest.compose) {
      const text = readFragment(ref);
      for (const m of text.matchAll(VARIABLE_RE)) found.add(m[1]);
    }
    return [...found].sort();
  };

  const compose = (promptId: string, vars: Record<string, string | number> = {}): string => {
    const manifest = prompts.get(promptId);
    if (!manifest) throw new Error(`prompt ${promptId} 未在 registry 登记`);
    const declared = new Set(manifest.variables);
    const parts: string[] = [];
    for (const ref of manifest.compose) {
      const text = readFragment(ref);
      for (const m of text.matchAll(VARIABLE_RE)) {
        const name = m[1];
        if (!declared.has(name)) {
          throw new PromptVariableMissing(promptId, name);
        }
      }
      parts.push(
        text.replace(VARIABLE_RE, (_all, name: string) => {
          if (!(name in vars)) throw new PromptVariableMissing(promptId, name);
          return String(vars[name]);
        }),
      );
    }
    return parts.join('\n\n---\n\n');
  };

  return { dir, version: parsed.version, prompts, readFragment, compose, declaredVariables };
}

/** 组合顺序校验：compose 必须按 base → domain → role → task → output 递增。 */
export function composeOrderViolations(compose: string[]): string[] {
  const problems: string[] = [];
  let last = -1;
  for (const ref of compose) {
    const idx = CATEGORY_ORDER.indexOf(ref.split(':')[0] as (typeof CATEGORY_ORDER)[number]);
    if (idx < 0) {
      problems.push(`未知片段类别：${ref}`);
      continue;
    }
    if (idx < last) problems.push(`片段顺序错误：${ref} 出现在更靠后的类别之后`);
    last = Math.max(last, idx);
  }
  return problems;
}
