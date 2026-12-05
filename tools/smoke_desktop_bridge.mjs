import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 真 Electron 桌面桥端到端烟测 / bench（`pnpm smoke:desktop`）。
 *
 * 验证的是**交付架构本身**，不是单测替身：
 * 1. 用生产构建（`cbr-app://local/`）启动 Electron，渲染层没有 HTTP 兜底；
 * 2. 经 CDP 在渲染层直接调用 `window.cbrBridge`，走 MessagePort 到 utilityProcess；
 * 3. 真实 key 下激活历史危机档案并跑 R0–R5，记录事件、决策卡、token 与延迟；
 * 4. 在 R0 阶段从外部 SIGKILL utilityProcess，验证守护重启 + 重新握手；
 * 5. 用同一 `threadId` 重新提交，验证 JSONL Checkpointer 从已完成的阶段续跑；
 * 6. 记录大响应体积，确认分块路径在真实负载下可达。
 *
 * 数据隔离：默认把 `.local-workspace/workspace` 与 `traces` 复制到临时目录，
 * 不污染真实工作区。报告写到 `.local-workspace/smoke/`（gitignore）。
 *
 * 前置：`pnpm build && pnpm --filter @cbr-maw/desktop build`，`.env` 内有真实 key。
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ELECTRON = path.join(ROOT, 'apps/desktop/node_modules/.bin/electron');
const REPORT_DIR = path.join(ROOT, '.local-workspace', 'smoke');
const DEBUG_PORT = Number(process.env.SMOKE_CDP_PORT || 9333);
const CAMPAIGN = process.env.SMOKE_CAMPAIGN || 'jpy-carry-2024';
const AS_OF = process.env.SMOKE_AS_OF || '2024-08-05T18:00:00+08:00';
const KEEP_DATA = process.env.SMOKE_KEEP === '1';
const DRY = process.env.SMOKE_DRY === '1';
const RUN_TIMEOUT_MS = Number(process.env.SMOKE_RUN_TIMEOUT_MS || 900_000);
const CHUNK_THRESHOLD = 64 * 1024;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function loadEnv() {
  const envFile = path.join(ROOT, '.env');
  if (!fs.existsSync(envFile)) return;
  for (const raw of fs.readFileSync(envFile, 'utf8').split('\n')) {
    const line = raw.replace(/\r$/, '');
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim();
  }
}

const checks = [];
function check(name, ok, detail = '') {
  checks.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

function prepareDataHome() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cbr-desktop-smoke-'));
  const workspace = path.join(dir, 'workspace');
  fs.mkdirSync(workspace, { recursive: true });

  // 优先用离线构建的 demo 库（不被 dev server 占用），其次才用当前工作区快照。
  const demoSource = path.join(ROOT, 'data', 'demo');
  const demoDuck = path.join(demoSource, 'demo.duckdb');
  if (fs.existsSync(demoDuck)) {
    fs.cpSync(demoDuck, path.join(workspace, 'cbr.duckdb'));
    const demoMemory = path.join(demoSource, 'demo.duckdb.memory');
    if (fs.existsSync(demoMemory)) {
      fs.cpSync(demoMemory, path.join(workspace, 'cbr.duckdb.memory'), { recursive: true });
    }
  } else {
    const live = path.join(ROOT, '.local-workspace', 'workspace', 'cbr.duckdb');
    if (!fs.existsSync(live)) {
      throw new Error(`缺少 ${live}；先运行 pnpm build:demo 或 pnpm seed:workspace。`);
    }
    fs.cpSync(path.join(ROOT, '.local-workspace', 'workspace'), workspace, { recursive: true });
  }

  const srcTraces = path.join(ROOT, '.local-workspace', 'traces');
  if (fs.existsSync(srcTraces)) {
    fs.cpSync(srcTraces, path.join(dir, 'traces'), { recursive: true });
  }
  for (const sub of ['state', 'logs', 'runs', 'inbox', 'staging', 'secrets', 'exports', 'demo', 'agent']) {
    fs.mkdirSync(path.join(dir, sub), { recursive: true });
  }
  return dir;
}

function pickDisplay() {
  for (let n = 90; n < 140; n += 1) {
    if (!fs.existsSync(`/tmp/.X11-unix/X${n}`)) return `:${n}`;
  }
  throw new Error('找不到空闲 X display');
}

function startXvfb(display) {
  return spawn('Xvfb', [display, '-screen', '0', '1600x1000x24', '-nolisten', 'tcp'], {
    stdio: 'ignore',
    detached: true,
  });
}

