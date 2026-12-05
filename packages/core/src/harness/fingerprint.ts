import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { HarnessFingerprint } from '@cbr-maw/contracts';

/**
 * 论文可复现指纹（harness-redesign §13.3）。
 *
 * 每张 DecisionCard 都写指纹；消融实验锁定指纹，保证同一实验配置跨时间可复现。
 */

export interface FingerprintInput {
  promptsDir: string;
  modelSlots: Record<string, { provider: string; model: string }>;
  jevVersion: string | null;
  toolRegistryVersion: string;
  skillsDir?: string;
  pitStrict: boolean;
}

/** 对目录下所有文件内容做稳定哈希（按相对路径排序，忽略时间戳）。 */
export function hashDirectory(dir: string): string {
  if (!fs.existsSync(dir)) return crypto.createHash('sha256').update('').digest('hex');
  const files: string[] = [];
  const walk = (d: string) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === '__snapshots__') continue;
        walk(full);
      } else if (entry.isFile()) {
        files.push(full);
      }
    }
  };
  walk(dir);
  files.sort();
  const hash = crypto.createHash('sha256');
  for (const file of files) {
    hash.update(path.relative(dir, file));
    hash.update('\0');
    hash.update(fs.readFileSync(file));
    hash.update('\0');
  }
  return hash.digest('hex');
}

export function computeHarnessFingerprint(input: FingerprintInput): HarnessFingerprint {
  return {
    prompt_registry_hash: hashDirectory(input.promptsDir),
    model_slots: input.modelSlots,
    jev_version: input.jevVersion,
    tool_registry_version: input.toolRegistryVersion,
    active_skills_hash: input.skillsDir ? hashDirectory(input.skillsDir) : hashDirectory(''),
    pit_strict: input.pitStrict,
  };
}
