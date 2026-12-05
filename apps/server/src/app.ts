import fs from 'node:fs';
import path from 'node:path';
import {
  AblationFlagsSchema,
  type AgentCitation,
  type AgentMessage,
  type AgentToolTrace,
  type CampaignMeta,
  CONTRACT_VERSION,
  type DecisionCard,
  type InitStatus,
} from '@cbr-maw/contracts';
import {
  AciGate,
  AnnotationStore,
  assessCoverage,
  BrainstormSandbox,
  buildCaseFile,
  computeHarnessFingerprint,
  computeHlrWeightUpdate,
  computeLedgerStats,
  computeMediaToneSeries,
  consolidate,
  createDecisionPort,
  createGatewayModel,
  DataPipeline,
  DEFAULT_NOTIFY_CONFIG,
  dispatchAlert,
  type ExperimentReport,
  ensureDataLayout,
  evaluateCards,
  evaluateMoeExperts,
  exportDecisionBriefMarkdown,
  exportExperimentReport,
  FileSecretStore,
  handleDroppedFile,
  InvestigationOrchestrator,
  JevJudgeClient,
  loadRegistry,
  MonitorService,
  maskSecret,
  type NotifyConfig,
  ProposalInbox,
  parseOfflineFeaturePack,
  readJsonState,
  recall,
  resolveResearchUnit,
  runAblationExperiment,
  runExploreTurn,
  type SecretStore,
  SidecarSupervisor,
  SlotRouter,
  semanticize8Dimensions,
  ThreadStore,
  TrajectoryRecorder,
  writeJsonState,
} from '@cbr-maw/core';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { streamSSE } from 'hono/streaming';
import { AgentStore, newMessageId } from './agent/store.js';

/**
 * 允许访问本地 API 的来源：Electron 内置协议，或任意本机 dev 端口。
 * 远程网站（含 DNS 重绑定后的域名）仍然会被拒绝。
 */
function isAllowedOrigin(origin: string): boolean {
  if (origin === 'cbr-app://local') return true;
  try {
    const url = new URL(origin);
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      (url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]')
    );
  } catch {
    return false;
  }
}
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

/** 上传文件名只保留基名与安全字符，避免 `../` 把文件写到收件箱之外。 */
function safeUploadName(raw: string): string {
  const base = path
    .basename(raw)
    .replace(/[^\w.\-()\u4e00-\u9fa5 ]+/g, '_')
    .trim();
  return base.slice(0, 120) || 'upload';
}

export interface CreateCbrAppOptions {
  repoRoot: string;
  dataHome: string;
  secretStore?: SecretStore;
  /** 桌面端注入：把告警交给 Electron 系统通知；服务端模式不提供。 */
  desktopNotifier?: (msg: { title: string; body: string; level: string; runId: string }) => void;
}

function zipRows(columns: string[] = [], rows: unknown[][] = []): Array<Record<string, unknown>> {
  return rows.map((r) => {
    const obj: Record<string, unknown> = {};
    columns.forEach((col, i) => {
      obj[col] = r[i];
    });
    return obj;
  });
}

