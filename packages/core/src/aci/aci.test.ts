import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { AciGate } from './gate.js';
import type { AciContext } from './gate.js';
import { aciErr, aciOk, decodeCursor, encodeCursor, estimateTokens, MAX_ENVELOPE_TOKENS } from './envelope.js';
import { formatUri, isSafeWorkspacePath, parseUri, workspaceUri } from './uri.js';
import { ProposalInbox } from '../collab/inbox.js';
import type { DecisionPort } from '../llm/decision-port.js';
import { verbCite, verbFetch, verbNote, verbRead } from './verbs.js';

const roles = {
  regulator: {
    display_name: '监管',
    tool_permissions: ['risk_measure', 'systemic_risk'],
    info_permissions: ['market.cn_equity'],
    horizon_days: 20,
    thresholds: {},
    decision_loss_weights: {},
  },
};

const ctx: AciContext = {
  sessionId: 's_test',
  roleId: 'regulator',
  asOf: '2020-03-20',
  pitStrict: true,
  tainted: false,
  workspaceDir: '/tmp/cbr-ws',
};

describe('aci uri', () => {
  it('parses and formats all supported schemes', () => {
    for (const scheme of ['series', 'ev', 'kb', 'mem', 'wiki', 'bb', 'ws', 'web', 'run'] as const) {
      const uri = formatUri(scheme, 'abc_123');
      expect(parseUri(uri)).toEqual({ scheme, path: 'abc_123' });
    }
    expect(parseUri('view://current')).toEqual({ scheme: 'view', path: 'current' });
  });

  it('rejects unknown schemes and non-current view uris', () => {
    expect(parseUri('http://example.com')).toBeNull();
    expect(parseUri('view://other')).toBeNull();
    expect(parseUri('ev://')).toBeNull();
  });

  it('blocks workspace path traversal', () => {
    expect(isSafeWorkspacePath('notes/a.md')).toBe(true);
    expect(isSafeWorkspacePath('../etc/passwd')).toBe(false);
    expect(isSafeWorkspacePath('/etc/passwd')).toBe(false);
    expect(() => workspaceUri('a/../../b')).toThrow();
  });
});

describe('aci envelope', () => {
  it('round-trips cursors', () => {
    expect(decodeCursor(encodeCursor(42))).toBe(42);
    expect(decodeCursor(null)).toBe(0);
    expect(decodeCursor('garbage')).toBe(0);
  });

  it('estimates CJK tokens conservatively', () => {
    expect(estimateTokens('中文四个字')).toBe(5);
    expect(estimateTokens('abcdefgh')).toBe(2);
  });

  it('builds ok and err envelopes', () => {
    const ok = aciOk({ handle: 'ev://1', summary: 'ok', asOf: '2020-01-01', provenance: { source: 't' } });
    expect(ok.ok).toBe(true);
    expect(ok.cursor).toBeNull();
    const err = aciErr({ kind: 'E_RATE_LIMITED', reason: 'r', hint: 'h' });
    expect(err.ok).toBe(false);
    expect(err.retryable).toBe(true);
    expect(MAX_ENVELOPE_TOKENS).toBe(1500);
  });
});

describe('aci gate', () => {
  const gate = new AciGate({ roles, fetchAllowlist: ['trusted.example.com'] });

  it('denies tools outside tool_permissions', () => {
    expect(gate.canInvokeTool(ctx, 'risk_measure')).toBeNull();
    const denied = gate.canInvokeTool(ctx, 'capital_flow');
    expect(denied?.kind).toBe('E_PERMISSION_DENIED');
    expect(denied?.hint).toContain('risk_measure');
  });

  it('denies unknown roles by default', () => {
    const denied = gate.canInvokeTool({ ...ctx, roleId: 'ghost' }, 'risk_measure');
    expect(denied?.kind).toBe('E_PERMISSION_DENIED');
  });

  it('enforces pit_strict by rejecting future sources', () => {
    expect(gate.checkPit(ctx, '2020-03-01')).toBeNull();
    const denied = gate.checkPit(ctx, '2024-06-01');
    expect(denied?.kind).toBe('E_PIT_VIOLATION');
    expect(denied?.hint).toContain('历史回放');
  });

  it('escalates egress when context is tainted', () => {
    expect(gate.requiresHumanForEgress({ ...ctx, tainted: true }, { url: 'https://evil.com/x' })).toContain(
      '非白名单',
    );
    expect(
      gate.requiresHumanForEgress({ ...ctx, tainted: true }, { url: 'https://trusted.example.com/x' }),
    ).toBeNull();
    expect(gate.requiresHumanForEgress(ctx, { url: 'https://evil.com/x' })).toBeNull();
    expect(gate.requiresHumanForEgress({ ...ctx, tainted: true }, { proposeTarget: 'wiki' })).toContain(
      '人工确认',
    );
  });
});

