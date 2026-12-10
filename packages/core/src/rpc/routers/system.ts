import { os } from '@orpc/server';
import { z } from 'zod';
import {
  type CoreRuntime,
  computeUsageSummary,
  describeEnvState,
  extractUiFlags,
  fetchRemoteModels,
  getCbrEnv,
  maskSecret,
  providerSecretKey,
  resolveIpcSocketPath,
} from '../../index.js';
import type { CoreRpcContext } from '../router-context.js';

const base = os.$context<CoreRpcContext>();

export function embeddingModeFromStats(
  stats: Record<string, unknown> | null,
): 'fastembed' | 'fts_fallback' | 'unknown' {
  if (stats?.embedding_ready === true) return 'fastembed';
  if (stats?.embedding_ready === false) return 'fts_fallback';
  return 'unknown';
}

const protocolSchema = z.enum(['openai-compatible', 'anthropic', 'google']);
const slotAssignmentSchema = z.object({ providerId: z.string(), modelId: z.string() });

async function buildRegistryResponse(runtime: CoreRuntime) {
  const registry = runtime.slotRouter.getRegistry();
  const providerKeyStatus: Record<string, { configured: boolean; maskedKey: string | null }> = {};
  for (const p of registry.providers) {
    if (!p.requiresKey) {
      providerKeyStatus[p.id] = { configured: true, maskedKey: null };
    } else {
      const k = await runtime.slotRouter.getProviderApiKey(p);
      providerKeyStatus[p.id] = { configured: Boolean(k), maskedKey: maskSecret(k) };
    }
  }
  return { registry, providerKeyStatus };
}

