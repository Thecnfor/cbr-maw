import { getCbrEnv } from '../config/env.js';
import { describeLlmNetworkError, proxyAwareFetch, withNetworkRetry } from './proxy-fetch.js';

export type LlmProtocol = 'openai-compatible' | 'anthropic' | 'google';

export type ModelSlot = 'long_context_causal' | 'strict_tool_call' | 'multimodal_fast' | 'reflection';

export const MODEL_SLOT_LIST: ReadonlyArray<ModelSlot> = [
  'long_context_causal',
  'strict_tool_call',
  'multimodal_fast',
  'reflection',
];

export interface LlmProviderEntry {
  id: string;
  name: string;
  protocol: LlmProtocol;
  baseUrl: string;
  defaultModel: string;
  models: string[];
  enabled: boolean;
  requiresKey: boolean;
  builtin?: boolean;
  secretKeyName: string;
}

export interface SlotAssignment {
  providerId: string;
  modelId: string;
}

export interface LlmRegistryState {
  activeProviderId: string;
  activeModelId: string;
  lockModels: boolean;
  providers: LlmProviderEntry[];
  slots: Record<ModelSlot, SlotAssignment>;
}

export function providerSecretKey(providerId: string): string {
  if (providerId === 'deepseek') return 'DEEPSEEK_API_KEY';
  return `LLM_KEY_${providerId.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`;
}

export const BUILTIN_PROVIDERS: ReadonlyArray<LlmProviderEntry> = [
  {
    id: 'deepseek',
    name: 'DeepSeek',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    models: ['deepseek-chat', 'deepseek-reasoner'],
    enabled: true,
    requiresKey: true,
    builtin: true,
    secretKeyName: providerSecretKey('deepseek'),
  },
  {
    id: 'openai',
    name: 'OpenAI',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    models: ['gpt-4o', 'gpt-4o-mini', 'o3-mini'],
    enabled: true,
    requiresKey: true,
    builtin: true,
    secretKeyName: providerSecretKey('openai'),
  },
  {
    id: 'anthropic',
    name: 'Anthropic Claude',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-sonnet-4-5',
    models: ['claude-sonnet-4-5', 'claude-opus-4-5', 'claude-haiku-4-5'],
    enabled: true,
    requiresKey: true,
    builtin: true,
    secretKeyName: providerSecretKey('anthropic'),
  },
  {
    id: 'google',
    name: 'Google Gemini',
    protocol: 'google',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-2.5-flash',
    models: ['gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.5-flash-lite'],
    enabled: true,
    requiresKey: true,
    builtin: true,
    secretKeyName: providerSecretKey('google'),
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    protocol: 'openai-compatible',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'deepseek/deepseek-chat-v3-0324',
    models: ['deepseek/deepseek-chat-v3-0324', 'anthropic/claude-sonnet-4', 'openai/gpt-4o'],
    enabled: true,
    requiresKey: true,
    builtin: true,
    secretKeyName: providerSecretKey('openrouter'),
  },
  {
    id: 'qwen',
    name: '通义千问 DashScope',
    protocol: 'openai-compatible',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen-plus',
    models: ['qwen-max', 'qwen-plus', 'qwen-turbo', 'qwq-plus'],
    enabled: true,
    requiresKey: true,
    builtin: true,
    secretKeyName: providerSecretKey('qwen'),
  },
  {
    id: 'glm',
    name: '智谱 GLM',
    protocol: 'openai-compatible',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModel: 'glm-4-plus',
    models: ['glm-4-plus', 'glm-4-air', 'glm-z1-air'],
    enabled: true,
    requiresKey: true,
    builtin: true,
    secretKeyName: providerSecretKey('glm'),
  },
  {
    id: 'ark',
    name: '火山方舟',
    protocol: 'openai-compatible',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    defaultModel: 'doubao-1-5-pro-32k-250115',
    models: ['doubao-1-5-pro-32k-250115', 'deepseek-v3-250324', 'deepseek-r1-250120'],
    enabled: true,
    requiresKey: true,
    builtin: true,
    secretKeyName: providerSecretKey('ark'),
  },
  {
    id: 'moonshot',
    name: 'Kimi Moonshot',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.moonshot.cn/v1',
    defaultModel: 'moonshot-v1-32k',
    models: ['moonshot-v1-8k', 'moonshot-v1-32k', 'moonshot-v1-128k'],
    enabled: true,
    requiresKey: true,
    builtin: true,
    secretKeyName: providerSecretKey('moonshot'),
  },
  {
    id: 'siliconflow',
    name: 'SiliconFlow',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.siliconflow.cn/v1',
    defaultModel: 'deepseek-ai/DeepSeek-V3',
    models: ['deepseek-ai/DeepSeek-V3', 'deepseek-ai/DeepSeek-R1', 'Qwen/Qwen2.5-72B-Instruct'],
    enabled: true,
    requiresKey: true,
    builtin: true,
    secretKeyName: providerSecretKey('siliconflow'),
  },
  {
    id: 'ollama',
    name: 'Ollama 本地',
    protocol: 'openai-compatible',
    baseUrl: 'http://127.0.0.1:11434/v1',
    defaultModel: 'qwen2.5:14b',
    models: ['qwen2.5:14b', 'deepseek-r1:14b', 'llama3.3:latest'],
    enabled: true,
    requiresKey: false,
    builtin: true,
    secretKeyName: providerSecretKey('ollama'),
  },
];

export function normalizeOpenAiBaseUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return 'https://api.deepseek.com/v1';
  if (/\/(v1|v2|v3|v4|openai|compatible-mode\/v1)$/.test(trimmed)) {
    return trimmed;
  }
  return `${trimmed}/v1`;
}

function buildDefaultSlots(providerId: string, modelId: string): Record<ModelSlot, SlotAssignment> {
  return {
    long_context_causal: { providerId, modelId },
    strict_tool_call: { providerId, modelId },
    multimodal_fast: { providerId, modelId },
    reflection: { providerId, modelId },
  };
}

export function defaultLlmRegistryState(): LlmRegistryState {
  const env = getCbrEnv();
  const envBase = env.DEEPSEEK_BASE_URL;
  const envModel = env.DEEPSEEK_MODEL;
  const providers = BUILTIN_PROVIDERS.map((p) => {
    if (p.id !== 'deepseek') return { ...p, models: [...p.models] };
    const defaultModel = envModel || p.defaultModel;
    const models = p.models.includes(defaultModel) ? [...p.models] : [defaultModel, ...p.models];
    return {
      ...p,
      baseUrl: envBase || p.baseUrl,
      defaultModel,
      models,
    };
  });
  const activeModelId = envModel || 'deepseek-chat';
  return {
    activeProviderId: 'deepseek',
    activeModelId,
    lockModels: true,
    providers,
    slots: buildDefaultSlots('deepseek', activeModelId),
  };
}

export function mergeRegistryWithBuiltins(
  saved: Partial<LlmRegistryState> | null | undefined,
): LlmRegistryState {
  const base = defaultLlmRegistryState();
  if (!saved) return base;

  const savedMap = new Map<string, LlmProviderEntry>();
  for (const item of saved.providers ?? []) {
    if (item && typeof item.id === 'string' && item.id.trim()) {
      savedMap.set(item.id, item);
    }
  }

  const mergedBuiltins = base.providers.map((builtin) => {
    const custom = savedMap.get(builtin.id);
    if (!custom) return builtin;
    savedMap.delete(builtin.id);
    const models = Array.from(new Set([...(custom.models ?? []), builtin.defaultModel].filter(Boolean)));
    const defaultModel = custom.defaultModel?.trim() || builtin.defaultModel;
    return {
      ...builtin,
      baseUrl: custom.baseUrl?.trim() || builtin.baseUrl,
      defaultModel,
      models: models.includes(defaultModel) ? models : [defaultModel, ...models],
      enabled: custom.enabled ?? builtin.enabled,
      requiresKey: custom.requiresKey ?? builtin.requiresKey,
      builtin: true,
      secretKeyName: builtin.secretKeyName,
    };
  });

  const customProviders: LlmProviderEntry[] = [];
  for (const extra of savedMap.values()) {
    const models = Array.from(new Set([...(extra.models ?? []), extra.defaultModel].filter(Boolean)));
    const defaultModel = extra.defaultModel?.trim() || models[0] || 'gpt-4o-mini';
    customProviders.push({
      id: extra.id,
      name: extra.name?.trim() || extra.id,
      protocol: extra.protocol ?? 'openai-compatible',
      baseUrl: extra.baseUrl?.trim() || 'https://api.openai.com/v1',
      defaultModel,
      models: models.includes(defaultModel) ? models : [defaultModel, ...models],
      enabled: extra.enabled ?? true,
      requiresKey: extra.requiresKey ?? true,
      builtin: false,
      secretKeyName: extra.secretKeyName || providerSecretKey(extra.id),
    });
  }

  const providers = [...mergedBuiltins, ...customProviders];
  const providerIds = new Set(providers.map((p) => p.id));
  const activeProviderId =
    saved.activeProviderId && providerIds.has(saved.activeProviderId) ? saved.activeProviderId : 'deepseek';
  const activeProvider = providers.find((p) => p.id === activeProviderId) ?? providers[0];
  const activeModelId = saved.activeModelId?.trim() || activeProvider.defaultModel;

  const slots = buildDefaultSlots(activeProviderId, activeModelId);
  if (saved.slots) {
    for (const slot of MODEL_SLOT_LIST) {
      const assigned = saved.slots[slot];
      if (assigned && providerIds.has(assigned.providerId) && assigned.modelId?.trim()) {
        slots[slot] = { providerId: assigned.providerId, modelId: assigned.modelId.trim() };
      }
    }
  }

  return {
    activeProviderId,
    activeModelId,
    lockModels: saved.lockModels ?? true,
    providers,
    slots,
  };
}

