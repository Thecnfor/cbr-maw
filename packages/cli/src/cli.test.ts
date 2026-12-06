import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {
  createCoreRuntime,
  createInMemoryUiBridge,
  FileSecretStore,
  parseCbrEnv,
  resetCbrEnvCache,
  resolveIpcSocketPath,
} from '@cbr-maw/core';
import { appRouter } from '@cbr-maw/core/rpc';
import { RPCHandler } from '@orpc/server/node';
import { describe, expect, it } from 'vitest';
import { connectCbr } from './client.js';
import { createCbrMcpServer } from './mcp.js';

describe('@cbr-maw/cli UDS bridge & MCP server', () => {
  it('connects over UDS to live utility oRPC and registers MCP tools', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cbr-cli-uds-'));
    const sockPath = resolveIpcSocketPath(tmp, parseCbrEnv({}));
    process.env.CBR_DATA_HOME = tmp;
    process.env.CBR_SOCKET_PATH = sockPath;
    resetCbrEnvCache();

    const runtime = createCoreRuntime({
      repoRoot: path.resolve(import.meta.dirname, '../../..'),
      dataHome: tmp,
      secretStore: new FileSecretStore(tmp),
    });
    const dispatched: unknown[] = [];
    const uiBridge = createInMemoryUiBridge(async (cmd) => {
      dispatched.push(cmd);
      return { ok: true };
    });

    const handler = new RPCHandler(appRouter);
    const server = http.createServer(async (req, res) => {
      const { matched } = await handler.handle(req, res, { context: { runtime, uiBridge } });
      if (!matched && !res.writableEnded) {
        res.statusCode = 404;
        res.end();
      }
    });
    await new Promise<void>((resolve) => server.listen(sockPath, resolve));

    const conn = await connectCbr({ dataHome: tmp, repoRoot: runtime.repoRoot });
    try {
      expect(conn.mode).toBe('live-desktop');

      await conn.client.system.uiStateReport({
        space: 'investigation',
        title: '协同研判',
        asOf: '2024-08-05',
        currentRunId: 'run_demo_1',
        facts: [{ label: '定级', value: 'HIGH' }],
        resources: ['run://run_demo_1'],
        selection: null,
      });

      const uiState = await conn.client.system.uiStateGet();
      expect(uiState?.space).toBe('investigation');
      expect(uiState?.currentRunId).toBe('run_demo_1');

      const cmdRes = await conn.client.system.uiCommand({ action: 'navigate', space: 'doctor' });
      expect(cmdRes.ok).toBe(true);
      expect(dispatched).toEqual([{ action: 'navigate', space: 'doctor' }]);

      const envDiag = await conn.client.system.envDiagnostics();
      expect(envDiag.socketPath).toBe(sockPath);

      const mcp = createCbrMcpServer(conn);
      expect(mcp).toBeDefined();
      await mcp.close();
    } finally {
      await conn.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await runtime.shutdown();
      delete process.env.CBR_DATA_HOME;
      delete process.env.CBR_SOCKET_PATH;
      resetCbrEnvCache();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
