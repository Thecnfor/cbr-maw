import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ensureWorkspaceModelLink } from './model-link.js';

const repoRoot = fileURLToPath(new URL('../../../..', import.meta.url));
const tempDirs: string[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(
    tempDirs.splice(0).map((dir) => fs.promises.rm(dir, { recursive: true, force: true })),
  );
});

describe.runIf(process.platform === 'win32')('Windows workspace model link', () => {
  it('makes the packaged local model readable when directory symlinks require elevation', async () => {
    const originalSymlink = fs.symlinkSync;
    vi.spyOn(fs, 'symlinkSync').mockImplementation(((
      target: fs.PathLike,
      linkPath: fs.PathLike,
      type?: Parameters<typeof fs.symlinkSync>[2],
    ) => {
      if (type === 'dir') {
        throw Object.assign(new Error('A required privilege is not held by the client'), {
          code: 'EPERM',
        });
      }
      return originalSymlink(target, linkPath, type);
    }) as typeof fs.symlinkSync);

    const dataHome = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'cbr 中文 空格 model-'));
    tempDirs.push(dataHome);
    const workspace = path.join(dataHome, 'workspaces/default.duckdb');
    ensureWorkspaceModelLink(repoRoot, workspace);

    const modelConfig = path.join(
      `${workspace}.memory`,
      'models',
      'bge-small-zh-v1.5',
      'config.json',
    );
    expect(fs.existsSync(modelConfig)).toBe(true);
    expect(JSON.parse(fs.readFileSync(modelConfig, 'utf8'))).toBeTypeOf('object');
  });

  it('repairs a model junction left by a previous portable extraction directory', async () => {
    const dataHome = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'cbr stale junction-'));
    tempDirs.push(dataHome);
    const workspace = path.join(dataHome, 'workspaces/default.duckdb');
    const staleTarget = path.join(dataHome, 'old portable resources');
    const modelLink = path.join(`${workspace}.memory`, 'models', 'bge-small-zh-v1.5');
    fs.mkdirSync(staleTarget, { recursive: true });
    fs.writeFileSync(path.join(staleTarget, 'config.json'), JSON.stringify({ stale: true }));
    fs.mkdirSync(path.dirname(modelLink), { recursive: true });
    fs.symlinkSync(staleTarget, modelLink, 'junction');

    ensureWorkspaceModelLink(repoRoot, workspace);
    const config = JSON.parse(fs.readFileSync(path.join(modelLink, 'config.json'), 'utf8'));
    expect(config.stale).not.toBe(true);
    expect(fs.realpathSync(modelLink)).toBe(
      fs.realpathSync(path.join(repoRoot, 'data/models/bge-small-zh-v1.5')),
    );
  });

  it('repairs a dangling junction after the previous portable directory is removed', async () => {
    const dataHome = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'cbr dangling junction-'));
    tempDirs.push(dataHome);
    const workspace = path.join(dataHome, 'workspaces/default.duckdb');
    const staleTarget = path.join(dataHome, 'removed portable resources');
    const modelLink = path.join(`${workspace}.memory`, 'models', 'bge-small-zh-v1.5');
    fs.mkdirSync(staleTarget, { recursive: true });
    fs.mkdirSync(path.dirname(modelLink), { recursive: true });
    fs.symlinkSync(staleTarget, modelLink, 'junction');
    fs.rmSync(staleTarget, { recursive: true, force: true });

    ensureWorkspaceModelLink(repoRoot, workspace);

    expect(fs.realpathSync(modelLink)).toBe(
      fs.realpathSync(path.join(repoRoot, 'data/models/bge-small-zh-v1.5')),
    );
    expect(fs.existsSync(path.join(modelLink, 'model.onnx'))).toBe(true);
  });
});
