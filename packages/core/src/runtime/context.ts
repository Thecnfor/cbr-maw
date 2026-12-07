import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DecisionCard, NotifyConfig } from '@cbr-maw/contracts';
import { AciGate } from '../aci/gate.js';
import { AgentRunManager } from '../agent/run-manager.js';
import { AgentStore } from '../agent/session-store.js';
import { InvestigationOrchestrator } from '../agents/orchestrator.js';
import { AnnotationStore } from '../collab/annotations.js';
import { BrainstormSandbox } from '../collab/brainstorm.js';
import { ProposalInbox } from '../collab/inbox.js';
import { getCbrEnv } from '../config/env.js';
import { ensureDataLayout } from '../config/paths.js';
import { TrajectoryRecorder } from '../evaluation/trajectory.js';
import type { ExperimentReport } from '../experiments/runner.js';
import { computeHarnessFingerprint } from '../harness/fingerprint.js';
import { ThreadStore } from '../harness/thread-store.js';
import { DataPipeline } from '../ingest/pipeline.js';
import { createDecisionPort, type DecisionPort } from '../llm/decision-port.js';
import { type LlmRegistryState, mergeRegistryWithBuiltins } from '../llm/provider-registry.js';
import { SlotRouter } from '../llm/slot-router.js';
import { DEFAULT_NOTIFY_CONFIG, dispatchAlert } from '../monitor/notify.js';
import { MonitorService } from '../monitor/service.js';
import { StewardService } from '../monitor/steward.js';
import { FileSecretStore, type SecretStore } from '../secrets/secret-store.js';
import { SidecarSupervisor } from '../sidecar/supervisor.js';
import { CollectorClient, KernelClient } from '../sidecar/typed-client.js';

export interface OsintBundleResult {
  status: 'ok' | 'need_login' | 'restricted' | 'blocked_navigation' | 'timeout' | 'error';
  final_url?: string;
  http_status?: number;
  raw_body_path?: string;
  raw_sha256?: string;
  xhr_json_path?: string | null;
  reason?: string;
}

export interface OsintBridge {
  capturePage(
    url: string,
    opts?: { timeoutMs?: number; maxChars?: number },
  ): Promise<{
    url: string;
    title: string;
    text: string;
    need_login: boolean;
  }>;
  captureXhr(
    url: string,
    opts?: { timeoutMs?: number },
  ): Promise<{
    url: string;
    responses: Array<{ url: string; json: unknown }>;
  }>;
  sessionFetch?(input: {
    request_id: string;
    url: string;
    headers?: Record<string, string>;
    timeout_ms?: number;
    spool_dir: string;
  }): Promise<OsintBundleResult>;
  renderBundle?(input: {
    request_id: string;
    url: string;
    timeout_ms?: number;
    capture_xhr?: boolean;
    spool_dir: string;
  }): Promise<OsintBundleResult>;
  openLogin(url: string, timeoutMs?: number): Promise<void>;
}

export interface CoreRuntimeOptions {
  repoRoot: string;
  dataHome: string;
  secretStore?: SecretStore;
  osint?: OsintBridge;
  desktopNotifier?: (msg: { title?: string; body?: string }) => void;
}

export interface MonitorEventEntry {
  title: string;
  body: string;
  runId: string;
  level: string;
  ts: string;
}

export interface CoreRuntime {
  repoRoot: string;
  dataHome: string;
  secrets: SecretStore;
  osint?: OsintBridge;
  desktopNotifier?: (msg: { title?: string; body?: string }) => void;
  kernel: KernelClient;
  collector: CollectorClient;
  slotRouter: SlotRouter;
  decisionPort: DecisionPort;
  orchestrator: InvestigationOrchestrator;
  monitor: MonitorService;
  steward: StewardService;
  pipeline: DataPipeline;
  annotations: AnnotationStore;
  brainstorm: BrainstormSandbox;
  inbox: ProposalInbox;
  threads: ThreadStore;
  sessions: AgentStore;
  trajectory: TrajectoryRecorder;
  runManager: AgentRunManager;
  aciGate: AciGate;
  a2uiIdempotency: Set<string>;
  experimentStore: Map<string, ExperimentReport>;
  monitorEvents: MonitorEventEntry[];
  getNotifyConfig(): NotifyConfig;
  updateNotifyConfig(patch: Partial<NotifyConfig>): NotifyConfig;
  testNotify(): Promise<{ ok: boolean; errors: string[]; skippedReason?: string }>;
  shutdown(): Promise<void>;
}

