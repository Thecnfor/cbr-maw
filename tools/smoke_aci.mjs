import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * ACI 无头冒烟（`pnpm smoke:aci`）。
 *
 * 覆盖：
 * 1. 7 个常驻动词的注册与信封形状；
 * 2. `tool_search` 能检索到 9 个领域工具；
 * 3. PIT 门卫在 pit_strict 下拒绝未来资源；
 * 4. 污点传播把非白名单外发升级为人工确认；
 * 5. 信封超限时落盘为 ws:// 句柄。
 *
 * 不依赖真实网关与 DuckDB：用 fake kernel 驱动确定性部分，保证 CI 可重复。
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const failures = [];
function check(name, cond, detail = '') {
  if (cond) console.log(`PASS  ${name}`);
  else {
    console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
    failures.push(name);
  }
}

async function main() {
  const core = await import(pathToFileURL(path.join(ROOT, 'packages/core/dist/index.js')).href);

  // 1) 8 个常驻动词 + tool_search
  const verbs = core.CORE_VERBS;
  check('core verbs are exactly 8', verbs.length === 8, verbs.join(','));
  for (const v of ['find', 'read', 'fetch', 'note', 'cite', 'propose', 'ask_human', 'investigate']) {
    check(`verb ${v} registered`, verbs.includes(v));
  }
  check('no generic compute verb', !verbs.includes('compute'));

  // 2) tool_search 命中 9 个领域工具
  check('domain tool count is 9', core.DOMAIN_TOOL_NAMES.length === 9);
  check('tool_search finds risk_measure', core.searchDomainTools('risk_measure', 3)[0] === 'risk_measure');
  check('tool_search finds by description', core.searchDomainTools('VaR', 3).includes('risk_measure'));

  // 3) 门卫：PIT 与权限
  const roles = {
    regulator: {
      display_name: '监管',
      tool_permissions: ['risk_measure'],
      info_permissions: ['market.cn_equity'],
      horizon_days: 20,
      thresholds: {},
      decision_loss_weights: {},
    },
  };
  const gate = new core.AciGate({ roles, fetchAllowlist: ['trusted.example.com'] });
  const ctx = {
    sessionId: 's_smoke',
    roleId: 'regulator',
    asOf: '2020-03-20',
    pitStrict: true,
    tainted: false,
    workspaceDir: path.join(ROOT, '.local-workspace/smoke-ws'),
  };
  check('gate allows permitted tool', gate.canInvokeTool(ctx, 'risk_measure') === null);
  check('gate denies other tool', gate.canInvokeTool(ctx, 'capital_flow')?.kind === 'E_PERMISSION_DENIED');
  check('pit allows past source', gate.checkPit(ctx, '2020-01-01') === null);
  check('pit rejects future source', gate.checkPit(ctx, '2024-01-01')?.kind === 'E_PIT_VIOLATION');

  // 4) 污点传播
  check(
    'tainted egress to non-allowlist needs human',
    typeof gate.requiresHumanForEgress({ ...ctx, tainted: true }, { url: 'https://evil.com/x' }) === 'string',
  );
  check(
    'tainted egress to allowlist is fine',
    gate.requiresHumanForEgress({ ...ctx, tainted: true }, { url: 'https://trusted.example.com/x' }) === null,
  );

  // 5) 信封超限落盘
  const ws = path.join(ROOT, '.local-workspace/smoke-ws');
  fs.mkdirSync(ws, { recursive: true });
  const store = core.createArtifactStore(ws);
  const big = 'x'.repeat(20_000);
  const env = core.fitEnvelope(
    { handle: 'ev://1', summary: 'big', asOf: '2020-03-20', provenance: { source: 'smoke' } },
    store,
    big,
  );
  check('oversized envelope spills to ws handle', env.handle.startsWith('ws://artifacts/'));
  check(
    'spilled artifact is readable',
    (store.read(env.handle.replace('ws://', '')) ?? '').length === big.length,
  );

  // 6) 统一召回归一化（fake kernel）
  const fakeKernel = {
    request: async (method) => {
      if (method === 'memory.search') {
        return {
          hits: [
            { id: 'm1', text: 'x', available_at: '2019-01-01' },
            { id: 'm2', text: 'y', available_at: '2024-01-01' },
          ],
        };
      }
      if (method === 'kb.search') return { hits: [] };
      if (method === 'series.suggest') return { suggestions: [] };
      throw new Error(`unexpected ${method}`);
    },
  };
  const hits = await core.recall(
    { kernel: fakeKernel },
    {
      query: 'x',
      scope: 'session',
      as_of: '2020-03-20',
      pit_strict: true,
      sources: ['memory', 'kb', 'series'],
      mode: 'hybrid',
      limit: 10,
    },
  );
  check('recall drops future memory', hits.length === 1 && hits[0].uri === 'mem://m1');

  console.log(`\n汇总：${failures.length === 0 ? '全部通过' : `${failures.length} 项失败`}`);
  if (failures.length > 0) process.exit(1);
}

await main();