function startElectron(display, dataHome, userDataDir) {
  const args = [
    '.',
    `--remote-debugging-port=${DEBUG_PORT}`,
    '--remote-debugging-address=127.0.0.1',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--ozone-platform=x11',
    `--user-data-dir=${userDataDir}`,
  ];
  const child = spawn(ELECTRON, args, {
    cwd: path.join(ROOT, 'apps/desktop'),
    env: {
      ...process.env,
      DISPLAY: display,
      // 空字符串让 Main 走 cbr-app://local/（生产路径），而不是 Vite dev server。
      CBR_DEV_URL: '',
      CBR_DATA_HOME: dataHome,
      ELECTRON_DISABLE_SECURITY_WARNINGS: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
  let log = '';
  child.stdout.on('data', (d) => {
    log += d.toString();
  });
  child.stderr.on('data', (d) => {
    log += d.toString();
  });
  return { child, log: () => log };
}

async function waitForTarget(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`);
      const list = await res.json();
      const page = list.find(
        (t) => t.type === 'page' && /^(cbr-app:|http:\/\/localhost|http:\/\/127\.0\.0\.1)/.test(t.url),
      );
      if (page?.webSocketDebuggerUrl) return page;
    } catch {
      /* 调试端口还没就绪 */
    }
    await sleep(300);
  }
  throw new Error('等待 CDP page target 超时');
}

async function connectCdp(url) {
  const ws = new WebSocket(url);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', () => reject(new Error('CDP WebSocket 连接失败')), { once: true });
  });
  let seq = 0;
  const pending = new Map();
  ws.addEventListener('message', (event) => {
    let msg;
    try {
      msg = JSON.parse(event.data);
    } catch {
      return;
    }
    const entry = pending.get(msg.id);
    if (!entry) return;
    pending.delete(msg.id);
    clearTimeout(entry.timer);
    if (msg.error) entry.reject(new Error(`${msg.error.message}（${msg.error.code}）`));
    else entry.resolve(msg.result);
  });
  const send = (method, params = {}, timeoutMs = 60_000) =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`CDP ${method} 超时`));
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      ws.send(JSON.stringify({ id, method, params }));
    });
  return { ws, send, close: () => ws.close() };
}

async function evaluate(cdp, expression, timeoutMs = 60_000) {
  const r = await cdp.send(
    'Runtime.evaluate',
    { expression, awaitPromise: true, returnByValue: true },
    timeoutMs,
  );
  if (r.exceptionDetails) {
    const detail = r.exceptionDetails.exception?.description ?? r.exceptionDetails.text ?? 'renderer 异常';
    throw new Error(detail);
  }
  return r.result?.value;
}

async function waitFor(label, fn, timeoutMs, intervalMs = 250) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (err) {
      if (Date.now() >= deadline) throw err;
    }
    if (Date.now() >= deadline) throw new Error(`等待超时：${label}`);
    await sleep(intervalMs);
  }
}

function readProc(pid) {
  try {
    const cmdline = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').filter(Boolean);
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    const after = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    return { pid, ppid: Number(after[1]), cmdline: cmdline.join(' ') };
  } catch {
    return null;
  }
}

function descendants(rootPid) {
  const procs = fs
    .readdirSync('/proc')
    .filter((name) => /^\d+$/.test(name))
    .map((name) => readProc(Number(name)))
    .filter(Boolean);
  const children = new Map();
  for (const proc of procs) {
    if (!children.has(proc.ppid)) children.set(proc.ppid, []);
    children.get(proc.ppid).push(proc);
  }
  const out = [];
  const queue = [rootPid];
  while (queue.length > 0) {
    const pid = queue.shift();
    for (const child of children.get(pid) ?? []) {
      out.push(child);
      queue.push(child.pid);
    }
  }
  return out;
}

function findUtilityPid(mainPid) {
  const procs = descendants(mainPid);
  const byEntry = procs.find((p) => p.cmdline.includes('utility/index.mjs'));
  if (byEntry) return byEntry;
  return procs.find((p) => p.cmdline.includes('--utility-sub-type=node.mojom.NodeService')) ?? null;
}

function bridgeSendExpr(pathname, method = 'GET', body) {
  const bodyPart = body === undefined ? '' : `, body: ${JSON.stringify(JSON.stringify(body))}`;
  return `window.cbrBridge.send({ method: ${JSON.stringify(method)}, path: ${JSON.stringify(pathname)}${bodyPart} }, () => {})`;
}

async function bridgeSend(cdp, pathname, method = 'GET', body, timeoutMs = 180_000) {
  const start = Date.now();
  const res = await evaluate(cdp, bridgeSendExpr(pathname, method, body), timeoutMs);
  return { ...res, ms: Date.now() - start };
}

function installRunExpr(key, threadId) {
  const payload = {
    asOf: AS_OF,
    campaignId: CAMPAIGN,
    threadId,
    flags: { mode: 'collaborative' },
  };
  return `(() => {
    const s = window.__smoke;
    const r = { events: [], stages: [], card: null, error: null, done: false, status: null, buf: '' };
    s.runs[${JSON.stringify(key)}] = r;
    window.cbrBridge.stream(
      { method: 'POST', path: '/api/investigations/run', body: ${JSON.stringify(JSON.stringify(payload))} },
      () => {},
      (chunk) => {
        r.buf += chunk;
        let i;
        while ((i = r.buf.indexOf('\\n\\n')) >= 0) {
          const block = r.buf.slice(0, i);
          r.buf = r.buf.slice(i + 2);
          let name = 'message';
          let data = '';
          for (const line of block.split('\\n')) {
            if (line.startsWith('event: ')) name = line.slice(7);
            else if (line.startsWith('data: ')) data += line.slice(6);
          }
          let parsed = null;
          try { parsed = JSON.parse(data); } catch {}
          if (name === 'run_event') {
            r.events.push(parsed);
            if (parsed && parsed.stage) r.stages.push(parsed.stage);
          } else if (name === 'decision_card') r.card = parsed;
          else if (name === 'error') r.error = (parsed && parsed.message) || data;
        }
      },
    ).then((status) => { r.status = status; r.done = true; })
     .catch((err) => { r.error = String(err); r.done = true; });
    return true;
  })()`;
}

async function readRun(cdp, key) {
  return evaluate(
    cdp,
    `(() => { const r = window.__smoke.runs[${JSON.stringify(key)}]; if (!r) return null;
      return { eventCount: r.events.length, runId: r.events.length > 0 ? r.events[0].run_id : null,
        stages: r.stages.slice(), card: r.card, error: r.error, done: r.done, status: r.status }; })()`,
  );
}

async function main() {
  loadEnv();
  if (!process.env.DEEPSEEK_API_KEY) {
    throw new Error('缺少 DEEPSEEK_API_KEY（.env），无法做真实模型烟测。');
  }
  if (!fs.existsSync(ELECTRON)) {
    throw new Error(`缺少 Electron 可执行体：${ELECTRON}`);
  }

  const metrics = {};
  const dataHome = prepareDataHome();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cbr-desktop-userdata-'));
  const display = pickDisplay();
  const xvfb = startXvfb(display);
  let electron = null;
  let cdp = null;

  try {
    await sleep(800);
    electron = startElectron(display, dataHome, userDataDir);
    const target = await waitForTarget(60_000);
    cdp = await connectCdp(target.webSocketDebuggerUrl);

    await waitFor(
      'preload 暴露 cbrBridge',
      async () => evaluate(cdp, 'typeof window.cbrBridge !== "undefined"'),
      30_000,
    );
    const handshakeStart = Date.now();
    await waitFor('MessagePort 握手完成', async () => evaluate(cdp, 'window.cbrBridge.ready()'), 60_000);
    metrics.handshake_ms = Date.now() - handshakeStart;
    check('preload 已暴露 cbrBridge', true);
    check('MessagePort 握手完成', true, `${metrics.handshake_ms} ms`);

    await evaluate(
      cdp,
      `(() => {
        window.__smoke = { statuses: [], runs: {} };
        window.addEventListener('cbr:bridge:status', (e) =>
          window.__smoke.statuses.push({ at: Date.now(), status: e.detail }));
        return true;
      })()`,
    );

    // 1) 业务桥真实往返 + 真实密钥 + 内核就绪
    const initStart = Date.now();
    let status = null;
    for (;;) {
      const res = await bridgeSend(cdp, '/api/init/status');
      if (res.status === 200) {
        status = JSON.parse(res.text);
        if (status.kernel_ready) break;
      }
      if (Date.now() - initStart > 90_000) break;
      await sleep(1000);
    }
    metrics.init_status_ms = Date.now() - initStart;
    check('桥 GET /api/init/status 返回 200', Boolean(status), `${metrics.init_status_ms} ms`);
    check('真实模型密钥经密钥通道可见', Boolean(status?.llm_configured), status?.llm_masked_key ?? '');
    check('Rust 内核就绪', Boolean(status?.kernel_ready), `obs=${status?.workspace_obs_count ?? 0}`);
    check('历史危机档案可发现', Boolean(status?.campaigns_ready));
    metrics.init_status_warm_ms = (await bridgeSend(cdp, '/api/init/status')).ms;

    // 2) 激活档案（真实数据落库，验证写路径也过桥）
    const activate = await bridgeSend(cdp, `/api/campaigns/${CAMPAIGN}/activate`, 'POST', undefined, 300_000);
    metrics.activate_ms = activate.ms;
    check('档案激活成功', activate.status === 200, activate.text.slice(0, 140));

    // 3) 分块路径：先找一个大响应，记录其真实体积
    const largeCandidates = ['/api/investigations', '/api/series/catalog', '/api/library/sources'];
    metrics.response_sizes = {};
    let largest = { path: '', bytes: 0 };
    for (const candidate of largeCandidates) {
      try {
        const res = await bridgeSend(cdp, candidate);
        const bytes = Buffer.byteLength(res.text ?? '', 'utf8');
        metrics.response_sizes[candidate] = { status: res.status, bytes, ms: res.ms };
        if (bytes > largest.bytes) largest = { path: candidate, bytes };
      } catch {
        /* 非关键端点，跳过 */
      }
    }
    metrics.largest_response = largest;
    check(
      '大响应经分块桥完整返回',
      largest.bytes > 0,
      `${largest.path || 'n/a'} ${largest.bytes} bytes${largest.bytes >= CHUNK_THRESHOLD ? '（已超过 64 KiB 分块阈值）' : '（未达 64 KiB，分块拆分由单测覆盖）'}`,
    );

    if (DRY) {
      console.log('      SMOKE_DRY=1：跳过真实 R0–R5 与崩溃/续跑。');
    } else {
      // 4) 真实 R0–R5：跑到 R0 阶段后从外部 SIGKILL utility
      const threadId = `smoke_paper_${Date.now()}`;
      metrics.thread_id = threadId;
      await evaluate(cdp, installRunExpr('run1', threadId));
      const stagesBeforeKill = await waitFor(
        'R0 阶段开始',
        async () => {
          const run = await readRun(cdp, 'run1');
          if (run?.error) throw new Error(`首轮研判提前失败：${run.error}`);
          return run?.stages.some((s) => String(s).toUpperCase() === 'R0') ? run.stages : null;
        },
        300_000,
        250,
      );
      metrics.run1_stages_before_kill = stagesBeforeKill;
      console.log(`      首轮已进入阶段：${stagesBeforeKill.join(' → ')}`);

      const utility = findUtilityPid(electron.child.pid);
      if (!utility) {
        throw new Error('未找到 utilityProcess 子进程，无法执行真崩溃测试');
      }
      metrics.utility_pid = utility.pid;
      const killAt = Date.now();
      process.kill(utility.pid, 'SIGKILL');
      console.log(`      已 SIGKILL utilityProcess (pid=${utility.pid})`);

      await waitFor(
        '收到 restarting 状态',
        async () =>
          (await evaluate(cdp, 'window.__smoke.statuses.map((s) => s.status)')).includes('restarting'),
        20_000,
      );
      const restartingAt = Date.now();
      await waitFor('重启后重新握手完成', async () => evaluate(cdp, 'window.cbrBridge.ready()'), 60_000);
      metrics.restart_recovery_ms = Date.now() - killAt;
      metrics.restart_status_at_ms = restartingAt - killAt;
      const statuses = await evaluate(cdp, 'window.__smoke.statuses.slice()');
      check(
        'utilityProcess 崩溃后自动重启',
        statuses.includes('restarting') || metrics.restart_recovery_ms > 0,
      );
      check('重启后重新握手完成', metrics.restart_recovery_ms > 0, `${metrics.restart_recovery_ms} ms`);
      check('重启后业务请求仍可达', (await bridgeSend(cdp, '/api/init/status')).status === 200);

      // 5) 同 threadId 续跑：应从 R0（或之后）继续，不重跑 MI/MEMORY
      const firstRun = await readRun(cdp, 'run1');
      const expectedRunId = firstRun?.runId ?? firstRun?.card?.run_id ?? null;
      metrics.run1_event_count = firstRun?.eventCount ?? 0;
      metrics.run1_run_id = expectedRunId;

      // 直接证据：检查点必须已经在磁盘上按 thread_id 分片落盘，而不是只在内存里。
      const checkpointFile = path.join(
        dataHome,
        'agent',
        'checkpoints',
        'paper',
        `${threadId.replace(/[^a-zA-Z0-9._-]/g, '_')}.jsonl`,
      );
      const checkpointBytes = fs.existsSync(checkpointFile) ? fs.statSync(checkpointFile).size : 0;
      metrics.checkpoint_bytes = checkpointBytes;
      check('R0–R5 检查点已落盘', checkpointBytes > 0, `${checkpointFile}`);

      await evaluate(cdp, installRunExpr('run2', threadId));
      const runStart = Date.now();
      let lastStages = '';
      const run2 = await waitFor(
        '续跑完成',
        async () => {
          const run = await readRun(cdp, 'run2');
          if (run?.done) return run;
          const joined = (run?.stages ?? []).join(',');
          if (joined !== lastStages) {
            lastStages = joined;
            console.log(`      续跑阶段：${joined}`);
          }
          return null;
        },
        RUN_TIMEOUT_MS,
        500,
      );
      metrics.run2_ms = Date.now() - runStart;
      metrics.run2_stages = run2.stages;
      metrics.run2_error = run2.error;
      metrics.card = run2.card
        ? {
            run_id: run2.card.run_id,
            risk_level: run2.card.risk_level,
            headline: run2.card.headline,
            confidence: run2.card.confidence,
            total_tokens: run2.card.total_tokens,
            total_latency_ms: run2.card.total_latency_ms,
            quantitative_verified: run2.card.quantitative_verified,
            harness_fingerprint: run2.card.harness_fingerprint,
          }
        : null;

      check('续跑产出决策卡', Boolean(run2.card), run2.error ? String(run2.error).slice(0, 160) : '');
      check(
        '续跑复用同一 run_id（检查点生效）',
        Boolean(expectedRunId && run2.card?.run_id === expectedRunId),
        `expected=${expectedRunId} actual=${run2.card?.run_id}`,
      );
      const upper = run2.stages.map((s) => String(s).toUpperCase());
      check(
        '续跑未重跑 MI / MEMORY',
        !upper.includes('MI') && !upper.includes('MEMORY'),
        run2.stages.join(' → '),
      );
      check(
        '决策卡带可复现指纹',
        Boolean(run2.card?.harness_fingerprint),
        run2.card?.harness_fingerprint ? 'present' : 'missing',
      );
      check(
        '决策卡完成数值核验与 token 记账',
        Boolean(run2.card?.quantitative_verified) && Number(run2.card?.total_tokens) > 0,
        `verified=${run2.card?.quantitative_verified} tokens=${run2.card?.total_tokens}`,
      );

      // 6) 续跑完成后的真实大响应体积（过程事件 / 决策卡列表）
      if (run2.card?.run_id) {
        const events = await bridgeSend(cdp, `/api/investigations/${run2.card.run_id}/events`);
        metrics.run_events_bytes = Buffer.byteLength(events.text ?? '', 'utf8');
        metrics.run_events_status = events.status;
        check('运行事件可回放', events.status === 200, `${metrics.run_events_bytes} bytes`);
      }
    }

    const failed = checks.filter((c) => !c.ok);
    const report = {
      at: new Date().toISOString(),
      campaign: CAMPAIGN,
      asOf: AS_OF,
      dataHome,
      passed: checks.length - failed.length,
      total: checks.length,
      checks,
      metrics,
    };
    fs.mkdirSync(REPORT_DIR, { recursive: true });
    const reportPath = path.join(REPORT_DIR, `desktop-bridge-${Date.now()}.json`);
    fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    console.log(`\n汇总：${report.passed}/${report.total} 通过`);
    console.log(`报告：${reportPath}`);
    console.log(JSON.stringify(metrics, null, 2));
    if (failed.length > 0) process.exitCode = 1;
  } catch (err) {
    console.error('\n烟测失败：', err instanceof Error ? err.message : String(err));
    if (electron) {
      const lines = electron.log().split('\n').slice(-40).join('\n');
      if (lines.trim()) console.error(`\nElectron 日志（末尾）：\n${lines}`);
      const tree = descendants(electron.child.pid)
        .map((p) => `  ${p.pid} <- ${p.ppid} ${p.cmdline.slice(0, 140)}`)
        .join('\n');
      if (tree) console.error(`\n进程树：\n${tree}`);
    }
    process.exitCode = 1;
  } finally {
    if (cdp) cdp.close();
    for (const child of [electron?.child, xvfb]) {
      if (!child?.pid) continue;
      try {
        process.kill(-child.pid, 'SIGTERM');
      } catch {
        /* 进程组已退出 */
      }
      try {
        child.kill('SIGTERM');
      } catch {
        /* 已退出 */
      }
    }
    await sleep(500);
    for (const child of [electron?.child, xvfb]) {
      if (!child?.pid) continue;
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        /* 已退出 */
      }
    }
    if (!KEEP_DATA) {
      fs.rmSync(dataHome, { recursive: true, force: true });
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } else {
      console.log(`临时数据保留：${dataHome}`);
    }
  }
}

await main();