export function createCbrApp(opts: CreateCbrAppOptions) {
  const { repoRoot, dataHome } = opts;
  const desktopNotifier = opts.desktopNotifier;
  const workspaceDir = path.join(dataHome, 'workspace');
  fs.mkdirSync(workspaceDir, { recursive: true });
  const workspaceDb = path.join(workspaceDir, 'cbr.duckdb');

  const ext = process.platform === 'win32' ? '.exe' : '';
  const kernelBin = path.join(repoRoot, 'build/bin', `cbr-kernel${ext}`);
  const collectorBin = path.join(repoRoot, 'build/bin', `cbr-collector${ext}`);

  const kernel = new SidecarSupervisor({
    name: 'kernel',
    binaryPath: kernelBin,
    args: ['--workspace', workspaceDb, '--data-home', dataHome, '--resource-home', repoRoot],
    workspace: workspaceDb,
    dataHome,
    resourceHome: repoRoot,
  });

  const collector = new SidecarSupervisor({
    name: 'collector',
    binaryPath: collectorBin,
    args: [
      '--workspace',
      workspaceDir,
      '--data-home',
      dataHome,
      '--resource-home',
      repoRoot,
      '--repo-root',
      repoRoot,
    ],
    workspace: workspaceDir,
    dataHome,
    resourceHome: repoRoot,
  });

  const secrets = opts.secretStore ?? new FileSecretStore(dataHome);
  const router = new SlotRouter(secrets, {
    provider: 'deepseek',
    baseUrl: process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com/v1',
    model: process.env.DEEPSEEK_MODEL || 'deepseek-chat',
    lockModels: true,
  });
  const jev = new JevJudgeClient(secrets);

  const rolesConfig = JSON.parse(fs.readFileSync(path.join(repoRoot, 'configs/roles.json'), 'utf8'));
  const promptsDir = path.join(repoRoot, 'configs/prompts');
  const promptRegistry = loadRegistry(promptsDir);

  // JEV 统一决策层：把实验性 DecisionModel 隔离在 DecisionPort 内，业务层只依赖自有接口。
  const decisionPort = createDecisionPort({
    secrets,
    baseUrl: process.env.JEV_BASE_URL,
    model: process.env.JEV_MODEL,
    cacheDir: path.join(dataHome, 'state', 'jev'),
    tracePath: path.join(dataHome, 'traces', 'jev-decisions.jsonl'),
  });

  // 论文可复现指纹：提示词注册表 + 模型槽位 + JEV 版本 + 工具注册表版本。
  const routerCfg = router.getConfig();
  const harnessFingerprint = computeHarnessFingerprint({
    promptsDir,
    modelSlots: {
      long_context_causal: { provider: routerCfg.provider, model: routerCfg.model },
      strict_tool_call: { provider: routerCfg.provider, model: routerCfg.model },
      multimodal_fast: { provider: routerCfg.provider, model: routerCfg.model },
      reflection: { provider: routerCfg.provider, model: routerCfg.model },
    },
    jevVersion: decisionPort.model,
    toolRegistryVersion: 'tools-v1',
    pitStrict: true,
  });

  const orchestrator = new InvestigationOrchestrator({
    kernel,
    router,
    jev,
    rolesConfig,
    promptsDir,
    dataHome,
    decisionPort,
    fingerprint: harnessFingerprint,
    trajectory: new TrajectoryRecorder({
      filePath: path.join(dataHome, 'traces', 'r0-trajectory.jsonl'),
    }),
  });
  const agentStore = new AgentStore(dataHome);
  const threads = new ThreadStore(dataHome);
  const aciGate = new AciGate({ roles: rolesConfig.roles });
  const inbox = new ProposalInbox({ dataHome, port: decisionPort });
  const brainstorm = new BrainstormSandbox({ inbox });
  const pipeline = new DataPipeline({ kernel, collector, dataHome, repoRoot });
  ensureDataLayout(dataHome);

  const monitorEvents: Array<{ title: string; body: string; runId: string; level: string; ts: string }> = [];
  const suggestionCache = new Map<string, { at: number; questions: string[] }>();

  // 告警配置：独立于监控状态，便于单独备份/迁移。
  const notifyConfigFile = path.join(dataHome, 'state', 'notify.config.json');
  let notifyConfig: NotifyConfig = {
    ...DEFAULT_NOTIFY_CONFIG,
    ...readJsonState<Partial<NotifyConfig>>(notifyConfigFile, {}),
  };

  // 监控编排：早间巡检 + 盘中两级闸门 + 命中台账。
  // 这里注入 runInvestigation，避免 core 反向依赖本文件的 orchestrator。
  const annotations = new AnnotationStore(kernel);

  const monitor = new MonitorService({
    dataHome,
    kernel,
    runInvestigation: async (asOf) =>
      orchestrator.run({ asOf, flags: AblationFlagsSchema.parse({ mode: 'collaborative' }) }),
    resolveCard: (runId) => {
      const p = path.join(dataHome, 'traces', `${runId}.json`);
      if (!fs.existsSync(p)) return null;
      try {
        return JSON.parse(fs.readFileSync(p, 'utf8')) as DecisionCard;
      } catch {
        return null;
      }
    },
    fetchSignal: async (asOf) => {
      const res = await kernel.request<{
        level?: string;
        value?: number;
        horizons?: { '5'?: number | null; '10'?: number | null; '20'?: number | null };
      }>('signal.compute', { as_of: asOf });
      return {
        level: res?.level ?? 'medium',
        horizons: {
          h5: res?.horizons?.['5'] ?? null,
          h10: res?.horizons?.['10'] ?? null,
          h20: res?.horizons?.['20'] ?? null,
        },
      };
    },
    // 补跑时锚定"有数据的最近日期"，避免周末/停更时算出空结论。
    resolveDataAsOf: async () => {
      // 锚点必须是"CFSI 真正可计算的最近日期"。
      // 不能靠 coverage_end 推断：各序列停更时间不同，最大日期往往只剩 1~2 个维度。
      // 做法：列出候选日期（各序列 coverage_end 降序去重），逐个用内核试算，
      // 第一个成功的即为锚点。sweep 每日一次，最多 8 次试算（每次约 1 秒）可接受。
      const candidates: string[] = [];
      try {
        const res = await kernel.request<{ columns?: string[]; rows?: unknown[][] }>('db.query', {
          view: 'series_catalog',
          as_of: '9999-12-31',
          limit: 500,
        });
        const cols = res?.columns ?? [];
        const iEnd = cols.indexOf('coverage_end');
        if (iEnd >= 0) {
          const set = new Set<string>();
          for (const r of res?.rows ?? []) {
            const d = String(r[iEnd] ?? '').slice(0, 10);
            if (/^\d{4}-\d{2}-\d{2}$/.test(d)) set.add(d);
          }
          candidates.push(...[...set].sort().reverse());
        }
      } catch {
        // 忽略：下面还有基于当前时刻的兜底
      }

      // 与覆盖度门禁保持一致：只接受"至少 3 个维度可用"的日期。
      // cfsi.compute 本身只需 2 维即可返回，若照单全收会锚定到
      // 一个随后被门禁拒绝的日期，导致每次巡检都失败。
      for (const day of candidates.slice(0, 12)) {
        try {
          const res = await kernel.request<{ dims?: Record<string, unknown> }>(
            'cfsi.compute',
            { as_of: `${day}T18:00:00+08:00` },
            30000,
          );
          const dims = Object.keys(res?.dims ?? {}).length;
          if (dims >= 3) return day;
        } catch {
          // 该日维度不足，继续往前找
        }
      }
      return null;
    },
    notify: async (payload) => {
      // 统一出口：原生通知（桌面端由 Electron 接手）+ webhook（企微/飞书/钉钉/通用）。
      // 只发送"实质变化"——由 MonitorService 在调用前用 delta.material 判定。
      monitorEvents.push({ ...payload, ts: new Date().toISOString() });
      if (monitorEvents.length > 100) monitorEvents.shift();
      const result = await dispatchAlert({
        message: {
          title: payload.title,
          body: payload.body,
          runId: payload.runId,
          level: payload.level,
        },
        config: notifyConfig,
        nativeSender: (msg) => {
          desktopNotifier?.(msg);
        },
      });
      if (result.skippedReason)
        monitorEvents.push({
          title: '未发送通知',
          body: result.skippedReason,
          runId: payload.runId,
          level: payload.level,
          ts: new Date().toISOString(),
        });
      for (const e of result.errors) {
        monitorEvents.push({
          title: '通知发送失败',
          body: e,
          runId: payload.runId,
          level: payload.level,
          ts: new Date().toISOString(),
        });
      }
    },
  });

  // --- Data Steward：常驻来源体检 ------------------------------------------
  // 桌面端不应「打开页面才开始探测来源」。这里用本地定时器按间隔体检，
  // 带白名单、超时、kill switch 与可追溯审计；只探测，不自动大规模抓取。
  interface StewardConfig {
    enabled: boolean;
    intervalMinutes: number;
    probeTimeoutS: number;
    /** 只体检这些来源；为空表示全部启用来源。 */
    allowlist: string[];
    /** 可选：体检通过后自动抓取。默认关闭，避免未经许可消耗外部站点与预算。 */
    autoCollect: boolean;
    /** 单轮自动抓取的来源数上限（预算闸门）。 */
    maxCollectPerRun: number;
  }
  const stewardDir = path.join(dataHome, 'steward');
  const stewardConfigFile = path.join(stewardDir, 'config.json');
  const stewardAuditFile = path.join(stewardDir, 'audit.jsonl');
  fs.mkdirSync(stewardDir, { recursive: true });
  let stewardConfig: StewardConfig = {
    enabled: true,
    intervalMinutes: 30,
    probeTimeoutS: 12,
    allowlist: [],
    autoCollect: false,
    maxCollectPerRun: 3,
    ...readJsonState<Partial<StewardConfig>>(stewardConfigFile, {}),
  };
  let stewardRunning = false;
  let stewardLastRunAt: string | null = null;
  const stewardLastResults: Array<Record<string, unknown>> = [];

  const stewardAudit = (record: Record<string, unknown>) => {
    try {
      fs.appendFileSync(stewardAuditFile, `${JSON.stringify(record)}\n`, 'utf8');
    } catch {
      /* 审计写失败不影响体检。 */
    }
  };

  const runStewardOnce = async (trigger: 'schedule' | 'manual' | 'startup') => {
    if (stewardRunning || !stewardConfig.enabled) return { ran: false, reason: 'disabled-or-running' };
    stewardRunning = true;
    const startedAt = new Date().toISOString();
    try {
      const list = await collector.request<{ sources?: Array<{ id: string; enabled?: boolean }> }>(
        'sources.list',
        { include_disabled: false },
      );
      const ids = (list?.sources ?? [])
        .filter((s) => s.enabled !== false)
        .map((s) => s.id)
        .filter((id) => stewardConfig.allowlist.length === 0 || stewardConfig.allowlist.includes(id));
      stewardLastResults.length = 0;
      const collectable: string[] = [];
      for (const id of ids) {
        const t0 = Date.now();
        try {
          const res = await collector.request('sources.probe', {
            source_id: id,
            timeout_s: stewardConfig.probeTimeoutS,
          });
          stewardLastResults.push({ source_id: id, ok: true, latency_ms: Date.now() - t0, result: res });
          stewardAudit({
            ts: new Date().toISOString(),
            trigger,
            source_id: id,
            ok: true,
            latency_ms: Date.now() - t0,
          });
          collectable.push(id);
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          stewardLastResults.push({ source_id: id, ok: false, latency_ms: Date.now() - t0, error: message });
          stewardAudit({
            ts: new Date().toISOString(),
            trigger,
            source_id: id,
            ok: false,
            latency_ms: Date.now() - t0,
            error: message,
          });
        }
        // 限速：来源之间留出间隔，避免同时打满外部站点。
        await new Promise((resolve) => setTimeout(resolve, 250));
      }

      // 自动抓取是可选项，且受单轮预算约束；默认关闭。
      if (stewardConfig.autoCollect && collectable.length) {
        const budget = Math.max(1, Math.min(stewardConfig.maxCollectPerRun, collectable.length));
        for (const id of collectable.slice(0, budget)) {
          const t0 = Date.now();
          try {
            const res = await collector.request('collect.run', { source_id: id, dry_run: false }, 120_000);
            stewardAudit({
              ts: new Date().toISOString(),
              trigger,
              action: 'collect',
              source_id: id,
              ok: true,
              latency_ms: Date.now() - t0,
              result: res,
            });
          } catch (err) {
            stewardAudit({
              ts: new Date().toISOString(),
              trigger,
              action: 'collect',
              source_id: id,
              ok: false,
              latency_ms: Date.now() - t0,
              error: err instanceof Error ? err.message : String(err),
            });
          }
          await new Promise((resolve) => setTimeout(resolve, 500));
        }
      }
      stewardLastRunAt = new Date().toISOString();
      return { ran: true, count: ids.length, started_at: startedAt };
    } catch (err) {
      return { ran: false, reason: err instanceof Error ? err.message : String(err) };
    } finally {
      stewardRunning = false;
    }
  };

  const stewardTimer = setInterval(() => {
    if (!stewardConfig.enabled || stewardRunning) return;
    const last = stewardLastRunAt ? Date.parse(stewardLastRunAt) : 0;
    if (Date.now() - last < stewardConfig.intervalMinutes * 60_000) return;
    void runStewardOnce('schedule');
  }, 60_000);
  // Electron 关闭窗口时定时器不应阻止进程退出。
  stewardTimer.unref?.();

  const app = new Hono();
  app.use('/api/*', async (c, next) => {
    const origin = c.req.header('origin');
    // 只接受本应用自己的来源；其他网页即使能访问 127.0.0.1 也读不到案件数据。
    if (origin && !isAllowedOrigin(origin)) return c.json({ error: 'forbidden origin' }, 403);
    if (c.req.header('sec-fetch-site') === 'cross-site') {
      return c.json({ error: 'forbidden cross-site request' }, 403);
    }
    await next();
  });
  app.use(
    '/api/*',
    cors({
      origin: (origin) => (isAllowedOrigin(origin) ? origin : ''),
      allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Last-Event-ID'],
      maxAge: 600,
    }),
  );

  app.get('/api/health', (c) => c.json({ ok: true, ts: new Date().toISOString() }));

  app.get('/api/init/status', async (c) => {
    const key = (await secrets.get('DEEPSEEK_API_KEY')) ?? (await secrets.get('CBR_API_KEY'));
    let wsInfo: Record<string, unknown> = {};
    let kernelReady = false;
    try {
      wsInfo = await kernel.request('workspace.info', {});
      kernelReady = true;
    } catch {
      kernelReady = false;
    }

    let collectorReady = false;
    try {
      await collector.ensureStarted();
      collectorReady = collector.isReady;
    } catch {
      collectorReady = false;
    }

    const status: InitStatus = {
      kernel_ready: kernelReady,
      collector_ready: collectorReady,
      llm_configured: Boolean(key),
      llm_masked_key: maskSecret(key),
      llm_provider: router.getConfig().provider,
      llm_model: router.getConfig().model,
      jev_available: await jev.isAvailable(),
      embedding_mode: 'fts_fallback',
      workspace_obs_count: Number(wsInfo.obs_count ?? 0),
      workspace_series_count: Number(wsInfo.series_count ?? 0),
      campaigns_ready: fs.existsSync(path.join(repoRoot, 'data/campaigns/manifest.json')),
    };
    return c.json(status);
  });

  app.post('/api/init/verify-key', async (c) => {
    const body = (await c.req.json()) as {
      apiKey?: string;
      provider?: string;
      baseUrl?: string;
      model?: string;
    };
    if (body.provider || body.baseUrl || body.model) {
      router.updateConfig({
        provider: body.provider ?? router.getConfig().provider,
        baseUrl: body.baseUrl ?? router.getConfig().baseUrl,
        model: body.model ?? router.getConfig().model,
      });
    }
    if (body.apiKey && body.apiKey.trim().length > 0) {
      await secrets.set('DEEPSEEK_API_KEY', body.apiKey.trim());
    }
    const res = await router.testConnection();
    return c.json(res);
  });

  app.get('/api/campaigns', (c) => {
    const p = path.join(repoRoot, 'data/campaigns/manifest.json');
    if (!fs.existsSync(p)) return c.json([]);
    return c.json(JSON.parse(fs.readFileSync(p, 'utf8')) as CampaignMeta[]);
  });

  app.post('/api/campaigns/:id/activate', async (c) => {
    const id = c.req.param('id');
    const obsPath = path.join(repoRoot, 'data/campaigns', id, 'obs.jsonl');
    if (!fs.existsSync(obsPath)) return c.json({ ok: false, error: '未找到该历史危机档案' }, 404);
    try {
      // 档案包内含派生序列（cgb_index / term_spread / cnh_cny_gap / cn_us_spread），
      // 内核拒绝直接写入，必须由 DataPipeline 剔除后落库。
      const outcome = await pipeline.activateCampaign(id);
      return c.json({ ok: true, campaign_id: id, ...outcome });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 500);
    }
  });

  app.post('/api/investigations/run', async (c) => {
    const body = (await c.req.json()) as {
      asOf: string;
      campaignId?: string;
      /** 断点续跑线程：同一 threadId 再次提交时从最近检查点继续。 */
      threadId?: string;
      flags?: unknown;
    };
    const flags = AblationFlagsSchema.parse(body.flags ?? {});
    return streamSSE(c, async (stream) => {
      try {
        const card = await orchestrator.run({
          asOf: body.asOf,
          campaignId: body.campaignId,
          threadId: body.threadId,
          flags,
          onEvent: async (ev) => {
            // 先落盘再推送：桌面端崩溃/关窗后仍能回放整条过程链。
            try {
              const runDir = path.join(dataHome, 'runs');
              fs.mkdirSync(runDir, { recursive: true });
              fs.appendFileSync(path.join(runDir, `${ev.run_id}.jsonl`), `${JSON.stringify(ev)}\n`, 'utf8');
            } catch {
              /* 记录失败不应中断研判。 */
            }
            await stream.writeSSE({ event: 'run_event', data: JSON.stringify(ev) });
          },
        });
        await stream.writeSSE({ event: 'decision_card', data: JSON.stringify(card) });
      } catch (err) {
        await stream.writeSSE({
          event: 'error',
          data: JSON.stringify({ message: err instanceof Error ? err.message : String(err) }),
        });
      }
    });
  });

  app.get('/api/investigations', (c) => {
    const dir = path.join(dataHome, 'traces');
    if (!fs.existsSync(dir)) return c.json([]);
    const files = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.json'))
      .sort()
      .reverse()
      .slice(0, 30);
    const list = files.map((f) => {
      const card = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as DecisionCard;
      return {
        run_id: card.run_id,
        as_of: card.as_of,
        campaign_id: card.campaign_id,
        mode: card.mode,
        risk_level: card.risk_level,
        headline: card.headline,
        created_at: card.created_at,
      };
    });
    return c.json(list);
  });

  app.get('/api/investigations/:id', (c) => {
    const p = path.join(dataHome, 'traces', `${c.req.param('id')}.json`);
    if (!fs.existsSync(p)) return c.json({ error: '未找到研判记录' }, 404);
    return c.json(JSON.parse(fs.readFileSync(p, 'utf8')));
  });

  /** 过程板历史回放：读取落盘的 RunEvent 序列。 */
  app.get('/api/investigations/:id/events', (c) => {
    const p = path.join(dataHome, 'runs', `${c.req.param('id')}.jsonl`);
    if (!fs.existsSync(p)) return c.json({ events: [] });
    try {
      const events = fs
        .readFileSync(p, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Record<string, unknown>)
        .slice(-5000);
      return c.json({ events });
    } catch {
      return c.json({ events: [] });
    }
  });

  app.post('/api/investigations/:id/hitl', async (c) => {
    const p = path.join(dataHome, 'traces', `${c.req.param('id')}.json`);
    if (!fs.existsSync(p)) return c.json({ error: '未找到研判记录' }, 404);
    const body = (await c.req.json()) as { status: 'approved' | 'rejected' | 'overridden' };
    const card = JSON.parse(fs.readFileSync(p, 'utf8')) as DecisionCard;
    card.hitl_status = body.status;
    fs.writeFileSync(p, JSON.stringify(card, null, 2), 'utf8');
    return c.json(card);
  });

  // -------------------------------------------------------------------------
  // Agent 工作台：会话持久化 + 研究单元 + ACI 双轨编排
  // -------------------------------------------------------------------------

  app.get('/api/agent/sessions', (c) => c.json({ sessions: agentStore.list() }));

  app.post('/api/agent/sessions', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { title?: string };
    return c.json({ session: agentStore.create(body.title) });
  });

  app.get('/api/agent/sessions/:id', (c) => {
    const id = c.req.param('id');
    const session = agentStore.get(id);
    if (!session) return c.json({ error: '未找到该会话' }, 404);
    return c.json({ session, messages: agentStore.messages(id), events: agentStore.events(id) });
  });

  app.patch('/api/agent/sessions/:id', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { title?: string; pinned?: boolean };
    const session = agentStore.update(c.req.param('id'), body);
    if (!session) return c.json({ error: '未找到该会话' }, 404);
    return c.json({ session });
  });

  app.delete('/api/agent/sessions/:id', (c) => {
    const id = c.req.param('id');
    const ok = agentStore.remove(id);
    if (!ok) return c.json({ error: '未找到该会话' }, 404);
    return c.json({ ok: true });
  });

  /** 当前 Agent 运行时。v2 起统一走 ai@7 ToolLoopAgent（无 Pi）。 */
  app.get('/api/agent/runtime', async (c) => {
    return c.json({
      harness: 'ai-sdk',
      ready: true,
      error: null,
      model: router.getConfig().model,
      active_sessions: agentStore.list().length,
    });
  });

  /** 研究单元：读取 / 更新会话的 scope、as_of、pit_strict 等字段。 */
  app.get('/api/agent/sessions/:id/research-unit', (c) => {
    const session = agentStore.get(c.req.param('id'));
    if (!session) return c.json({ error: '未找到该会话' }, 404);
    return c.json({ unit: resolveResearchUnit({ session, dataHome }) });
  });

  app.patch('/api/agent/sessions/:id/research-unit', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      as_of?: string;
      pit_strict?: boolean;
      recall_scope?: 'session' | 'domain' | 'global';
      scope?: { kind?: 'domain' | 'asset' | 'region' | 'topic'; subjects?: string[]; tags?: string[] };
      situation_snapshot_ref?: string | null;
    };
    const session = agentStore.updateResearchUnit(c.req.param('id'), body);
    if (!session) return c.json({ error: '未找到该会话' }, 404);
    return c.json({ session, unit: resolveResearchUnit({ session, dataHome }) });
  });

  /** 全局唯一只读态势快照。 */
  app.get('/api/situation/snapshot', async (c) => {
    const asOf = c.req.query('as_of') || new Date().toISOString();
    try {
      const cfsi = (await kernel.request('cfsi.compute', { as_of: asOf })) as {
        cfsi?: number | null;
        dims?: Record<string, unknown>;
        missing_dims?: string[];
        level?: string | null;
      };
      const coverage = assessCoverage({
        availableDims: Object.keys(cfsi?.dims ?? {}),
        missingDims: Array.isArray(cfsi?.missing_dims) ? cfsi.missing_dims : [],
      });
      const snapshot = {
        snapshot_id: `snap_${asOf.slice(0, 10)}_${String(cfsi?.cfsi ?? 'na')}`,
        as_of: asOf,
        data_version: String(
          ((await kernel.request('kernel.hash', {
            payload: { as_of: asOf },
            kind: 'evidence_hash',
          })) as unknown as string) ?? '',
        ),
        cfsi: typeof cfsi?.cfsi === 'number' ? cfsi.cfsi : null,
        dims: cfsi?.dims ?? {},
        missing_dims: cfsi?.missing_dims ?? [],
        coverage,
        level: cfsi?.level ?? null,
        computed_at: new Date().toISOString(),
      };
      return c.json({ snapshot });
    } catch (err) {
      return c.json(
        {
          snapshot: null,
          error: err instanceof Error ? err.message : String(err),
        },
        200,
      );
    }
  });

  /** 会话细化切面：确定性只读派生，强制写 derived_from。 */
  app.post('/api/situation/focus', async (c) => {
    const body = (await c.req.json()) as {
      session_id?: string;
      subjects?: string[];
      indicators?: string[];
      horizons?: number[];
      baseline?: string | null;
    };
    const session = body.session_id ? agentStore.get(body.session_id) : null;
    if (!session) return c.json({ error: '缺少有效会话' }, 400);
    const unit = resolveResearchUnit({ session, dataHome });
    const snapshotId = unit.situationSnapshotRef ?? `snap_${unit.asOf.slice(0, 10)}`;
    return c.json({
      focus: {
        subjects: body.subjects ?? unit.scope.subjects,
        indicators: body.indicators ?? [],
        horizons: body.horizons ?? [],
        baseline: body.baseline ?? null,
        derived_from: snapshotId,
      },
    });
  });

  /** 统一召回：Cmd+K、资料库、ACI find 共用同一条路径。 */
  app.post('/api/knowledge/recall', async (c) => {
    const body = (await c.req.json()) as {
      query?: string;
      scope?: 'session' | 'domain' | 'global';
      as_of?: string;
      pit_strict?: boolean;
      sources?: Array<
        'session' | 'memory' | 'kb' | 'wiki' | 'skills' | 'blackboard' | 'situation' | 'series'
      >;
      mode?: 'hybrid' | 'semantic' | 'keyword';
      limit?: number;
    };
    const query = (body.query ?? '').trim();
    if (!query) return c.json({ error: '缺少 query' }, 400);
    const hits = await recall(
      { kernel },
      {
        query,
        scope: body.scope ?? 'session',
        as_of: body.as_of ?? new Date().toISOString(),
        pit_strict: body.pit_strict ?? false,
        sources: body.sources ?? ['memory', 'kb', 'series'],
        mode: body.mode ?? 'hybrid',
        limit: Math.min(Math.max(body.limit ?? 10, 1), 50),
      },
    );
    return c.json({ hits });
  });

  /** ACI 动词直调（UI 侧如 read("view://current")）。 */
  app.post('/api/aci/invoke', async (c) => {
    const body = (await c.req.json()) as {
      verb?: string;
      session_id?: string;
      input?: Record<string, unknown>;
    };
    const session = body.session_id ? agentStore.get(body.session_id) : null;
    if (!session) return c.json({ error: '缺少有效会话' }, 400);
    const unit = resolveResearchUnit({ session, dataHome });
    const ctx = {
      sessionId: unit.sessionId,
      roleId: 'single',
      asOf: unit.asOf,
      pitStrict: unit.pitStrict,
      tainted: false,
      workspaceDir: unit.workspaceDir,
    };
    if (body.verb === 'read') {
      const { verbRead } = await import('@cbr-maw/core');
      const out = await verbRead({ kernel, gate: aciGate, workspaceDir: unit.workspaceDir, inbox }, ctx, {
        uri: String(body.input?.uri ?? ''),
        offset: Number(body.input?.offset ?? 0),
        limit: Number(body.input?.limit ?? 40),
      });
      return c.json(out.payload);
    }
    if (body.verb === 'propose') {
      const { verbPropose } = await import('@cbr-maw/core');
      const out = await verbPropose({ kernel, gate: aciGate, workspaceDir: unit.workspaceDir, inbox }, ctx, {
        target: String(body.input?.target ?? 'wiki') as 'blackboard' | 'wiki' | 'skill',
        kind: String(body.input?.kind ?? 'note'),
        payload: body.input?.payload ?? {},
        evidence_uris: Array.isArray(body.input?.evidence_uris)
          ? (body.input?.evidence_uris as string[])
          : [],
      });
      return c.json(out.payload);
    }
    return c.json(
      {
        ok: false,
        kind: 'E_INVALID_PARAMS',
        reason: `不支持的直调动词 ${body.verb}`,
        hint: '当前仅开放 read / propose。',
        retryable: false,
      },
      400,
    );
  });

  /** 本地待审收件箱：列表 / JEV 预分拣 / 批量审批 / 驳回 / 回滚。 */
  app.get('/api/inbox', (c) => {
    const status = c.req.query('status') as
      | 'candidate'
      | 'promoted'
      | 'conflict_kept'
      | 'rejected'
      | undefined;
    const target = c.req.query('target') as 'blackboard' | 'wiki' | 'skill' | undefined;
    return c.json({ proposals: inbox.list({ status, target }) });
  });

  app.post('/api/inbox/:id/triage', async (c) => {
    const proposal = await inbox.triage(c.req.param('id'));
    if (!proposal) return c.json({ error: '提案不存在' }, 404);
    return c.json(proposal);
  });

  app.post('/api/inbox/action', async (c) => {
    const body = (await c.req.json()) as {
      action?: 'approve' | 'reject' | 'rollback';
      ids?: string[];
      actor?: string;
    };
    const ids = Array.isArray(body.ids) ? body.ids : [];
    if (ids.length === 0) return c.json({ error: '缺少 ids' }, 400);
    const actor = body.actor ?? 'local-user';
    const changed =
      body.action === 'approve'
        ? inbox.approve(ids, actor)
        : body.action === 'rollback'
          ? inbox.rollback(ids, actor)
          : inbox.reject(ids, actor);
    return c.json({ changed });
  });

  /** 跨会话沉淀 consolidate：把候选结论提炼为待审提案（绝不直接写正式知识库）。 */
  app.post('/api/consolidate', async (c) => {
    const body = (await c.req.json()) as {
      session_id?: string;
      role?: string;
      as_of?: string;
      pit_strict?: boolean;
      triage?: boolean;
      candidates?: Array<{
        target?: 'blackboard' | 'wiki' | 'skill';
        kind?: string;
        content?: string;
        evidence_uris?: string[];
        max_source_as_of?: string;
      }>;
    };
    const session = body.session_id ? agentStore.get(body.session_id) : null;
    if (!session) return c.json({ error: '缺少有效会话' }, 400);
    const unit = resolveResearchUnit({ session, dataHome });
    const candidates = (body.candidates ?? [])
      .filter((x) => typeof x.content === 'string' && x.content.trim().length > 0)
      .map((x) => ({
        target: (x.target ?? 'wiki') as 'blackboard' | 'wiki' | 'skill',
        kind: x.kind ?? 'note',
        content: String(x.content),
        evidence_uris: Array.isArray(x.evidence_uris) ? x.evidence_uris : [],
        max_source_as_of: x.max_source_as_of ?? unit.asOf,
      }));
    const result = await consolidate(
      { inbox, triage: body.triage ?? true },
      {
        session_id: unit.sessionId,
        role: body.role ?? 'single',
        scope: unit.scope,
        as_of: unit.asOf,
        pit_strict: unit.pitStrict,
        candidates,
      },
    );
    return c.json(result);
  });

  /** Brainstorm 群聊：读共享、写沙箱（§9.2）。 */
  app.post('/api/brainstorm/threads', async (c) => {
    const body = (await c.req.json()) as {
      session_id?: string;
      topic?: string;
      max_turns?: number;
      max_tokens?: number;
    };
    const session = body.session_id ? agentStore.get(body.session_id) : null;
    if (!session) return c.json({ error: '缺少有效会话' }, 400);
    const unit = resolveResearchUnit({ session, dataHome });
    const thread = brainstorm.open({
      topic: (body.topic ?? '头脑风暴').slice(0, 120),
      scope: unit.scope,
      as_of: unit.asOf,
      pit_strict: unit.pitStrict,
      max_turns: body.max_turns,
      max_tokens: body.max_tokens,
    });
    return c.json({ thread });
  });

  app.post('/api/brainstorm/threads/:id/post', async (c) => {
    const body = (await c.req.json()) as {
      role?: string;
      source_session?: string;
      content?: string;
      evidence_uris?: string[];
    };
    const res = brainstorm.post(c.req.param('id'), {
      role: (body.role ?? 'proposer') as 'proposer' | 'challenger' | 'devils_advocate' | 'moderator',
      source_session: body.source_session ?? 'unknown',
      content: String(body.content ?? ''),
      evidence_uris: Array.isArray(body.evidence_uris) ? body.evidence_uris : [],
    });
    // 统一 200：`ok` 表达业务结果，避免把「沙箱收敛关闭」错当 HTTP 错误。
    return c.json(res, 200);
  });

  app.post('/api/brainstorm/threads/:id/promote', async (c) => {
    const body = (await c.req.json()) as { message_id?: string; role?: string };
    const res = brainstorm.promoteToProposal(c.req.param('id'), String(body.message_id ?? ''), {
      role: body.role ?? 'single',
    });
    return c.json(res, 200);
  });

  /** 记忆检索：与资料库共用同一份 kernel 记忆，单独接口便于工作台按会话时点查询。 */
  app.get('/api/agent/memory', async (c) => {
    const q = c.req.query('q') || '跨境金融风险';
    const asOf = c.req.query('as_of') || new Date().toISOString();
    const topK = Math.min(Math.max(Number(c.req.query('top_k') ?? 20), 1), 50);
    try {
      const res = await kernel.request('memory.search', { query: q, as_of: asOf, top_k: topK });
      const stats = await kernel.request('memory.stats', {});
      return c.json({ res, stats });
    } catch (err) {
      return c.json({
        res: { hits: [] },
        stats: {},
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  /** Dream：调用内核深层反思，回看历史预警与事后走势；不做任何伪造的去重数字。 */
  app.post('/api/agent/dream', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      as_of?: string;
      lookback_days?: number;
      horizon?: number;
      session_id?: string;
    };
    const started = Date.now();
    const lookback = Math.min(Math.max(body.lookback_days ?? 120, 10), 2000);
    const horizon = Math.min(Math.max(body.horizon ?? 20, 1), 120);
    const runReflection = (asOf: string) =>
      kernel.request<{
        window?: Record<string, unknown>;
        performance?: Record<string, unknown>;
        cases?: unknown[];
        limitations?: string[];
      }>('reflection.deep', { as_of: asOf, lookback_days: lookback, horizon }, 120_000);

    // 复盘需要「当日信号」存在。CFSI 会在概览页按需计算，但 signals 表只有
    // 真正跑过 signal.compute 才有记录；这里先补算一次，再复盘。
    const ensureSignal = async (asOf: string) => {
      try {
        await kernel.request('signal.compute', { as_of: asOf }, 60_000);
      } catch {
        /* 该日维度不足时交给 reflection 报出真实原因。 */
      }
    };

    /** 按工作日回填历史信号（并发 4），让首次 Dream 也有可复盘的窗口。 */
    const backfillSignals = async (anchor: string, days: number) => {
      const weekdays: string[] = [];
      const cursor = new Date(`${anchor}T00:00:00Z`);
      for (let i = 0; i < days * 2 && weekdays.length < days; i += 1) {
        cursor.setUTCDate(cursor.getUTCDate() - 1);
        const dow = cursor.getUTCDay();
        if (dow === 0 || dow === 6) continue;
        weekdays.push(cursor.toISOString().slice(0, 10));
      }
      let cursorIndex = 0;
      const workers = Array.from({ length: 4 }, async () => {
        while (cursorIndex < weekdays.length) {
          const day = weekdays[cursorIndex];
          cursorIndex += 1;
          await ensureSignal(day);
        }
      });
      await Promise.all(workers);
      return weekdays.length;
    };
    let backfilled = 0;

    try {
      const requested = body.as_of ?? new Date().toISOString();
      let res: Awaited<ReturnType<typeof runReflection>>;
      try {
        await ensureSignal(requested);
        res = await runReflection(requested);
      } catch {
        // 周末/停更时「今天」没有已计算信号：锚定到最后一个真正计算过 CFSI 的交易日。
        const hist = await kernel
          .request<{ columns?: string[]; rows?: unknown[][] }>('db.query', {
            view: 'cfsi_history',
            as_of: '9999-12-31',
            limit: 4000,
          })
          .catch(() => null);
        const cols = hist?.columns ?? [];
        const idx = cols.indexOf('as_of');
        let latest: string | null = null;
        if (idx >= 0) {
          for (const row of hist?.rows ?? []) {
            const day = String(row[idx] ?? '').slice(0, 10);
            if (/^\d{4}-\d{2}-\d{2}$/.test(day) && (!latest || day > latest)) latest = day;
          }
        }
        if (!latest) throw new Error('没有可用于复盘的已计算信号');
        await ensureSignal(latest);
        try {
          res = await runReflection(latest);
        } catch {
          // 复盘需要「窗口内每一天」都有信号。首次 Dream 时只补了锚点，
          // 这里按工作日回填 lookback 内的信号，再复盘一次。
          backfilled = await backfillSignals(latest, lookback);
          res = await runReflection(latest);
        }
      }
      if (body.session_id) {
        agentStore.appendEvent({
          ts: new Date().toISOString(),
          session_id: body.session_id,
          kind: 'dream',
          name: 'reflection.deep',
          status: 'ok',
          latency_ms: Date.now() - started,
          detail: { performance: res?.performance ?? {}, cases: res?.cases?.length ?? 0 },
        });
      }
      const stats = await kernel
        .request<Record<string, unknown>>('memory.stats', {})
        .catch(() => ({}) as Record<string, unknown>);
      return c.json({
        ok: true,
        window: res?.window ?? {},
        performance: res?.performance ?? {},
        cases: res?.cases?.length ?? 0,
        limitations: res?.limitations ?? [],
        backfilled_days: backfilled,
        stats,
      });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 200);
    }
  });

  app.post('/api/agent/suggestions', async (c) => {
    const body = (await c.req.json()) as {
      asOf?: string;
      pageContext?: {
        space?: string;
        title?: string;
        facts?: Array<{ label?: string; value?: string }>;
      };
      contextCard?: DecisionCard | null;
    };

    const title = body.pageContext?.title?.trim() || '';
    const facts = (body.pageContext?.facts ?? [])
      .filter((fact) => fact?.label && fact?.value && fact.value !== '—' && fact.label !== '时点')
      .slice(0, 6) as Array<{ label: string; value: string }>;
    const card = body.contextCard ?? null;
    const asOf = body.asOf ?? new Date().toISOString();

    if (facts.length === 0 && !card) {
      return c.json({ ok: false, questions: [], error: '当前页面没有可用于生成问题的上下文' });
    }

    const key = JSON.stringify({
      title,
      facts,
      asOf: asOf.slice(0, 13),
      card: card
        ? {
            run_id: card.run_id,
            level: card.risk_level,
            cfsi: card.cfsi_value,
            conflicts: card.verification?.unresolved_conflicts ?? 0,
            headline: card.headline,
          }
        : null,
    });
    const cached = suggestionCache.get(key);
    if (cached && Date.now() - cached.at < 10 * 60_000) {
      return c.json({ ok: true, questions: cached.questions, cached: true });
    }

    const cardLine = card
      ? `当前研判：等级=${card.risk_level}，CFSI=${card.cfsi_value ?? 'N/A'}，未裁决冲突=${card.verification?.unresolved_conflicts ?? 0}，主题=${card.headline}`
      : '';
    // Prompt 是数据：统一走 Registry，禁止在此内联 system prompt。
    const system = promptRegistry.compose('suggest');
    const user = [
      title ? `页面：${title}` : '',
      `时点：${asOf.slice(0, 10)}`,
      facts.length ? `事实：\n${facts.map((fact) => `- ${fact.label} ${fact.value}`).join('\n')}` : '',
      cardLine,
      '请生成 3 个问题。',
    ]
      .filter(Boolean)
      .join('\n');

    try {
      const { json } = await router.generateJson({
        slot: 'multimodal_fast',
        system,
        user,
        maxTokens: 500,
      });
      const raw = Array.isArray(json.questions) ? json.questions : [];
      const cleaned = raw
        .filter((item): item is string => typeof item === 'string')
        .map((item) =>
          item
            .trim()
            .replace(/^\s*(\d+[.、)]|[-*•])\s*/, '')
            .replace(/^["'“”]+|["'“”]+$/g, '')
            .trim(),
        )
        .filter((item) => item.length >= 8 && item.length <= 40);
      const questions = [...new Set(cleaned)].slice(0, 3);
      if (questions.length > 0) {
        suggestionCache.set(key, { at: Date.now(), questions });
        if (suggestionCache.size > 200) {
          const oldest = [...suggestionCache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
          if (oldest) suggestionCache.delete(oldest[0]);
        }
      }
      return c.json({ ok: true, questions });
    } catch (err) {
      return c.json(
        { ok: false, questions: [], error: err instanceof Error ? err.message : String(err) },
        200,
      );
    }
  });

  app.post('/api/agent/chat', async (c) => {
    const body = (await c.req.json()) as {
      sessionId?: string;
      question: string;
      contextCard?: DecisionCard | null;
      asOf?: string;
      pageContext?: {
        space?: string;
        title?: string;
        facts?: Array<{ label?: string; value?: string }>;
      };
      history?: Array<{ role: 'user' | 'assistant'; content: string }>;
    };
    const question = (body.question ?? '').trim();
    if (!question) return c.json({ error: '缺少问题内容' }, 400);
    const session = body.sessionId ? agentStore.get(body.sessionId) : null;
    const active = session ?? agentStore.create(question.slice(0, 28));
    // 研究单元：时点优先取会话自身，其次请求显式传入（不默认「现在」，避免历史回放漂移）。
    const unit = resolveResearchUnit({ session: active, dataHome });

    return streamSSE(c, async (stream) => {
      const started = Date.now();
      const tools: AgentToolTrace[] = [];
      const citations: AgentCitation[] = [];
      let toolSeq = 0;
      const totalTokens = 0;

      const emitTool = async (trace: AgentToolTrace) => {
        tools.push(trace);
        agentStore.appendEvent({
          ts: new Date().toISOString(),
          session_id: active.id,
          kind: 'tool',
          name: trace.name,
          status: trace.status,
          latency_ms: trace.latency_ms,
          detail: trace.detail,
        });
        await stream.writeSSE({ event: 'tool', data: JSON.stringify(trace) });
      };

      await stream.writeSSE({ event: 'session', data: JSON.stringify({ session: active }) });

      const contextNote =
        [
          body.pageContext?.title,
          body.contextCard ? `run_${body.contextCard.run_id.slice(-8)}` : '',
          `时点 ${unit.asOf.slice(0, 10)}`,
        ]
          .filter(Boolean)
          .join('；') || `时点 ${unit.asOf.slice(0, 10)}`;

      agentStore.append({
        id: newMessageId(),
        session_id: active.id,
        role: 'user',
        content: question,
        created_at: new Date().toISOString(),
        citations: [],
        tools: [],
        surface_ids: [],
        context_note: contextNote,
      });

      let fullText = '';
      try {
        const model = await createGatewayModel(router, 'long_context_causal');
        const pageLine = body.pageContext
          ? `当前页面：${body.pageContext.title ?? ''} ${(body.pageContext.facts ?? [])
              .slice(0, 5)
              .map((f) => `${f.label ?? ''} ${f.value ?? ''}`)
              .join(' · ')}`
          : '';
        const cardLine = body.contextCard
          ? `当前研判：等级=${body.contextCard.risk_level}，CFSI=${body.contextCard.cfsi_value ?? 'N/A'}，${body.contextCard.headline}`
          : '';
        const prompt = [pageLine, cardLine, question].filter(Boolean).join('\n\n');

        const out = await runExploreTurn(
          {
            model,
            kernel,
            gate: aciGate,
            registry: promptRegistry,
            threads,
            repoRoot,
            promptId: 'summarize',
            decisionPort,
          },
          {
            unit,
            roleId: 'single',
            question: prompt,
            abortSignal: c.req.raw.signal,
            onToolCall: async (name, args) => {
              await emitTool({
                id: `t_${++toolSeq}`,
                name,
                label: name,
                status: 'ok',
                latency_ms: 0,
                summary: `${name} 已调用`,
                detail: { input: args },
              });
            },
            onToolResult: async (name, result) => {
              const r = result as { handle?: string; summary?: string } | undefined;
              if (r?.handle && typeof r.handle === 'string') {
                citations.push({
                  id: r.handle,
                  kind: r.handle.startsWith('kb://') ? 'kb' : 'memory',
                  title: r.summary?.slice(0, 60) ?? name,
                  excerpt: r.summary?.slice(0, 220),
                  source: r.handle,
                  score: null,
                });
              }
            },
          },
        );

        fullText = out.text;
        if (fullText) {
          // 逐段回放已生成文本，保持前端打字机体验。
          await stream.writeSSE({ event: 'text_delta', data: JSON.stringify({ delta: fullText }) });
        }

        const assistant: AgentMessage = {
          id: newMessageId(),
          session_id: active.id,
          role: 'assistant',
          content: fullText,
          created_at: new Date().toISOString(),
          citations,
          tools,
          usage: {
            tool_calls: tools.length,
            recall_hits: citations.length,
            memory_writes: 0,
            latency_ms: Date.now() - started,
            total_tokens: totalTokens,
          },
          surface_ids: [],
          context_note: contextNote,
        };
        const updated = agentStore.append(assistant);
        agentStore.appendEvent({
          ts: new Date().toISOString(),
          session_id: active.id,
          kind: 'message',
          name: 'assistant.reply',
          status: 'ok',
          latency_ms: assistant.usage?.latency_ms,
          detail: {
            runtime: 'ai-sdk',
            tools: tools.length,
            citations: citations.length,
            ui_template: out.uiTemplate,
            stop: out.stop,
          },
        });
        await stream.writeSSE({
          event: 'done',
          data: JSON.stringify({ message: assistant, session: updated }),
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        agentStore.appendEvent({
          ts: new Date().toISOString(),
          session_id: active.id,
          kind: 'error',
          name: 'assistant.reply',
          status: 'error',
          latency_ms: Date.now() - started,
          detail: { message },
        });
        await stream.writeSSE({ event: 'error', data: JSON.stringify({ message }) });
      }
    });
  });

  app.post('/api/files/upload', async (c) => {
    const formData = await c.req.formData();
    const file = formData.get('file');
    if (!file || !(file instanceof File)) return c.json({ error: '未检测到上传文件' }, 400);
    if (file.size > MAX_UPLOAD_BYTES) return c.json({ error: '文件超过 50MB 上限' }, 413);
    const buf = Buffer.from(await file.arrayBuffer());
    const res = await handleDroppedFile({
      fileName: safeUploadName(file.name),
      buffer: buf,
      dataHome,
      collector,
      kernel,
      asOf: c.req.query('as_of') || undefined,
    });
    return c.json(res);
  });

  // 实时采集：collector collect.run → 规范化 NDJSON → kernel pit.ingest
  app.post('/api/collect/run', async (c) => {
    const body = (await c.req.json()) as { source_id?: string; as_of?: string };
    if (!body.source_id) return c.json({ ok: false, error: '缺少 source_id' }, 400);
    try {
      const outcome = await pipeline.collectAndIngest(body.source_id, body.as_of);
      return c.json({ ok: true, ...outcome });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 500);
    }
  });

  // 批量采集全部启用来源（用于冷启动后的增量刷新）
  app.post('/api/collect/all', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { as_of?: string };
    try {
      const list = await collector.request<{ sources?: Array<{ id: string; enabled?: boolean }> }>(
        'sources.list',
        { include_disabled: false },
      );
      const ids = (list?.sources ?? []).filter((s) => s.enabled !== false).map((s) => s.id);
      const results: Array<{ source_id: string; ok: boolean; rows?: number; error?: string }> = [];
      for (const id of ids) {
        try {
          const outcome = await pipeline.collectAndIngest(id, body.as_of);
          results.push({ source_id: id, ok: true, rows: outcome.rows });
        } catch (err) {
          results.push({ source_id: id, ok: false, error: err instanceof Error ? err.message : String(err) });
        }
      }
      return c.json({ ok: true, results });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 500);
    }
  });

  // 冷启动：装载内置历史种子（真实历史观测，非 mock），使工具链滚动窗口立刻可用
  app.post('/api/bootstrap/seed', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { path?: string };
    const seedPath = body.path ?? path.join(dataHome, 'seed_primary_obs.jsonl');
    try {
      const outcome = await pipeline.bootstrapSeed(seedPath);
      return c.json({ ok: true, ...outcome });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 500);
    }
  });

  // 知识库索引：幂等，未建索引时 knowledge_search 会 E_DATA_MISSING
  app.post('/api/kb/index', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { force?: boolean };
    try {
      const res = await pipeline.ensureKbIndex(Boolean(body.force));
      return c.json({ ok: true, ...res });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 500);
    }
  });

  app.get('/api/situation/overview', async (c) => {
    const asOf = c.req.query('as_of') || new Date().toISOString();
    const traceDir = path.join(dataHome, 'traces');
    const investigations = fs.existsSync(traceDir)
      ? fs
          .readdirSync(traceDir)
          .filter((f) => f.endsWith('.json'))
          .sort()
          .reverse()
          .slice(0, 30)
          .map((f) => {
            const card = JSON.parse(fs.readFileSync(path.join(traceDir, f), 'utf8')) as DecisionCard;
            return {
              run_id: card.run_id,
              as_of: card.as_of,
              campaign_id: card.campaign_id,
              mode: card.mode,
              risk_level: card.risk_level,
              headline: card.headline,
              created_at: card.created_at,
            };
          })
      : [];
    const latest = investigations.length
      ? (JSON.parse(
          fs.readFileSync(path.join(traceDir, `${investigations[0].run_id}.json`), 'utf8'),
        ) as DecisionCard)
      : null;

    try {
      const cfsi = await kernel.request<{
        dims?: Record<string, unknown>;
        missing_dims?: string[];
      }>('cfsi.compute', { as_of: asOf });
      const rawHist = (await kernel.request('db.query', {
        view: 'cfsi_history',
        as_of: asOf,
        limit: 180,
      })) as { columns?: string[]; rows?: unknown[][] };
      const rows = zipRows(rawHist?.columns, rawHist?.rows);
      const coverage = assessCoverage({
        availableDims: Object.keys(cfsi?.dims ?? {}),
        missingDims: Array.isArray(cfsi?.missing_dims) ? cfsi.missing_dims : [],
      });
      return c.json({ cfsi, history: { rows }, latest, investigations, coverage });
    } catch (err) {
      return c.json({
        cfsi: null,
        history: { rows: [] },
        latest,
        investigations,
        coverage: null,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.get('/api/library/sources', async (c) => {
    try {
      const list = await collector.request('sources.list', { include_disabled: false });
      const health = await collector.request('sources.health', {});
      return c.json({ list, health });
    } catch (err) {
      return c.json({
        list: { sources: [] },
        health: { entries: [] },
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.post('/api/library/sources/:id/probe', async (c) => {
    const res = await collector.request('sources.probe', { source_id: c.req.param('id'), timeout_s: 15 });
    return c.json(res);
  });

  app.get('/api/library/memory', async (c) => {
    const q = c.req.query('q') || '跨境金融风险';
    const asOf = c.req.query('as_of') || new Date().toISOString();
    try {
      const res = await kernel.request('memory.search', { query: q, as_of: asOf, top_k: 20 });
      const stats = await kernel.request('memory.stats', {});
      return c.json({ res, stats });
    } catch (err) {
      return c.json({
        res: { hits: [] },
        stats: {},
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  const experimentStore = new Map<string, ExperimentReport>();
  const a2uiIdempotency = new Set<string>();

  app.post('/api/a2ui/action', async (c) => {
    const body = (await c.req.json()) as {
      action_id: string;
      idempotency_key: string;
      payload?: Record<string, unknown>;
    };
    if (a2uiIdempotency.has(body.idempotency_key)) {
      return c.json({ ok: true, deduplicated: true, action_id: body.action_id });
    }
    a2uiIdempotency.add(body.idempotency_key);
    return c.json({
      ok: true,
      deduplicated: false,
      action_id: body.action_id,
      executed_at: new Date().toISOString(),
    });
  });

  app.post('/api/experiments/run', async (c) => {
    const body = (await c.req.json()) as {
      preset: 'P1' | 'P2' | 'P3';
      arms: Array<'single' | 'independent' | 'collaborative'>;
      weak_evidence: boolean;
      enable_mi_memory: boolean;
      lock_models: boolean;
      dates: string[];
    };
    const flagsBase = AblationFlagsSchema.parse({
      weak_evidence: body.weak_evidence,
      enable_mi_memory: body.enable_mi_memory,
      lock_models: body.lock_models,
    });
    try {
      // 真跑 orchestrator：每个 (臂 × 日期) 一次完整研判，指标取自真实决策卡。
      const report = await runAblationExperiment({
        config: {
          preset: body.preset,
          arms: body.arms,
          weak_evidence: body.weak_evidence,
          enable_mi_memory: body.enable_mi_memory,
          lock_models: body.lock_models,
          dates: body.dates,
        },
        runArm: async (mode, date, weakEvidence) =>
          orchestrator.run({
            asOf: date.length > 10 ? date : `${date}T18:00:00+08:00`,
            flags: { ...flagsBase, mode, weak_evidence: weakEvidence },
          }),
      });
      experimentStore.set(report.experiment_id, report);
      return c.json(report);
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 500);
    }
  });

  app.get('/api/experiments', (c) => {
    return c.json([...experimentStore.values()].reverse());
  });

  app.get('/api/experiments/:id/export', (c) => {
    const rep = experimentStore.get(c.req.param('id'));
    if (!rep) return c.text('未找到实验记录', 404);
    const fmt = (c.req.query('format') || 'md') as 'md' | 'csv' | 'latex';
    return c.text(exportExperimentReport(rep, fmt), 200, {
      'Content-Type': 'text/plain; charset=utf-8',
    });
  });

  /**
   * 评测硬门槛：对已落盘的决策卡执行四项一票否决判定（§13.2）。
   * 默认扫描最近 50 张 trace；可用 ?run= 指定单张。
   */
  app.get('/api/evaluation/gates', async (c) => {
    const tracesDir = path.join(dataHome, 'traces');
    const cards: DecisionCard[] = [];
    const single = c.req.query('run');
    try {
      if (single) {
        const p = path.join(tracesDir, `${single}.json`);
        if (fs.existsSync(p)) cards.push(JSON.parse(fs.readFileSync(p, 'utf8')) as DecisionCard);
      } else if (fs.existsSync(tracesDir)) {
        const files = fs
          .readdirSync(tracesDir)
          .filter((f) => f.startsWith('run_') && f.endsWith('.json'))
          .sort()
          .reverse()
          .slice(0, 50);
        for (const f of files) {
          try {
            cards.push(JSON.parse(fs.readFileSync(path.join(tracesDir, f), 'utf8')) as DecisionCard);
          } catch {
            /* 单张 trace 损坏不阻断整体评测。 */
          }
        }
      }
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 500);
    }
    return c.json(evaluateCards(cards));
  });

  app.get('/api/settings', async (c) => {
    const key = (await secrets.get('DEEPSEEK_API_KEY')) ?? (await secrets.get('CBR_API_KEY'));
    const jevKey = await secrets.get('TYPESAFE_API_KEY');
    const cfg = router.getConfig();
    return c.json({
      provider: cfg.provider,
      baseUrl: cfg.baseUrl,
      model: cfg.model,
      lockModels: cfg.lockModels,
      maskedApiKey: maskSecret(key),
      maskedJevKey: maskSecret(jevKey),
    });
  });

  app.put('/api/settings', async (c) => {
    const body = (await c.req.json()) as {
      provider?: string;
      baseUrl?: string;
      model?: string;
      lockModels?: boolean;
      apiKey?: string;
      jevKey?: string;
    };
    router.updateConfig({
      provider: body.provider,
      baseUrl: body.baseUrl,
      model: body.model,
      lockModels: body.lockModels,
    });
    if (body.apiKey && body.apiKey.trim()) await secrets.set('DEEPSEEK_API_KEY', body.apiKey.trim());
    if (body.jevKey && body.jevKey.trim()) await secrets.set('TYPESAFE_API_KEY', body.jevKey.trim());
    return c.json({ ok: true });
  });

  app.get('/api/research/mediatone', (c) => {
    const agg = (c.req.query('agg') || 'mean') as 'mean' | 'weighted' | 'median';
    const docsPath = path.join(repoRoot, 'data/campaigns/jpy-carry-2024/docs.jsonl');
    const docs: Array<{ date: string; text: string }> = [];
    if (fs.existsSync(docsPath)) {
      for (const line of fs.readFileSync(docsPath, 'utf8').split('\n')) {
        if (!line.trim()) continue;
        const d = JSON.parse(line) as { publish_time?: string; title?: string; body?: string };
        docs.push({
          date: String(d.publish_time ?? '').slice(0, 10),
          text: `${d.title ?? ''} ${d.body ?? ''}`,
        });
      }
    }
    return c.json(computeMediaToneSeries(docs, agg));
  });

  app.post('/api/research/moe/preview', async (c) => {
    const body = (await c.req.json()) as {
      authorityScore?: number | null;
      sentimentScore?: number | null;
      activityScore?: number | null;
      divergenceScore?: number | null;
    };
    const moe = evaluateMoeExperts({
      authorityScore: body.authorityScore ?? 0.72,
      sentimentScore: body.sentimentScore ?? 0.64,
      activityScore: body.activityScore ?? 0.51,
      divergenceScore: body.divergenceScore ?? 0.68,
    });
    const semantic8d = semanticize8Dimensions({
      text_formality: body.authorityScore ?? 0.72,
      audio_sentiment: body.sentimentScore ?? null,
      image_sentiment: null,
      video_persuasiveness: null,
      text_image_sentiment: body.sentimentScore ?? 0.64,
      text_video_credibility: null,
      image_video_activity: body.activityScore ?? 0.51,
      multimodal_state_score: moe.weighted_score,
    });
    return c.json({ moe, semantic8d });
  });

  app.post('/api/research/reflection/run', async (c) => {
    const body = (await c.req.json()) as {
      caseId?: string;
      oldWeight?: number;
      predictedProb?: number;
      realizedHighStress?: boolean;
    };
    const update = computeHlrWeightUpdate({
      caseId: body.caseId ?? 'case_2020_covid',
      oldWeight: body.oldWeight ?? 1.0,
      predictedProb: body.predictedProb ?? 0.82,
      realizedHighStress: body.realizedHighStress ?? true,
    });
    return c.json(update);
  });

  app.post('/api/multimodal/import', async (c) => {
    const body = (await c.req.json()) as {
      rawJson: string;
      modality: 'audio' | 'image' | 'video';
      asOf?: string;
    };
    const pack = parseOfflineFeaturePack(body.rawJson, body.modality, body.asOf ?? new Date().toISOString());
    return c.json(pack);
  });

  app.get('/api/brief/:runId', (c) => {
    const p = path.join(dataHome, 'traces', `${c.req.param('runId')}.json`);
    if (!fs.existsSync(p)) return c.text('未找到研判记录', 404);
    const card = JSON.parse(fs.readFileSync(p, 'utf8')) as DecisionCard;
    const format = (c.req.query('format') || 'md').toLowerCase();
    const filename = `${card.run_id}.${format === 'jsonl' ? 'jsonl' : format === 'json' ? 'json' : 'md'}`;

    if (format === 'json') {
      return c.body(JSON.stringify(card, null, 2), 200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
      });
    }
    if (format === 'jsonl') {
      // 单行 JSON：与其它研报记录追加到同一文件时仍是合法 JSONL。
      return c.body(JSON.stringify(card), 200, {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
      });
    }
    return c.body(exportDecisionBriefMarkdown(card), 200, {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
    });
  });

  // 数据卡：序列口径与时点可得性（PRD 3.1 驾驶台要求）
  app.get('/api/data-cards', async (c) => {
    const asOf = c.req.query('as_of') || new Date().toISOString();
    try {
      const raw = await kernel.request<{ columns?: string[]; rows?: unknown[][] }>('db.query', {
        view: 'data_cards',
        as_of: asOf,
        limit: 200,
      });
      return c.json({ as_of: asOf, cards: zipRows(raw?.columns, raw?.rows) });
    } catch (err) {
      return c.json({ as_of: asOf, cards: [], error: err instanceof Error ? err.message : String(err) });
    }
  });

  // ---- 教程演示库（demo）------------------------------------------------
  // 教程用独立 demo.duckdb，加载一次后即可完整体验（工具链需要 120/252 日滚动窗口，
  // 因此必须是完整历史切片而非 33 天档案窗口）。结束即删除，切回真实工作区。
  const demoDir = path.join(dataHome, 'demo');
  const demoDb = path.join(demoDir, 'demo.duckdb');
  const realDb = workspaceDb;
  let demoActive = false;

  app.get('/api/tutorial/status', (c) => {
    return c.json({
      active: demoActive,
      demo_loaded: fs.existsSync(demoDb),
      workspace: kernel.workspacePath,
    });
  });

  app.post('/api/tutorial/start', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { seed_path?: string };
    const seedPath = body.seed_path ?? path.join(dataHome, 'seed_primary_obs.jsonl');
    try {
      if (!fs.existsSync(demoDb)) {
        fs.mkdirSync(demoDir, { recursive: true });
        // 首选：随安装包分发的预构建 demo 库（拷贝即用，秒级）。
        // 用户已选定 bundle_duckdb 方案——现场灌 4.5 万行需要 4 分钟以上。
        const bundled = path.join(repoRoot, 'data/demo/demo.duckdb');
        if (fs.existsSync(bundled)) {
          fs.copyFileSync(bundled, demoDb);
          const bundledMem = `${bundled}.memory`;
          if (fs.existsSync(bundledMem)) {
            fs.cpSync(bundledMem, `${demoDb}.memory`, { recursive: true });
          }
          await kernel.switchWorkspace(demoDb);
          demoActive = true;
          const info = await kernel.request<{ series_count?: number; obs_count?: number }>(
            'workspace.info',
            {},
          );
          return c.json({ ok: true, active: true, bundled: true, ...info });
        }
        if (!fs.existsSync(seedPath)) {
          return c.json({ ok: false, error: `教程种子不存在：${seedPath}` }, 400);
        }
        // 回退：没有预构建库时现场灌（首次约 4 分钟）。
        // 绝不能走 pipeline.ingestFile：那会写进当前（真实）工作区，污染用户数据。
        const builder = new SidecarSupervisor({
          name: 'kernel',
          binaryPath: kernelBin,
          args: ['--workspace', demoDb, '--data-home', demoDir, '--resource-home', repoRoot],
          workspace: demoDb,
          dataHome: demoDir,
          resourceHome: repoRoot,
        });
        try {
          await builder.ensureStarted();
          await builder.request(
            'pit.ingest',
            { source: 'tutorial-seed', path: seedPath, idempotency_key: 'tutorial_seed_v1' },
            600000,
          );
          await builder.request(
            'kb.index',
            { corpus_dir: path.join(repoRoot, 'data/knowledge/corpus'), force: true },
            180000,
          );
        } finally {
          await builder.shutdown(120000);
        }
      }
      await kernel.switchWorkspace(demoDb);
      demoActive = true;
      const info = await kernel.request<{ series_count?: number; obs_count?: number }>('workspace.info', {});
      return c.json({ ok: true, active: true, ...info });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 500);
    }
  });

  app.post('/api/tutorial/finish', async (c) => {
    try {
      await kernel.switchWorkspace(realDb);
      demoActive = false;
      // 用完即删：教程数据不留在磁盘上，重看教程会重新装载。
      fs.rmSync(demoDb, { force: true });
      fs.rmSync(`${demoDb}.wal`, { force: true });
      fs.rmSync(`${demoDb}.memory`, { recursive: true, force: true });
      fs.rmSync(`${demoDb}.tmp`, { recursive: true, force: true });
      return c.json({ ok: true, active: false, demo_removed: !fs.existsSync(demoDb) });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 500);
    }
  });

  // ---- 监控 ---------------------------------------------------------------
  app.get('/api/monitor', (c) => {
    const snap = monitor.snapshot();
    return c.json({
      ...snap,
      config: monitor.getConfig(),
      ledger: {
        entries: monitor.getLedger().slice(-50).reverse(),
        stats: computeLedgerStats(monitor.getLedger()),
      },
      events: monitorEvents.slice(-20).reverse(),
      dataHome,
    });
  });

  app.put('/api/monitor/config', async (c) => {
    const body = (await c.req.json()) as Partial<ReturnType<typeof monitor.getConfig>>;
    return c.json({ ok: true, config: monitor.updateConfig(body) });
  });

  // 手动触发一次完整研判（走完整护栏检查，便于验证闸门行为）
  app.post('/api/monitor/sweep', async (c) => {
    try {
      const res = await monitor.runSweepIfDue();
      return c.json({ ok: true, ...res });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 500);
    }
  });

  // 手动触发一次盘中闸门评估（只跑轻量信号，不必然升级）
  app.post('/api/monitor/intraday', async (c) => {
    try {
      const res = await monitor.runIntraday();
      return c.json({ ok: true, ...res });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 500);
    }
  });

  app.get('/api/monitor/ledger', (c) => {
    const entries = monitor.getLedger();
    return c.json({ entries: entries.slice(-100).reverse(), stats: computeLedgerStats(entries) });
  });

  // ---- 全局用量 -----------------------------------------------------------
  // 研判轨迹 + AI 会话的 token 汇总；按本地日切分，供侧栏「个人空间」展示。
  app.get('/api/usage', (c) => {
    const now = new Date();
    const isToday = (iso: string | undefined) => {
      if (!iso) return false;
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return false;
      return (
        d.getFullYear() === now.getFullYear() &&
        d.getMonth() === now.getMonth() &&
        d.getDate() === now.getDate()
      );
    };

    const traceDir = path.join(dataHome, 'traces');
    let runTokens = 0;
    let runs = 0;
    let runTokensToday = 0;
    let runsToday = 0;
    let lastRunAt: string | null = null;
    if (fs.existsSync(traceDir)) {
      for (const file of fs.readdirSync(traceDir)) {
        if (!file.endsWith('.json')) continue;
        try {
          const card = JSON.parse(fs.readFileSync(path.join(traceDir, file), 'utf8')) as DecisionCard;
          const tokens = Number(card.total_tokens) || 0;
          runTokens += tokens;
          runs += 1;
          if (!lastRunAt || card.created_at > lastRunAt) lastRunAt = card.created_at;
          if (isToday(card.created_at)) {
            runTokensToday += tokens;
            runsToday += 1;
          }
        } catch {
          /* 损坏的轨迹不参与统计 */
        }
      }
    }

    const sessions = agentStore.list();
    let chatTokens = 0;
    let chatTokensToday = 0;
    for (const session of sessions) {
      for (const message of agentStore.messages(session.id)) {
        const tokens = Number(message.usage?.total_tokens) || 0;
        chatTokens += tokens;
        if (isToday(message.created_at)) chatTokensToday += tokens;
      }
    }

    return c.json({
      today: {
        tokens: runTokensToday + chatTokensToday,
        runTokens: runTokensToday,
        chatTokens: chatTokensToday,
        runs: runsToday,
      },
      total: { tokens: runTokens + chatTokens, runs, sessions: sessions.length },
      lastRunAt,
    });
  });

  // ---- 历史回测（确定性，零 token）----------------------------------------
  // 对 5 份历史危机档案：在危机当日算一次 CFSI 等级，再分别看 T+5/10/20 日
  // （按日历日近似交易日）的实际等级，判断"是否在期限内进入高压力"。
  // 全部走 cfsi.compute（确定性），不调用 LLM，因此可随时重跑。
  app.get('/api/backtest', async (c) => {
    const manifestPath = path.join(repoRoot, 'data/campaigns/manifest.json');
    if (!fs.existsSync(manifestPath)) return c.json({ cases: [], error: '未找到历史档案清单' });
    const campaigns = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as CampaignMeta[];

    const shift = (iso: string, days: number): string => {
      const d = new Date(iso);
      d.setDate(d.getDate() + days);
      return d.toISOString();
    };
    const rank: Record<string, number> = { low: 0, medium: 1, high: 2, critical: 3 };

    const cases = [];
    for (const camp of campaigns) {
      const asOf = camp.as_of;
      let baseline: { level: string; cfsi: number } | null = null;
      try {
        const res = await kernel.request<{ level?: string; cfsi?: number }>(
          'cfsi.compute',
          { as_of: asOf },
          30000,
        );
        if (res?.level) baseline = { level: res.level, cfsi: Number(res.cfsi ?? 0) };
      } catch {
        baseline = null;
      }
      if (!baseline) {
        cases.push({ campaign_id: camp.id, title: camp.title, as_of: asOf, available: false });
        continue;
      }

      const horizons: Array<{
        h: number;
        dayOffset: number;
        level: string | null;
        reachedHigh: boolean | null;
      }> = [];
      for (const [h, offset] of [
        [5, 7],
        [10, 14],
        [20, 28],
      ] as const) {
        try {
          const res = await kernel.request<{ level?: string }>(
            'cfsi.compute',
            { as_of: shift(asOf, offset) },
            30000,
          );
          const level = res?.level ?? null;
          horizons.push({ h, dayOffset: offset, level, reachedHigh: level ? rank[level] >= 2 : null });
        } catch {
          horizons.push({ h, dayOffset: offset, level: null, reachedHigh: null });
        }
      }

      cases.push({
        campaign_id: camp.id,
        title: camp.title,
        as_of: asOf,
        available: true,
        baseline,
        horizons,
        /** 当日判定为 high+ 且 20 日内确实进入高压 → 有效预警 */
        hit: rank[baseline.level] >= 2 && horizons.some((x) => x.reachedHigh === true),
      });
    }

    const scored = cases.filter((x) => 'baseline' in x && x.available) as Array<{
      baseline: { level: string };
      hit: boolean;
      horizons: Array<{ reachedHigh: boolean | null }>;
    }>;
    const predictedHigh = scored.filter((x) => rank[x.baseline.level] >= 2).length;
    const hits = scored.filter((x) => x.hit).length;
    return c.json({
      cases,
      summary: {
        total: cases.length,
        available: scored.length,
        predicted_high: predictedHigh,
        hits,
        hit_rate: predictedHigh > 0 ? Number((hits / predictedHigh).toFixed(3)) : null,
        note:
          '回测仅评估确定性压力指数的定级能力，不包含 LLM 判断；期限按日历日近似交易日，' +
          '样本量等于档案数（5），不足以做显著性检验。',
      },
    });
  });

  // ---- 上传映射向导 -------------------------------------------------------
  // 两段式：先 preview（只清洗，不落库），让用户确认/纠正列名映射，再 commit。
  // 自动映射对同义词、缩写、双语表头的命中率有限；没有纠正机制时
  // 用户只能改源文件重传。
  const uploadCache = new Map<string, string>();

  app.post('/api/upload/preview', async (c) => {
    const formData = await c.req.formData();
    const file = formData.get('file');
    if (!file || !(file instanceof File)) return c.json({ error: '未检测到上传文件' }, 400);
    if (file.size > MAX_UPLOAD_BYTES) return c.json({ error: '文件超过 50MB 上限' }, 413);
    const buf = Buffer.from(await file.arrayBuffer());
    const inboxDir = path.join(dataHome, 'inbox');
    fs.mkdirSync(inboxDir, { recursive: true });
    const savedPath = path.join(inboxDir, `${Date.now()}_${safeUploadName(file.name)}`);
    fs.writeFileSync(savedPath, buf);
    try {
      const res = await collector.request<{
        accepted?: Array<{
          file: string;
          series_id: string;
          rows: number;
          release_time_rule: string;
          intermediate_path?: string;
          mapping_basis?: string;
        }>;
        rejected?: Array<{ file?: string; reason: string }>;
      }>('inbox.ingest', { path: savedPath, as_of: c.req.query('as_of') || undefined }, 120000);
      uploadCache.set(savedPath, file.name);
      return c.json({
        ok: true,
        upload_id: savedPath,
        file_name: file.name,
        accepted: res?.accepted ?? [],
        rejected: res?.rejected ?? [],
      });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 500);
    }
  });

  app.post('/api/upload/commit', async (c) => {
    const body = (await c.req.json()) as {
      upload_id?: string;
      overrides?: Record<string, string>;
      as_of?: string;
    };
    if (!body.upload_id || !uploadCache.has(body.upload_id)) {
      return c.json({ ok: false, error: '上传会话已失效，请重新选择文件' }, 400);
    }
    try {
      // 带纠正映射重新清洗，再逐个中间文件落库。
      const res = await collector.request<{
        batch_id?: string;
        accepted?: Array<{ series_id: string; rows: number; intermediate_path?: string }>;
        rejected?: Array<{ reason: string }>;
      }>(
        'inbox.ingest',
        { path: body.upload_id, as_of: body.as_of, overrides: body.overrides ?? {} },
        180000,
      );

      const persisted: Array<{ series_id: string; db_rows: number }> = [];
      const failures: Array<{ series_id: string; reason: string }> = [];
      for (const item of res?.accepted ?? []) {
        if (!item.intermediate_path) {
          failures.push({ series_id: item.series_id, reason: '未返回中间文件路径' });
          continue;
        }
        try {
          const out = await pipeline.ingestFile({
            source: `upload:${uploadCache.get(body.upload_id)}`,
            filePath: item.intermediate_path,
            idempotencyKey: `commit_${res?.batch_id ?? Date.now()}_${item.series_id}`,
            timeoutMs: 180000,
          });
          persisted.push({ series_id: item.series_id, db_rows: out.rows });
        } catch (err) {
          failures.push({
            series_id: item.series_id,
            reason: err instanceof Error ? err.message : String(err),
          });
        }
      }
      uploadCache.delete(body.upload_id);
      return c.json({
        ok: persisted.length > 0,
        persisted,
        failures,
        rejected: res?.rejected ?? [],
        rows: persisted.reduce((s, p) => s + p.db_rows, 0),
      });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 500);
    }
  });

  /** 已知序列清单，供映射向导的下拉框使用。 */
  app.get('/api/series/catalog', async (c) => {
    try {
      const res = await kernel.request<{ columns?: string[]; rows?: unknown[][] }>('db.query', {
        view: 'series_catalog',
        as_of: '9999-12-31',
        limit: 500,
      });
      return c.json({ series: zipRows(res?.columns, res?.rows) });
    } catch (err) {
      return c.json({ series: [], error: err instanceof Error ? err.message : String(err) });
    }
  });

  // ---- 告警配置 -----------------------------------------------------------
  app.get('/api/notify/config', (c) => c.json(notifyConfig));

  app.put('/api/notify/config', async (c) => {
    const body = (await c.req.json()) as Partial<NotifyConfig>;
    notifyConfig = { ...notifyConfig, ...body };
    writeJsonState(notifyConfigFile, notifyConfig);
    return c.json({ ok: true, config: notifyConfig });
  });

  // 发送一条测试告警，验证 webhook 配置（明确标注为测试，避免误判为真实风险）
  app.post('/api/notify/test', async (c) => {
    const res = await dispatchAlert({
      message: {
        title: '【测试】CBR-MAW 通知连通性验证',
        body: '这是一条测试消息，不代表任何真实风险判断。',
        runId: 'test',
        level: 'high',
      },
      config: notifyConfig,
      nativeSender: desktopNotifier ? (msg) => desktopNotifier(msg) : undefined,
    });
    return c.json({ ok: res.errors.length === 0, ...res });
  });

  // ---- 标注与审计链 -------------------------------------------------------
  app.get('/api/investigations/:id/annotations', async (c) => {
    const runId = c.req.param('id');
    try {
      return c.json({
        annotations: await annotations.list(runId),
        reviews: await annotations.listReviews(runId),
      });
    } catch (err) {
      return c.json({
        annotations: [],
        reviews: [],
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.post('/api/investigations/:id/annotations', async (c) => {
    const runId = c.req.param('id');
    const body = (await c.req.json()) as {
      target?: 'card' | 'role' | 'evidence';
      target_id?: string;
      text?: string;
      author?: string;
    };
    if (!body.text?.trim()) return c.json({ error: '标注内容不能为空' }, 400);
    try {
      const ann = await annotations.add({
        runId,
        target: body.target ?? 'card',
        targetId: body.target_id ?? runId,
        text: body.text,
        author: body.author,
      });
      return c.json({ ok: true, annotation: ann });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 500);
    }
  });

  app.post('/api/investigations/:id/review', async (c) => {
    const runId = c.req.param('id');
    const body = (await c.req.json()) as {
      decision?: 'approved' | 'rejected' | 'overridden';
      comment?: string;
      reviewer?: string;
    };
    if (!body.decision) return c.json({ error: '缺少 decision' }, 400);
    try {
      // 审计链：记录人工复核结论，但不改写系统结论（决策卡保持不变）。
      const review = await annotations.addReview({
        runId,
        decision: body.decision,
        comment: body.comment,
        reviewer: body.reviewer,
      });
      // 同步 hitl_status 供界面展示（不改风险等级与行动）。
      const p = path.join(dataHome, 'traces', `${runId}.json`);
      if (fs.existsSync(p)) {
        const card = JSON.parse(fs.readFileSync(p, 'utf8')) as DecisionCard;
        card.hitl_status = body.decision;
        fs.writeFileSync(p, JSON.stringify(card, null, 2), 'utf8');
      }
      return c.json({ ok: true, review });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 500);
    }
  });

  // ---- 自包含案卷 ---------------------------------------------------------
  app.get('/api/investigations/:id/case-file', async (c) => {
    const runId = c.req.param('id');
    const p = path.join(dataHome, 'traces', `${runId}.json`);
    if (!fs.existsSync(p)) return c.text('未找到研判记录', 404);
    try {
      const card = JSON.parse(fs.readFileSync(p, 'utf8')) as DecisionCard;
      const file = await buildCaseFile({
        kernel,
        card,
        annotations: await annotations.list(runId),
        reviews: await annotations.listReviews(runId),
        contractVersion: CONTRACT_VERSION,
      });
      return c.body(JSON.stringify(file, null, 2), 200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="${runId}.case.json"`,
      });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 500);
    }
  });

  app.post('/api/case-file/verify', async (c) => {
    const body = (await c.req.json()) as { file?: unknown };
    const file = body.file as { integrity?: { digest?: string } } | undefined;
    if (!file?.integrity?.digest) return c.json({ ok: false, error: '案卷缺少 integrity 字段' }, 400);
    const { integrity, ...rest } = file as Record<string, unknown> & { integrity: { digest: string } };
    const { digestCaseFile } = await import('@cbr-maw/core');
    const digest = digestCaseFile(rest as Parameters<typeof digestCaseFile>[0]);
    return c.json({ ok: digest === integrity.digest, expected: integrity.digest, actual: digest });
  });

  // ---- Data Steward -------------------------------------------------------
  app.get('/api/steward', (c) => {
    let audit: Array<Record<string, unknown>> = [];
    try {
      audit = fs
        .readFileSync(stewardAuditFile, 'utf8')
        .split('\n')
        .filter(Boolean)
        .slice(-100)
        .map((line) => JSON.parse(line) as Record<string, unknown>);
    } catch {
      audit = [];
    }
    return c.json({
      config: stewardConfig,
      state: { running: stewardRunning, last_run_at: stewardLastRunAt, last_results: stewardLastResults },
      audit,
    });
  });

  app.put('/api/steward', async (c) => {
    const body = (await c.req.json()) as Partial<StewardConfig>;
    stewardConfig = {
      ...stewardConfig,
      ...(typeof body.enabled === 'boolean' ? { enabled: body.enabled } : {}),
      ...(typeof body.intervalMinutes === 'number'
        ? { intervalMinutes: Math.min(Math.max(body.intervalMinutes, 5), 24 * 60) }
        : {}),
      ...(typeof body.probeTimeoutS === 'number'
        ? { probeTimeoutS: Math.min(Math.max(body.probeTimeoutS, 3), 60) }
        : {}),
      ...(Array.isArray(body.allowlist) ? { allowlist: body.allowlist.map(String) } : {}),
      ...(typeof body.autoCollect === 'boolean' ? { autoCollect: body.autoCollect } : {}),
      ...(typeof body.maxCollectPerRun === 'number'
        ? { maxCollectPerRun: Math.min(Math.max(body.maxCollectPerRun, 1), 20) }
        : {}),
    };
    writeJsonState(stewardConfigFile, stewardConfig);
    stewardAudit({ ts: new Date().toISOString(), trigger: 'config', config: stewardConfig });
    return c.json({ ok: true, config: stewardConfig });
  });

  app.post('/api/steward/run', async (c) => {
    const res = await runStewardOnce('manual');
    return c.json({
      ok: true,
      ...res,
      state: { last_run_at: stewardLastRunAt, last_results: stewardLastResults },
    });
  });

  app.get('/api/diagnostics', (c) => {
    return c.json({
      kernel_ready: kernel.isReady,
      collector_ready: collector.isReady,
      kernel_logs: kernel.stderrLogs.slice(-30),
      collector_logs: collector.stderrLogs.slice(-30),
      data_home: dataHome,
    });
  });

  // 早间巡检定时器（每分钟检查，仅在到点且当日未跑时执行）
  monitor.start();

  // 启动后延迟体检一次，避免与内核/采集器冷启动抢资源。
  const stewardBoot = setTimeout(() => void runStewardOnce('startup'), 8000);
  stewardBoot.unref?.();

  const shutdown = async () => {
    clearInterval(stewardTimer);
    clearTimeout(stewardBoot);
    monitor.stop();
    await Promise.allSettled([kernel.shutdown(), collector.shutdown()]);
  };

  return { app, kernel, collector, shutdown };
}
