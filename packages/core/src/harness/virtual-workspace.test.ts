import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { VirtualWorkspace } from './virtual-workspace.js';

describe('VirtualWorkspace', () => {
  it('routes bare paths to role-private scratch and enforces role isolation', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cbr-ws-'));
    const ws = new VirtualWorkspace(dir);

    const written = ws.writeNote({
      rawPath: 'draft.md',
      roleId: 'regulator',
      op: 'write',
      content: 'hello regulator',
    });
    expect(written.relPath).toBe('roles/regulator/draft.md');
    expect(ws.listSummary('regulator')).toContain('ws://roles/regulator/draft.md');
    expect(ws.listSummary('investor')).toBe('');

    expect(() =>
      ws.writeNote({
        rawPath: 'roles/regulator/draft.md',
        roleId: 'investor',
        op: 'write',
        content: 'overwrite',
      }),
    ).toThrow(/权限拒绝/);
  });

  it('rejects path traversal and oversized payloads', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cbr-ws-'));
    const ws = new VirtualWorkspace(dir);

    expect(() =>
      ws.writeNote({ rawPath: '../escape.md', roleId: 'supervisor', op: 'write', content: 'x' }),
    ).toThrow(/非法工作区路径/);

    expect(() =>
      ws.writeNote({
        rawPath: 'shared/big.md',
        roleId: 'supervisor',
        op: 'write',
        content: 'a'.repeat(300 * 1024),
      }),
    ).toThrow(/单文件超过/);
  });
});
