import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { windowsTreeKillArgs } from './process-tree.js';
import { SidecarSupervisor, sidecarRequestError } from './supervisor.js';

describe('SidecarSupervisor startup failures', () => {
  it('stops retrying a missing executable after the startup limit', async () => {
    const kernel = new SidecarSupervisor({
      name: 'kernel',
      binaryPath: path.join(process.cwd(), 'definitely-missing-cbr-kernel.exe'),
      args: [],
      workspace: ':memory:',
      dataHome: process.cwd(),
      resourceHome: process.cwd(),
    });

    for (let attempt = 0; attempt < 4; attempt += 1) {
      await expect(kernel.ensureStarted()).rejects.toThrow();
    }

    await expect(kernel.ensureStarted()).rejects.toMatchObject({
      kind: 'E_PLATFORM_UNSUPPORTED',
    });
    expect(kernel.stderrLogs.filter((line) => line.includes('[spawn-err]'))).toHaveLength(4);
    await kernel.shutdown();
  });
});

describe('initialize timeout cleanup', () => {
  it('terminates a child that never completes the handshake', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cbr-sidecar-timeout-'));
    const pidFile = path.join(dir, 'child.pid');
    const script = path.join(dir, 'hang.mjs');
    fs.writeFileSync(
      script,
      `import fs from 'node:fs';\nfs.writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));\nsetInterval(() => {}, 60_000);\n`,
    );
    const kernel = new SidecarSupervisor({
      name: 'kernel',
      binaryPath: process.execPath,
      args: [script],
      workspace: ':memory:',
      dataHome: dir,
      resourceHome: dir,
      initializeTimeoutMs: 2000,
    });

    try {
      await expect(kernel.ensureStarted()).rejects.toMatchObject({ kind: 'E_TIMEOUT' });
      const pid = Number(fs.readFileSync(pidFile, 'utf8'));
      const deadline = Date.now() + 5000;
      let running = true;
      while (Date.now() < deadline) {
        try {
          process.kill(pid, 0);
          await new Promise((resolve) => setTimeout(resolve, 50));
        } catch {
          running = false;
          break;
        }
      }
      expect(running).toBe(false);
    } finally {
      await kernel.shutdown();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 15000);

  it('uses taskkill with tree and force flags on Windows', () => {
    expect(windowsTreeKillArgs(4321)).toEqual(['/PID', '4321', '/T', '/F']);
  });
});

describe('sidecarRequestError', () => {
  it('preserves the actionable reason from JSON-RPC error details', () => {
    const error = sidecarRequestError({
      code: -32603,
      message: '投喂箱处理失败',
      data: {
        kind: 'E_INTERNAL',
        retryable: false,
        detail: { reason: '拒绝目录不可创建' },
      },
    });
    expect(error.kind).toBe('E_INTERNAL');
    expect(error.retryable).toBe(false);
    expect(error.message).toBe('投喂箱处理失败：拒绝目录不可创建');
  });
});
