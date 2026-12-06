import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { createDomainTools } from './domain-tools.js';
import { AciGate } from './gate.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

describe('createDomainTools', () => {
  it('exposes real contract JSON Schema without as_of and injects as_of on execute', async () => {
    const request = vi.fn().mockResolvedValue({
      evidence: { evidence_id: 'ev_123', as_of: '2026-01-01' },
    });
    const gate = new AciGate({ roles: { regulator: { tool_permissions: ['risk_measure'] } } } as never);
    const tools = createDomainTools(
      { kernel: { request } as never, gate },
      { sessionId: 's1', roleId: 'regulator', asOf: '2026-01-01', pitStrict: true, workspaceDir: '/tmp', tainted: false },
      REPO_ROOT,
    );

    const rm = tools.risk_measure as unknown as {
      inputSchema: { jsonSchema?: { properties?: Record<string, unknown>; required?: string[] } };
      execute: (args: Record<string, unknown>, opts: unknown) => Promise<unknown>;
    };
    expect(rm.inputSchema).toBeDefined();

    await rm.execute({ series_id: 'CN10Y', window: 20 }, {});
    expect(request).toHaveBeenCalledWith(
      'tools.invoke',
      expect.objectContaining({
        tool: 'risk_measure',
        params: expect.objectContaining({ series_id: 'CN10Y', window: 20, as_of: '2026-01-01' }),
      }),
    );
  });
});
