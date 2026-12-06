import fs from 'node:fs';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';

export const ReasoningEffortSchema = z.enum(['low', 'medium', 'high']);
export type ReasoningEffort = z.infer<typeof ReasoningEffortSchema>;

export const HarnessYamlSchema = z.object({
  explore: z
    .object({
      max_steps: z.number().int().min(1).max(32).default(8),
      relevance_threshold: z.number().min(0).max(1).default(0.35),
      default_reasoning_effort: ReasoningEffortSchema.default('medium'),
      auto_ingest_uploads: z.boolean().default(true),
      default_search_max_urls: z.number().int().min(1).max(10).default(3),
    })
    .prefault({}),
  workspace: z
    .object({
      max_file_bytes: z
        .number()
        .int()
        .positive()
        .default(256 * 1024),
      max_workspace_bytes: z
        .number()
        .int()
        .positive()
        .default(10 * 1024 * 1024),
      summary_max_chars: z.number().int().positive().default(800),
    })
    .prefault({}),
  trace: z
    .object({
      large_attr_bytes: z
        .number()
        .int()
        .positive()
        .default(16 * 1024),
    })
    .prefault({}),
  rsi: z
    .object({
      auto_record_reflection: z.boolean().default(true),
      gepa_max_files: z.number().int().positive().default(50),
      gepa_max_examples: z.number().int().positive().default(20),
    })
    .prefault({}),
});

export type HarnessYamlConfig = z.infer<typeof HarnessYamlSchema>;

let cached: { root: string; config: HarnessYamlConfig } | null = null;

/** 从 `configs/harness.yaml` 加载并校验内部 Harness 配置；缺失文件时回退安全默认值。 */
export function loadHarnessConfig(repoRoot?: string): HarnessYamlConfig {
  const root = repoRoot ?? process.cwd();
  if (cached && cached.root === root) return cached.config;
  const file = path.join(root, 'configs', 'harness.yaml');
  let raw: unknown = {};
  if (fs.existsSync(file)) {
    raw = parseYaml(fs.readFileSync(file, 'utf8')) ?? {};
  }
  const config = HarnessYamlSchema.parse(raw);
  cached = { root, config };
  return config;
}

export function resetHarnessConfigCache(): void {
  cached = null;
}
