import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadHarnessConfig, resetHarnessConfigCache } from './harness-config.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

describe('loadHarnessConfig', () => {
  it('loads and validates configs/harness.yaml', () => {
    resetHarnessConfigCache();
    const cfg = loadHarnessConfig(REPO_ROOT);
    expect(cfg.explore.max_steps).toBe(8);
    expect(cfg.explore.default_reasoning_effort).toBe('medium');
    expect(cfg.explore.auto_ingest_uploads).toBe(true);
    expect(cfg.workspace.max_file_bytes).toBe(256 * 1024);
  });

  it('falls back to defaults when repoRoot has no configs/harness.yaml', () => {
    resetHarnessConfigCache();
    const cfg = loadHarnessConfig('/tmp/nonexistent-cbr-root');
    expect(cfg.explore.max_steps).toBe(8);
  });
});