describe('aci read bb://', () => {
  const gate = new AciGate({ roles });

  it('only exposes promoted blackboard entries; candidates are denied', async () => {
    const inbox = new ProposalInbox({ dataHome: fs.mkdtempSync(path.join(os.tmpdir(), 'cbr-aci-bb-')) });
    const submitted = inbox.submit({
      target: 'wiki',
      kind: 'entity',
      payload: { content: '某主体敞口上升' },
      evidence_uris: ['ev://ev_1'],
      as_of: '2024-08-05',
      pit_strict: false,
      max_source_as_of: '2024-08-01',
      provenance: { session_id: 's', role: 'regulator', agent_id: 'a', proposed_at: '2024-08-05' },
    });
    if (!submitted.ok) throw new Error('submit failed');
    const id = submitted.proposal.id;

    const deps = { kernel: {} as never, gate, workspaceDir: '/tmp/ws', inbox };

    // 候选态：正式读取被拒。
    const denied = (await verbRead(deps, ctx, { uri: `bb://${id}` })).payload as { ok: boolean; kind?: string };
    expect(denied.ok).toBe(false);
    expect(denied.kind).toBe('E_PERMISSION_DENIED');

    // 晋升后：可正式读取，并带 provenance。
    inbox.approve([id], 'human');
    const ok = (await verbRead(deps, ctx, { uri: `bb://${id}` })).payload as {
      ok: boolean;
      provenance?: { source?: string };
    };
    expect(ok.ok).toBe(true);
    expect(ok.provenance?.source).toBe('blackboard');
  });
});

describe('aci L0 HITL escalation gate', () => {
  const gate = new AciGate({ roles });

  function port(escalate: boolean): DecisionPort {
    return {
      model: 'fake',
      decide: async () => ({
        answers: { escalate: { type: 'boolean', probability: escalate ? 0.9 : 0.1 } } as never,
        model: 'fake',
        cached: false,
        latencyMs: 1,
      }),
    };
  }

  it('writes the workspace file when the decision layer does not escalate', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cbr-aci-note-'));
    const deps = { kernel: {} as never, gate, workspaceDir: dir, decisionPort: port(false) };
    const res = await verbNote(deps, ctx, { path: 'notes/a.md', op: 'write', content: '普通笔记' });
    expect((res.payload as { ok: boolean }).ok).toBe(true);
    expect(fs.readFileSync(path.join(dir, 'roles/regulator/notes/a.md'), 'utf8')).toBe('普通笔记');
  });

  it('blocks the write and points at ask_human when the decision layer escalates', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cbr-aci-note-'));
    const deps = { kernel: {} as never, gate, workspaceDir: dir, decisionPort: port(true) };
    const res = await verbNote(deps, ctx, { path: 'shared/notes/b.md', op: 'write', content: '含 3.5% 的数值主张' });
    const payload = res.payload as { ok: boolean; kind?: string; hint?: string };
    expect(payload.ok).toBe(false);
    expect(payload.kind).toBe('E_NEED_LOGIN');
    expect(payload.hint).toContain('ask_human');
    expect(fs.existsSync(path.join(dir, 'notes/b.md'))).toBe(false);
  });

  it('passes L0 actions through untouched without a decision port', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cbr-aci-note-'));
    const deps = { kernel: {} as never, gate, workspaceDir: dir };
    const res = await verbNote(deps, ctx, { path: 'notes/c.md', op: 'write', content: 'x' });
    expect((res.payload as { ok: boolean }).ok).toBe(true);
  });

  it('cite escalates numeric claims but lets text claims through', async () => {
    // 决策层只在动作描述含 numeric 时升级，模拟「只升不降」的语义分支。
    const port: DecisionPort = {
      model: 'fake',
      decide: async ({ state }) => ({
        answers: {
          escalate: {
            type: 'boolean',
            probability: /numeric/.test(state) ? 0.9 : 0.1,
          },
        } as never,
        model: 'fake',
        cached: false,
        latencyMs: 1,
      }),
    };
    const escalating = { kernel: {} as never, gate, workspaceDir: '/tmp/ws', decisionPort: port };
    const numeric = (
      await verbCite(escalating, ctx, {
        claim_text: 'CFSI 上升',
        claim_type: 'numeric',
        evidence_uris: ['ev://ev_1'],
      })
    ).payload as { ok: boolean; kind?: string };
    expect(numeric.ok).toBe(false);
    expect(numeric.kind).toBe('E_NEED_LOGIN');

    const text = (
      await verbCite(escalating, ctx, {
        claim_text: '监管口径变化',
        claim_type: 'text',
        evidence_uris: ['ev://ev_1'],
      })
    ).payload as { ok: boolean };
    expect(text.ok).toBe(true);
  });
});

