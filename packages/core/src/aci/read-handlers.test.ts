import { describe, expect, it, vi } from 'vitest';
import type { AciContext } from './gate.js';
import type { VerbDeps } from './verbs.js';
import { handleVerbRead } from './read-handlers.js';

const ctx: AciContext = {
  sessionId: 's1',
  roleId: 'single',
  asOf: '2026-12-08T00:00:00.000Z',
  pitStrict: false,
  tainted: false,
  workspaceDir: '/tmp/cbr-test-workspace',
};

describe('kb document read compatibility', () => {
  it('retries legacy kb://doc_id as a document handle after chunk miss', async () => {
    const request = vi
      .fn()
      .mockRejectedValueOnce(new Error('知识分片 doc_real 不存在'))
      .mockResolvedValueOnce({
        slice_kind: 'lines',
        doc_meta: { doc_id: 'doc_real', title: '附件' },
        payload: { text: '真实正文', locator: 'L1-L2' },
        next_cursor: null,
      });
    const deps = { kernel: { request } } as unknown as VerbDeps;

    const result = await handleVerbRead(deps, ctx, { uri: 'kb://doc_real' });
    expect((result.payload as { ok: boolean }).ok).toBe(true);
    expect(request).toHaveBeenNthCalledWith(
      2,
      'doc.read',
      expect.objectContaining({ uri: 'kb://doc/doc_real' }),
    );
    expect(JSON.stringify(result.payload)).toContain('真实正文');
  });
});