export const systemRouter = base.router({
  health: base.handler(async ({ context }) => ({
    ok: true,
    ts: new Date().toISOString(),
    dataHome: context.runtime.dataHome,
    repoRoot: context.runtime.repoRoot,
  })),
  initStatus: base.handler(async ({ context }) => {
    const registry = context.runtime.slotRouter.getRegistry();
    const active =
      registry.providers.find((p) => p.id === registry.activeProviderId) ?? registry.providers[0];
    const activeKey = active ? await context.runtime.slotRouter.getProviderApiKey(active) : null;
    const llmConfigured = await context.runtime.slotRouter.hasConfiguredProvider();
    const cfg = context.runtime.slotRouter.getConfig();
    let wsInfo: Record<string, unknown> = {};
    let kernelReady = false;
    let memoryStats: Record<string, unknown> | null = null;
    try {
      wsInfo = (await context.runtime.kernel.workspaceInfo()) as Record<string, unknown>;
      kernelReady = true;
      memoryStats = await context.runtime.kernel.memoryStats().catch(() => null);
    } catch {
      kernelReady = false;
    }
    let collectorReady = false;
    try {
      await context.runtime.collector.raw.ensureStarted();
      collectorReady = context.runtime.collector.raw.isReady;
    } catch {
      collectorReady = false;
    }
    return {
      kernel_ready: kernelReady,
      collector_ready: collectorReady,
      llm_configured: llmConfigured,
      llm_masked_key: maskSecret(activeKey),
      llm_provider: cfg.provider,
      llm_model: cfg.model,
      jev_available: Boolean(await context.runtime.secrets.get('TYPESAFE_API_KEY')),
      embedding_mode: embeddingModeFromStats(memoryStats),
      workspace_obs_count: Number(wsInfo.obs_count ?? 0),
      workspace_series_count: Number(wsInfo.series_count ?? 0),
      // 服务端危机目录接入后，由数据源健康状态替换此常量。
      campaigns_ready: false,
    };
  }),
  verifyKey: base
    .input(
      z.object({
        apiKey: z.string().optional(),
        provider: z.string().optional(),
        baseUrl: z.string().optional(),
        model: z.string().optional(),
      }),
    )
    .handler(async ({ input, context }) => {
      if (input.apiKey) await context.runtime.secrets.set('DEEPSEEK_API_KEY', input.apiKey);
      if (input.provider || input.baseUrl || input.model) {
        context.runtime.slotRouter.updateConfig({
          ...(input.provider ? { provider: input.provider } : {}),
          ...(input.baseUrl ? { baseUrl: input.baseUrl } : {}),
          ...(input.model ? { model: input.model } : {}),
        });
      }
      return await context.runtime.slotRouter.testConnection();
    }),
  settingsGet: base.handler(async ({ context }) => {
    const key =
      (await context.runtime.secrets.get('DEEPSEEK_API_KEY')) ??
      (await context.runtime.secrets.get('CBR_API_KEY'));
    const jevKey = await context.runtime.secrets.get('TYPESAFE_API_KEY');
    const cfg = context.runtime.slotRouter.getConfig();
    return {
      provider: cfg.provider,
      baseUrl: cfg.baseUrl,
      model: cfg.model,
      lockModels: cfg.lockModels,
      maskedApiKey: maskSecret(key),
      maskedJevKey: maskSecret(jevKey),
    };
  }),
  settingsUpdate: base
    .input(
      z.object({
        provider: z.string().optional(),
        baseUrl: z.string().optional(),
        model: z.string().optional(),
        lockModels: z.boolean().optional(),
        apiKey: z.string().optional(),
        jevKey: z.string().optional(),
      }),
    )
    .handler(async ({ input, context }) => {
      context.runtime.slotRouter.updateConfig({
        provider: input.provider,
        baseUrl: input.baseUrl,
        model: input.model,
        lockModels: input.lockModels,
      });
      if (input.apiKey && input.apiKey.trim()) {
        await context.runtime.secrets.set('DEEPSEEK_API_KEY', input.apiKey.trim());
      }
      if (input.jevKey && input.jevKey.trim()) {
        await context.runtime.secrets.set('TYPESAFE_API_KEY', input.jevKey.trim());
      }
      return { ok: true };
    }),
  usage: base.handler(({ context }) => computeUsageSummary(context.runtime)),
  a2uiAction: base
    .input(
      z.object({
        action_id: z.string(),
        idempotency_key: z.string(),
        payload: z.record(z.string(), z.unknown()).optional(),
      }),
    )
    .handler(({ input, context }) => {
      if (context.runtime.a2uiIdempotency.has(input.idempotency_key)) {
        return { ok: true, deduplicated: true, action_id: input.action_id };
      }
      context.runtime.a2uiIdempotency.add(input.idempotency_key);
      return {
        ok: true,
        deduplicated: false,
        action_id: input.action_id,
        executed_at: new Date().toISOString(),
      };
    }),
  diagnostics: base.handler(async ({ context }) => {
    const info = await context.runtime.kernel.workspaceInfo().catch((e) => ({ error: String(e) }));
    const sources = await context.runtime.collector.sourcesHealth().catch((e) => ({ error: String(e) }));
    return {
      kernel: info,
      collector: sources,
      kernel_ready: context.runtime.kernel.raw.isReady,
      collector_ready: context.runtime.collector.raw.isReady,
      kernel_logs: context.runtime.kernel.raw.stderrLogs.slice(-30),
      collector_logs: context.runtime.collector.raw.stderrLogs.slice(-30),
      data_home: context.runtime.dataHome,
    };
  }),
  llmRegistryGet: base.handler(async ({ context }) => buildRegistryResponse(context.runtime)),
  llmProviderSave: base
    .input(
      z.object({
        id: z.string().min(1),
        name: z.string().min(1),
        protocol: protocolSchema,
        baseUrl: z.string().min(1),
        defaultModel: z.string().min(1),
        models: z.array(z.string()),
        enabled: z.boolean(),
        requiresKey: z.boolean(),
        builtin: z.boolean().optional(),
        apiKey: z.string().optional(),
        clearKey: z.boolean().optional(),
      }),
    )
    .handler(async ({ input, context }) => {
      const secretKeyName = providerSecretKey(input.id);
      if (input.clearKey) {
        await context.runtime.secrets.delete(secretKeyName);
      } else if (input.apiKey && input.apiKey.trim()) {
        await context.runtime.secrets.set(secretKeyName, input.apiKey.trim());
      }
      context.runtime.slotRouter.upsertProvider({
        id: input.id,
        name: input.name,
        protocol: input.protocol,
        baseUrl: input.baseUrl,
        defaultModel: input.defaultModel,
        models: input.models,
        enabled: input.enabled,
        requiresKey: input.requiresKey,
        builtin: input.builtin,
        secretKeyName,
      });
      return buildRegistryResponse(context.runtime);
    }),
  llmProviderDelete: base
    .input(z.object({ providerId: z.string().min(1) }))
    .handler(async ({ input, context }) => {
      await context.runtime.secrets.delete(providerSecretKey(input.providerId));
      context.runtime.slotRouter.deleteProvider(input.providerId);
      return buildRegistryResponse(context.runtime);
    }),
  llmRoutingSave: base
    .input(
      z.object({
        activeProviderId: z.string().min(1),
        activeModelId: z.string().min(1),
        lockModels: z.boolean(),
        slots: z.object({
          long_context_causal: slotAssignmentSchema,
          strict_tool_call: slotAssignmentSchema,
          multimodal_fast: slotAssignmentSchema,
          reflection: slotAssignmentSchema,
        }),
      }),
    )
    .handler(async ({ input, context }) => {
      context.runtime.slotRouter.updateRouting(input);
      return buildRegistryResponse(context.runtime);
    }),
  llmFetchModels: base
    .input(
      z.object({
        providerId: z.string().optional(),
        protocol: protocolSchema,
        baseUrl: z.string().min(1),
        apiKey: z.string().optional(),
      }),
    )
    .handler(async ({ input, context }) => {
      let apiKey = input.apiKey?.trim() || null;
      if (!apiKey && input.providerId) {
        const provider = context.runtime.slotRouter
          .getRegistry()
          .providers.find((p) => p.id === input.providerId);
        if (provider) {
          apiKey = await context.runtime.slotRouter.getProviderApiKey(provider);
        }
      }
      return fetchRemoteModels({
        protocol: input.protocol,
        baseUrl: input.baseUrl,
        apiKey,
      });
    }),
  llmTestModel: base
    .input(
      z.object({
        providerId: z.string().min(1),
        protocol: protocolSchema,
        baseUrl: z.string().min(1),
        modelId: z.string().min(1),
        apiKey: z.string().optional(),
        requiresKey: z.boolean().optional(),
      }),
    )
    .handler(async ({ input, context }) => context.runtime.slotRouter.testProviderConnection(input)),
  envDiagnostics: base.handler(({ context }) => {
    const env = getCbrEnv();
    return {
      uiFlags: extractUiFlags(env),
      socketPath: resolveIpcSocketPath(context.runtime.dataHome, env),
      ipcEnabled: env.CBR_IPC_SOCKET !== '0',
      vars: describeEnvState(env),
    };
  }),
  uiStateGet: base.handler(({ context }) => {
    return context.uiBridge?.getState() ?? null;
  }),
  uiStateReport: base
    .input(
      z.object({
        space: z.string(),
        title: z.string(),
        asOf: z.string().optional(),
        currentRunId: z.string().nullable().optional(),
        facts: z.array(z.object({ label: z.string(), value: z.string() })).default([]),
        resources: z.array(z.string()).default([]),
        selection: z.unknown().default(null),
      }),
    )
    .handler(({ input, context }) => {
      context.uiBridge?.reportState({
        ...input,
        updatedAt: new Date().toISOString(),
      });
      return { ok: true };
    }),
  uiCommand: base
    .input(
      z.object({
        action: z.enum([
          'navigate',
          'set_as_of',
          'open_welcome',
          'toggle_ai_dock',
          'inspect_run',
          'inspect_evidence',
          'focus_session',
        ]),
        space: z.string().optional(),
        asOf: z.string().optional(),
        runId: z.string().optional(),
        evidenceId: z.string().optional(),
        sessionId: z.string().optional(),
        open: z.boolean().optional(),
      }),
    )
    .handler(async ({ input, context }) => {
      if (getCbrEnv().CBR_AGENT_UI_BRIDGE !== '1') {
        return { ok: false, error: '已通过 CBR_AGENT_UI_BRIDGE=0 禁用外部 Agent 界面控制。' };
      }
      if (!context.uiBridge) {
        return { ok: false, error: '当前运行在无头模式，未挂载桌面 UI 桥接。' };
      }
      return context.uiBridge.dispatchCommand(input);
    }),
});