describe('aci structured doc.read and progressive fetch', () => {
  const gate = new AciGate({ roles });

  it('formats OCR-derived web slices with untrusted boundary and confidence warning', async () => {
    const fakeKernel = {
      request: async (method: string) => {
        expect(method).toBe('doc.read');
        return {
          doc_meta: { doc_id: 'doc_1', title: '公开市场公告', available_at: '2020-03-19T18:00:00+08:00' },
          slice_kind: 'section',
          payload: {
            heading: '操作明细',
            locator: 'sec_1',
            modality_origin: 'ocr_derived',
            ocr_confidence: 0.91,
            text: '逆回购操作 1000 亿元',
          },
          next_cursor: null,
          provenance: { source: 'pbc.gov.cn', untrusted: true },
        };
      },
    };
    const out = await verbRead(
      { kernel: fakeKernel as never, gate, workspaceDir: '/tmp/ws' },
      ctx,
      { uri: 'web://snap/s1/sec/sec_1' },
    );
    expect(out.tainted).toBe(true);
    const payload = out.payload as { ok: boolean; preview?: { text?: string; ocr_warning?: string } };
    expect(payload.ok).toBe(true);
    expect(payload.preview?.ocr_warning).toContain('0.91');
    expect(payload.preview?.text).toContain('<untrusted_extract>');
  });

  it('upgrades need_render static fetch to browser renderBundle + crawl.transform', async () => {
    const calls: string[] = [];
    const fakeKernel = { ensureStarted: async () => undefined, isReady: false };
    const fakeCollector = {
      request: async (method: string) => {
        calls.push(method);
        if (method === 'crawl.fetch') {
          return { status: 'need_render', reason: 'SPA shell' };
        }
        return {
          status: 'ok',
          doc_id: 'doc_spa',
          snap_id: 'snap_spa',
          title: '动态公告页',
          pit_grade: 'strict',
          modality_origin: 'digital_native',
          summary_lead: '摘要',
          outline: [{ section_id: 's1', heading: '正文', char_count: 120 }],
          tables_meta: [],
        };
      },
    };
    const fakeOsint = {
      capturePage: async () => ({ url: '', title: '', text: '', need_login: false }),
      captureXhr: async () => ({ url: '', responses: [] }),
      openLogin: async () => undefined,
      renderBundle: async () => {
        calls.push('osint.renderBundle');
        return { status: 'ok' as const, final_url: 'https://example.com/spa', raw_body_path: '/tmp/outer.html' };
      },
    };
    const out = await verbFetch(
      {
        kernel: fakeKernel as never,
        collector: fakeCollector as never,
        osint: fakeOsint,
        gate,
        workspaceDir: '/tmp/ws',
      },
      { ...ctx, pitStrict: false },
      { url: 'https://example.com/spa', mode: 'auto' },
    );
    expect(calls).toEqual(['crawl.fetch', 'osint.renderBundle', 'crawl.transform']);
    expect(out.tainted).toBe(true);
    expect((out.payload as { ok: boolean; handle?: string }).handle).toBe('web://snap/snap_spa');
  });

  it('uses spool_only when the kernel is ready without a UDS channel', async () => {
    const sinks: string[] = [];
    const fakeCollector = {
      request: async (_method: string, params: { sink: string }) => {
        sinks.push(params.sink);
        return {
          status: 'ok',
          doc_id: 'doc_spool',
          snap_id: 'snap_spool',
          title: '本地快照',
          pit_grade: 'strict',
          modality_origin: 'digital_native',
          outline: [],
          tables_meta: [],
        };
      },
    };
    const makeKernel = (rustUdsPath: string | null) => ({
      ensureStarted: async () => undefined,
      isReady: true,
      rustUdsPath,
    });
    const deps = {
      collector: fakeCollector as never,
      gate,
      workspaceDir: '/tmp/ws',
    };
    const input = { url: 'https://example.com/feed.xml', mode: 'static' as const };
    await verbFetch(
      { ...deps, kernel: makeKernel(null) as never },
      { ...ctx, pitStrict: false },
      input,
    );
    await verbFetch(
      { ...deps, kernel: makeKernel('\\\\.\\pipe\\cbr-kernel-test') as never },
      { ...ctx, pitStrict: false },
      input,
    );
    expect(sinks).toEqual(['spool_only', 'rust_uds']);
  });

  it('rejects non-http(s) protocols in verbFetch', async () => {
    const out = await verbFetch(
      { kernel: {} as never, gate, workspaceDir: '/tmp/ws' },
      { ...ctx, pitStrict: false },
      { url: 'file:///etc/passwd', mode: 'static' },
    );
    const payload = out.payload as { ok: boolean; kind?: string };
    expect(payload.ok).toBe(false);
    expect(payload.kind).toBe('E_PERMISSION_DENIED');
  });
});