export async function fetchRemoteModels(opts: {
  protocol: LlmProtocol;
  baseUrl: string;
  apiKey?: string | null;
}): Promise<{ ok: boolean; models: string[]; error?: string }> {
  const key = opts.apiKey?.trim() ?? '';
  try {
    return await withNetworkRetry(async () => {
      const signal = AbortSignal.timeout(10_000);
      if (opts.protocol === 'anthropic') {
        const url = `${opts.baseUrl.trim().replace(/\/+$/, '')}/models`;
        const res = await proxyAwareFetch(url, {
          headers: {
            'x-api-key': key,
            'anthropic-version': '2023-06-01',
          },
          signal,
        });
        if (!res.ok) {
          return {
            ok: false,
            models: [],
            error:
              res.status === 401 || res.status === 403
                ? '密钥无效或没有访问权限。请检查密钥后重试。'
                : `请求失败（HTTP ${res.status}）`,
          };
        }
        const data = (await res.json()) as { data?: Array<{ id?: string }> };
        const models = Array.from(
          new Set((data.data ?? []).map((m) => m.id).filter((id): id is string => Boolean(id))),
        ).sort();
        return { ok: true, models };
      }

      if (opts.protocol === 'google') {
        const base = opts.baseUrl.trim().replace(/\/+$/, '');
        const url = `${base}/models?key=${encodeURIComponent(key)}`;
        const res = await proxyAwareFetch(url, { signal });
        if (!res.ok) {
          return {
            ok: false,
            models: [],
            error:
              res.status === 401 || res.status === 403
                ? 'Google 密钥无效或没有访问权限。请检查密钥后重试。'
                : `请求失败（HTTP ${res.status}）`,
          };
        }
        const data = (await res.json()) as {
          models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
        };
        const models = Array.from(
          new Set(
            (data.models ?? [])
              .filter(
                (m) =>
                  !m.supportedGenerationMethods || m.supportedGenerationMethods.includes('generateContent'),
              )
              .map((m) => (m.name ?? '').replace(/^models\//, ''))
              .filter(Boolean),
          ),
        ).sort();
        return { ok: true, models };
      }

      const url = `${normalizeOpenAiBaseUrl(opts.baseUrl)}/models`;
      const headers: Record<string, string> = {};
      if (key) headers.Authorization = `Bearer ${key}`;
      const res = await proxyAwareFetch(url, { headers, signal });
      if (!res.ok) {
        return {
          ok: false,
          models: [],
          error:
            res.status === 401 || res.status === 403
              ? '密钥无效或无权访问模型列表'
              : `请求失败（HTTP ${res.status}）`,
        };
      }
      const data = (await res.json()) as { data?: Array<{ id?: string }> };
      const models = Array.from(
        new Set((data.data ?? []).map((m) => m.id).filter((id): id is string => Boolean(id))),
      ).sort();
      return { ok: true, models };
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      models: [],
      error:
        describeLlmNetworkError(err, opts.baseUrl) ??
        (msg.includes('abort') || msg.includes('timeout')
          ? '拉取模型列表超时，请检查网络或地址'
          : `无法连接接口：${msg}`),
    };
  }
}