function readJsonState<T>(filePath: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

function writeJsonState(filePath: string, value: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

export function createCoreRuntime(opts: CoreRuntimeOptions): CoreRuntime {
  const { repoRoot, dataHome } = opts;
  ensureDataLayout(dataHome);

  const secrets = opts.secretStore ?? new FileSecretStore(dataHome);
  const workspace = path.join(dataHome, 'workspaces', 'default.duckdb');
  fs.mkdirSync(path.dirname(workspace), { recursive: true });
  const demoDb = path.join(repoRoot, 'data', 'demo', 'demo.duckdb');
  if (!fs.existsSync(workspace) && fs.existsSync(demoDb)) {
    fs.copyFileSync(demoDb, workspace);
    const demoMem = `${demoDb}.memory`;
    const wsMem = `${workspace}.memory`;
    if (fs.existsSync(demoMem) && !fs.existsSync(wsMem)) {
      fs.cpSync(demoMem, wsMem, { recursive: true });
    }
  }
  const localModelDir = path.join(repoRoot, 'data', 'models', 'bge-small-zh-v1.5');
  const wsModelLink = path.join(`${workspace}.memory`, 'models', 'bge-small-zh-v1.5');
  if (fs.existsSync(localModelDir) && !fs.existsSync(wsModelLink)) {
    fs.mkdirSync(path.dirname(wsModelLink), { recursive: true });
    try {
      fs.symlinkSync(localModelDir, wsModelLink, 'dir');
    } catch {
      /* ignore if already exists */
    }
  }

  const env = getCbrEnv();
  const ipcAuthToken = crypto.randomBytes(32).toString('hex');
  const ext = process.platform === 'win32' ? '.exe' : '';
  const kernelArgs = ['--workspace', workspace, '--data-home', dataHome, '--resource-home', repoRoot];
  if (env.CBR_MODEL_DIR) {
    kernelArgs.push('--model-dir', env.CBR_MODEL_DIR);
  }
  const kernelSupervisor = new SidecarSupervisor({
    name: 'kernel',
    binaryPath: path.join(repoRoot, 'build', 'bin', `cbr-kernel${ext}`),
    args: kernelArgs,
    workspace,
    dataHome,
    resourceHome: repoRoot,
    extraInitParams: {
      enable_uds: true,
      ipc_auth_token: ipcAuthToken,
      ...(env.CBR_MODEL_DIR ? { model_dir: env.CBR_MODEL_DIR } : {}),
    },
  });

  const collectorSupervisor = new SidecarSupervisor({
    name: 'collector',
    binaryPath: path.join(repoRoot, 'build', 'bin', `cbr-collector${ext}`),
    args: ['--workspace', workspace, '--data-home', dataHome, '--resource-home', repoRoot],
    workspace,
    dataHome,
    resourceHome: repoRoot,
    extraInitParams: async () => {
      try {
        await kernelSupervisor.ensureStarted();
      } catch {
        // 内核未就绪时不阻塞采集器独立做台账与静态探测
      }
      return kernelSupervisor.rustUdsPath
        ? { rust_uds_path: kernelSupervisor.rustUdsPath, ipc_auth_token: ipcAuthToken }
        : {};
    },
  });

  const kernel = new KernelClient(kernelSupervisor);
  const collector = new CollectorClient(collectorSupervisor);

  const llmConfigFile = path.join(dataHome, 'settings', 'llm.json');
  const initialRegistry = mergeRegistryWithBuiltins(
    readJsonState<Partial<LlmRegistryState> | null>(llmConfigFile, null),
  );
  const slotRouter = new SlotRouter(secrets, initialRegistry, (next) => {
    writeJsonState(llmConfigFile, next);
  });

  const decisionPort = createDecisionPort({
    secrets,
    cacheDir: path.join(dataHome, 'agent', 'cache'),
    tracePath: path.join(dataHome, 'traces', 'jev-decisions.jsonl'),
  });

  const rolesConfig = JSON.parse(fs.readFileSync(path.join(repoRoot, 'configs', 'roles.json'), 'utf8'));
  const aciGate = new AciGate(rolesConfig.roles);
  const promptsDir = path.join(repoRoot, 'configs', 'prompts');
  const trajectory = new TrajectoryRecorder({
    filePath: path.join(dataHome, 'traces', 'trajectory.jsonl'),
  });

  const orchestrator = new InvestigationOrchestrator({
    kernel: kernelSupervisor,
    router: slotRouter,
    decisionPort,
    fingerprint: computeHarnessFingerprint({
      promptsDir: path.join(repoRoot, 'configs', 'prompts'),
      modelSlots: Object.fromEntries(
        Object.entries(initialRegistry.slots ?? {}).map(([k, v]) => [
          k,
          { provider: v.providerId, model: v.modelId },
        ]),
      ),
      jevVersion: env.JEV_MODEL ?? null,
      toolRegistryVersion: '2.0.0',
      pitStrict: true,
    }),
    rolesConfig,
    promptsDir,
    dataHome,
    trajectory,
  });

  const notifyConfigFile = path.join(dataHome, 'monitor', 'notify.json');
  let notifyConfig: NotifyConfig = {
    ...DEFAULT_NOTIFY_CONFIG,
    ...readJsonState<Partial<NotifyConfig>>(notifyConfigFile, {}),
  };
  const monitorEvents: MonitorEventEntry[] = [];

  const monitor = new MonitorService({
    dataHome,
    kernel: kernelSupervisor,
    collector: collectorSupervisor,
    runInvestigation: (asOf) =>
      orchestrator.run({
        asOf,
        flags: {
          mode: 'collaborative',
          enable_mi_memory: true,
          enable_llr_reflection: true,
          enable_hlr_reflection: true,
          weak_evidence: false,
          lock_models: true,
        },
      }),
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
      const res = await kernel.signalCompute({ as_of: asOf });
      return {
        level: typeof res.level === 'string' ? res.level : 'low',
        horizons: (res.horizons as { h5?: number | null; h10?: number | null; h20?: number | null }) ?? {},
      };
    },
    notify: async (payload) => {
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
        nativeSender: opts.desktopNotifier ? (msg) => opts.desktopNotifier?.(msg) : undefined,
      });
      if (result.skippedReason) {
        monitorEvents.push({
          title: '未发送通知',
          body: result.skippedReason,
          runId: payload.runId,
          level: payload.level,
          ts: new Date().toISOString(),
        });
      }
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

  const steward = new StewardService({ dataHome, collector });
  const pipeline = new DataPipeline({
    kernel: kernelSupervisor,
    collector: collectorSupervisor,
    dataHome,
    repoRoot,
  });
  const annotations = new AnnotationStore(kernelSupervisor);
  const inbox = new ProposalInbox({ dataHome });
  const brainstorm = new BrainstormSandbox({ inbox });
  const threads = new ThreadStore(path.join(dataHome, 'agent', 'threads'));
  const sessions = new AgentStore(dataHome);
  const runManager = new AgentRunManager();

  return {
    repoRoot,
    dataHome,
    secrets,
    osint: opts.osint,
    desktopNotifier: opts.desktopNotifier,
    kernel,
    collector,
    slotRouter,
    decisionPort,
    orchestrator,
    monitor,
    steward,
    pipeline,
    annotations,
    brainstorm,
    inbox,
    threads,
    sessions,
    trajectory,
    runManager,
    aciGate,
    a2uiIdempotency: new Set<string>(),
    experimentStore: new Map<string, ExperimentReport>(),
    monitorEvents,
    getNotifyConfig: () => notifyConfig,
    updateNotifyConfig: (patch) => {
      notifyConfig = { ...notifyConfig, ...patch };
      writeJsonState(notifyConfigFile, notifyConfig);
      return notifyConfig;
    },
    testNotify: async () => {
      const res = await dispatchAlert({
        message: {
          title: '【测试】CBR-MAW 通知连通性验证',
          body: '这是一条测试消息，不代表任何真实风险判断。',
          runId: 'test',
          level: 'high',
        },
        config: notifyConfig,
        nativeSender: opts.desktopNotifier ? (msg) => opts.desktopNotifier?.(msg) : undefined,
      });
      return { ok: res.errors.length === 0, ...res };
    },
    async shutdown() {
      steward.stop();
      monitor.stop();
      await Promise.allSettled([kernel.shutdown(), collector.shutdown()]);
    },
  };
}
