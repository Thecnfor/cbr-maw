import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type { LanguageModel } from 'ai';
import { extractJsonMiddleware, generateText, parsePartialJson, streamText, wrapLanguageModel } from 'ai';
import type { SecretStore } from '../secrets/secret-store.js';
import {
  BUILTIN_PROVIDERS,
  defaultLlmRegistryState,
  type LlmProtocol,
  type LlmProviderEntry,
  type LlmRegistryState,
  MODEL_SLOT_LIST,
  type ModelSlot,
  mergeRegistryWithBuiltins,
  normalizeOpenAiBaseUrl,
  providerSecretKey,
  type SlotAssignment,
} from './provider-registry.js';
import { describeLlmNetworkError, proxyAwareFetch, withNetworkRetry } from './proxy-fetch.js';

export type { ModelSlot } from './provider-registry.js';

/**
 * 结构化研判输出的默认 token 上限。
 * 单个主体的 JSON 含 headline / action_rationale / 多条 claims，2000 token 会在
 * 输出结论前截断（表现为“耗尽 token 预算”或“不是合法 JSON”）。
 * 与 configs/roles.json::max_tokens_per_agent 保持一致。
 */
export const DEFAULT_JSON_MAX_TOKENS = 16000;

export interface LlmPreset {
  id: string;
  label: string;
  baseUrl: string;
  defaultModel: string;
}

export const LLM_PRESETS: LlmPreset[] = BUILTIN_PROVIDERS.map((p) => ({
  id: p.id,
  label: p.id === 'deepseek' ? 'DeepSeek（默认推荐）' : p.name,
  baseUrl: p.baseUrl,
  defaultModel: p.defaultModel,
}));

export class LlmFailure extends Error {
  constructor(
    public readonly code:
      | 'missingKey'
      | 'unauthorized'
      | 'timeout'
      | 'rateLimited'
      | 'invalidOutput'
      | 'truncated'
      | 'unavailable',
    message: string,
    public readonly retryable = false,
  ) {
    super(message);
    this.name = 'LlmFailure';
  }
}

export interface SlotRouterConfig {
  provider: string;
  baseUrl: string;
  model: string;
  lockModels: boolean;
  slotOverrides?: Partial<Record<ModelSlot, { baseUrl?: string; model?: string }>>;
}

function isRegistryState(val: SlotRouterConfig | LlmRegistryState): val is LlmRegistryState {
  return 'providers' in val && Array.isArray(val.providers);
}

function registryFromLegacyConfig(cfg: SlotRouterConfig): LlmRegistryState {
  const base = defaultLlmRegistryState();
  const matched = base.providers.find((p) => p.id === cfg.provider);
  const activeProviderId = matched ? matched.id : base.activeProviderId;
  const activeModelId = cfg.model || matched?.defaultModel || base.activeModelId;
  const providers = base.providers.map((p) => {
    if (p.id !== activeProviderId) return p;
    const models = p.models.includes(activeModelId) ? p.models : [activeModelId, ...p.models];
    return {
      ...p,
      baseUrl: cfg.baseUrl || p.baseUrl,
      defaultModel: activeModelId,
      models,
    };
  });
  return {
    activeProviderId,
    activeModelId,
    lockModels: cfg.lockModels,
    providers,
    slots: {
      long_context_causal: { providerId: activeProviderId, modelId: activeModelId },
      strict_tool_call: { providerId: activeProviderId, modelId: activeModelId },
      multimodal_fast: { providerId: activeProviderId, modelId: activeModelId },
      reflection: { providerId: activeProviderId, modelId: activeModelId },
    },
  };
}

export class SlotRouter {
  private registry: LlmRegistryState;

  constructor(
    private readonly secrets: SecretStore,
    configOrRegistry: SlotRouterConfig | LlmRegistryState,
    private readonly onPersist?: (state: LlmRegistryState) => void,
  ) {
    this.registry = isRegistryState(configOrRegistry)
      ? mergeRegistryWithBuiltins(configOrRegistry)
      : registryFromLegacyConfig(configOrRegistry);
  }

  getRegistry(): LlmRegistryState {
    return this.registry;
  }

  setRegistry(next: LlmRegistryState): void {
    this.registry = mergeRegistryWithBuiltins(next);
    this.onPersist?.(this.registry);
  }

  upsertProvider(entry: LlmProviderEntry): LlmRegistryState {
    const idx = this.registry.providers.findIndex((p) => p.id === entry.id);
    const normalizedModels = Array.from(new Set([...entry.models, entry.defaultModel].filter(Boolean)));
    const nextEntry: LlmProviderEntry = {
      ...entry,
      models: normalizedModels,
      secretKeyName: entry.secretKeyName || providerSecretKey(entry.id),
    };
    const providers =
      idx >= 0
        ? this.registry.providers.map((p, i) => (i === idx ? nextEntry : p))
        : [...this.registry.providers, nextEntry];

    const activeModelId =
      this.registry.activeProviderId === nextEntry.id ? nextEntry.defaultModel : this.registry.activeModelId;
    this.registry = mergeRegistryWithBuiltins({
      ...this.registry,
      activeModelId,
      providers,
    });
    this.onPersist?.(this.registry);
    return this.registry;
  }

  deleteProvider(providerId: string): LlmRegistryState {
    const target = this.registry.providers.find((p) => p.id === providerId);
    if (!target || target.builtin) return this.registry;
    const providers = this.registry.providers.filter((p) => p.id !== providerId);
    const fallbackProvider = providers.find((p) => p.id === 'deepseek') ?? providers[0];
    const activeProviderId =
      this.registry.activeProviderId === providerId ? fallbackProvider.id : this.registry.activeProviderId;
    const activeProvider = providers.find((p) => p.id === activeProviderId) ?? fallbackProvider;
    const activeModelId =
      this.registry.activeProviderId === providerId
        ? activeProvider.defaultModel
        : this.registry.activeModelId;

    const slots = { ...this.registry.slots };
    for (const slot of MODEL_SLOT_LIST) {
      if (slots[slot].providerId === providerId) {
        slots[slot] = { providerId: activeProviderId, modelId: activeModelId };
      }
    }

    this.registry = mergeRegistryWithBuiltins({
      ...this.registry,
      activeProviderId,
      activeModelId,
      providers,
      slots,
    });
    this.onPersist?.(this.registry);
    return this.registry;
  }

  updateRouting(patch: {
    activeProviderId: string;
    activeModelId: string;
    lockModels: boolean;
    slots: Record<ModelSlot, SlotAssignment>;
  }): LlmRegistryState {
    this.registry = mergeRegistryWithBuiltins({
      ...this.registry,
      activeProviderId: patch.activeProviderId,
      activeModelId: patch.activeModelId,
      lockModels: patch.lockModels,
      slots: patch.slots,
    });
    this.onPersist?.(this.registry);
    return this.registry;
  }

  updateConfig(next: Partial<SlotRouterConfig>): void {
    const targetId = next.provider ?? this.registry.activeProviderId;
    const target = this.registry.providers.find((p) => p.id === targetId) ?? this.registry.providers[0];
    const nextModel = next.model ?? (next.provider ? target.defaultModel : this.registry.activeModelId);
    const providers = this.registry.providers.map((p) => {
      if (p.id !== target.id) return p;
      const models = p.models.includes(nextModel) ? p.models : [nextModel, ...p.models];
      return {
        ...p,
        baseUrl: next.baseUrl ?? p.baseUrl,
        defaultModel: nextModel,
        models,
      };
    });
    this.registry = mergeRegistryWithBuiltins({
      ...this.registry,
      activeProviderId: target.id,
      activeModelId: nextModel,
      lockModels: next.lockModels ?? this.registry.lockModels,
      providers,
    });
    this.onPersist?.(this.registry);
  }

  getConfig(): SlotRouterConfig {
    const active =
      this.registry.providers.find((p) => p.id === this.registry.activeProviderId) ??
      this.registry.providers[0];
    return {
      provider: active.id,
      baseUrl: active.baseUrl,
      model: this.registry.activeModelId || active.defaultModel,
      lockModels: this.registry.lockModels,
    };
  }

  async getProviderApiKey(provider: LlmProviderEntry): Promise<string | null> {
    const primary = await this.secrets.get(provider.secretKeyName);
    if (primary) return primary;
    if (provider.id === 'deepseek') {
      return await this.secrets.get('CBR_API_KEY');
    }
    return null;
  }

  async hasConfiguredProvider(): Promise<boolean> {
    const active =
      this.registry.providers.find((p) => p.id === this.registry.activeProviderId) ??
      this.registry.providers[0];
    if (!active.requiresKey) return true;
    const key = await this.getProviderApiKey(active);
    if (key) return true;
    for (const p of this.registry.providers) {
      if (!p.enabled) continue;
      if (!p.requiresKey) return true;
      if (await this.getProviderApiKey(p)) return true;
    }
    return false;
  }

  /** 供 ACI / ToolLoopAgent 复用同一套槽位解析与密钥读取。 */
  async resolveLanguageModel(
    slot: ModelSlot,
  ): Promise<{ model: LanguageModel; modelId: string; baseUrl: string }> {
    const { model, modelId, baseUrl } = await this.resolveModel(slot);
    return { model, modelId, baseUrl };
  }

  private buildLanguageModel(opts: { provider: LlmProviderEntry; modelId: string; apiKey: string | null }): {
    model: LanguageModel;
    modelId: string;
    baseUrl: string;
  } {
    const { provider, modelId, apiKey } = opts;
    if (provider.protocol === 'anthropic') {
      const anthropic = createAnthropic({
        apiKey: apiKey ?? '',
        ...(provider.baseUrl ? { baseURL: provider.baseUrl.replace(/\/+$/, '') } : {}),
        fetch: proxyAwareFetch,
      });
      return { model: anthropic(modelId), modelId, baseUrl: provider.baseUrl };
    }
    if (provider.protocol === 'google') {
      const google = createGoogleGenerativeAI({
        apiKey: apiKey ?? '',
        ...(provider.baseUrl ? { baseURL: provider.baseUrl.replace(/\/+$/, '') } : {}),
        fetch: proxyAwareFetch,
      });
      return { model: google(modelId), modelId, baseUrl: provider.baseUrl };
    }
    const normalizedBase = normalizeOpenAiBaseUrl(provider.baseUrl);
    const compat = createOpenAICompatible({
      name: provider.id || 'openai-compatible',
      baseURL: normalizedBase,
      apiKey: apiKey || 'local-no-key',
      fetch: proxyAwareFetch,
    });
    return { model: compat(modelId), modelId, baseUrl: normalizedBase };
  }

  private async resolveModel(slot: ModelSlot) {
    const assignment = this.registry.lockModels
      ? { providerId: this.registry.activeProviderId, modelId: this.registry.activeModelId }
      : (this.registry.slots[slot] ?? {
          providerId: this.registry.activeProviderId,
          modelId: this.registry.activeModelId,
        });

    const provider =
      this.registry.providers.find((p) => p.id === assignment.providerId) ??
      this.registry.providers.find((p) => p.id === this.registry.activeProviderId) ??
      this.registry.providers[0];

    const apiKey = await this.getProviderApiKey(provider);
    if (provider.requiresKey && !apiKey) {
      throw new LlmFailure(
        'missingKey',
        `未配置「${provider.name}」的 API 密钥。去「设置」里的「模型与密钥」填入后重试。`,
      );
    }
    const modelId = assignment.modelId || provider.defaultModel;
    return this.buildLanguageModel({ provider, modelId, apiKey });
  }

  async testProviderConnection(opts?: {
    providerId?: string;
    protocol?: LlmProtocol;
    baseUrl?: string;
    modelId?: string;
    apiKey?: string;
    requiresKey?: boolean;
  }): Promise<{ ok: boolean; latencyMs: number; model: string; providerId: string; error?: string }> {
    const started = Date.now();
    const targetId = opts?.providerId ?? this.registry.activeProviderId;
    const existing = this.registry.providers.find((p) => p.id === targetId);
    const provider: LlmProviderEntry = {
      id: targetId,
      name: existing?.name ?? targetId,
      protocol: opts?.protocol ?? existing?.protocol ?? 'openai-compatible',
      baseUrl: opts?.baseUrl ?? existing?.baseUrl ?? 'https://api.deepseek.com/v1',
      defaultModel: opts?.modelId ?? existing?.defaultModel ?? this.registry.activeModelId,
      models: existing?.models ?? [],
      enabled: true,
      requiresKey: opts?.requiresKey ?? existing?.requiresKey ?? true,
      secretKeyName: existing?.secretKeyName ?? providerSecretKey(targetId),
    };
    const modelId = opts?.modelId?.trim() || provider.defaultModel;
    try {
      const savedKey = await this.getProviderApiKey(provider);
      const apiKey = opts?.apiKey?.trim() || savedKey;
      if (provider.requiresKey && !apiKey) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          model: modelId,
          providerId: provider.id,
          error: `请先输入「${provider.name}」的 API 密钥`,
        };
      }
      const { model } = this.buildLanguageModel({ provider, modelId, apiKey });
      await withNetworkRetry(() =>
        generateText({
          model,
          prompt: '请仅回复 OK',
          maxOutputTokens: 8,
          temperature: 0,
          maxRetries: 0,
        }),
      );
      return { ok: true, latencyMs: Date.now() - started, model: modelId, providerId: provider.id };
    } catch (err) {
      const msg =
        describeLlmNetworkError(err, provider.baseUrl) ?? (err instanceof Error ? err.message : String(err));
      return {
        ok: false,
        latencyMs: Date.now() - started,
        model: modelId,
        providerId: provider.id,
        error: msg,
      };
    }
  }

  async testConnection(): Promise<{ ok: boolean; latencyMs: number; model: string; error?: string }> {
    const res = await this.testProviderConnection({ modelId: this.getConfig().model });
    return { ok: res.ok, latencyMs: res.latencyMs, model: res.model, error: res.error };
  }

  async generateJson(params: { slot: ModelSlot; system: string; user: string; maxTokens?: number }): Promise<{
    json: Record<string, unknown>;
    promptTokens: number;
    completionTokens: number;
    latencyMs: number;
  }> {
    const started = Date.now();
    const { model: rawModel } = await this.resolveModel(params.slot);
    const model = wrapLanguageModel({ model: rawModel as never, middleware: extractJsonMiddleware() });
    try {
      const res = await generateText({
        model,
        system: params.system,
        prompt: params.user,
        temperature: 0,
        maxOutputTokens: params.maxTokens ?? DEFAULT_JSON_MAX_TOKENS,
      });

      if (res.finishReason === 'length' && !res.text.trim()) {
        throw new LlmFailure('truncated', '模型在输出结论前耗尽 token 预算，请在设置中提高单次生成上限。');
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(res.text);
      } catch {
        throw new LlmFailure('invalidOutput', '模型输出不是合法 JSON，已按零 Mock 规范拒收。');
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new LlmFailure('invalidOutput', '模型输出不是 JSON 对象。');
      }
      return {
        json: parsed as Record<string, unknown>,
        promptTokens: res.usage?.inputTokens ?? 0,
        completionTokens: res.usage?.outputTokens ?? 0,
        latencyMs: Date.now() - started,
      };
    } catch (err) {
      if (err instanceof LlmFailure) throw err;
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('401') || msg.includes('403')) {
        throw new LlmFailure('unauthorized', 'API 密钥无效或无权限，请检查密钥设置。');
      }
      if (msg.includes('429')) {
        throw new LlmFailure('rateLimited', '模型接口触发限流，请稍后重试。', true);
      }
      throw new LlmFailure('unavailable', `模型调用失败：${msg}`, true);
    }
  }

  /**
   * 流式结构化生成：最终仍返回完整 JSON，但过程中把自然语言字段
   * （headline / action_rationale / claims[].text）的增量交给调用方。
   * 只向外发字段增量，原始 JSON 不外泄；解析失败与 generateJson 同口径拒收。
   */
  async generateJsonStream(params: {
    slot: ModelSlot;
    system: string;
    user: string;
    maxTokens?: number;
    abortSignal?: AbortSignal;
    onFieldDelta?: (ev: { field: 'headline' | 'rationale' | 'claim'; delta: string }) => void;
  }): Promise<{
    json: Record<string, unknown>;
    promptTokens: number;
    completionTokens: number;
    latencyMs: number;
  }> {
    const started = Date.now();
    const { model: rawModel } = await this.resolveModel(params.slot);
    const model = wrapLanguageModel({ model: rawModel as never, middleware: extractJsonMiddleware() });
    try {
      const res = streamText({
        model,
        system: params.system,
        prompt: params.user,
        temperature: 0,
        maxOutputTokens: params.maxTokens ?? DEFAULT_JSON_MAX_TOKENS,
        abortSignal: params.abortSignal,
      });
      const emitted = new Map<string, number>();
      let buffer = '';
      for await (const chunk of res.textStream) {
        if (params.abortSignal?.aborted) throw new LlmFailure('timeout', '研判已停止。', false);
        buffer += chunk;
        const { value: partial } = await parsePartialJson(buffer);
        if (partial && typeof partial === 'object' && !Array.isArray(partial)) {
          const obj = partial as Record<string, unknown>;
          const emitStr = (id: string, field: 'headline' | 'rationale' | 'claim', val: unknown) => {
            if (typeof val !== 'string') return;
            const prev = emitted.get(id) ?? 0;
            if (val.length > prev) {
              params.onFieldDelta?.({ field, delta: val.slice(prev) });
              emitted.set(id, val.length);
            }
          };
          emitStr('headline:0', 'headline', obj.headline);
          emitStr('action_rationale:0', 'rationale', obj.action_rationale);
          if (Array.isArray(obj.claims)) {
            obj.claims.forEach((c, idx) => {
              if (c && typeof c === 'object') {
                emitStr(`text:${idx}`, 'claim', (c as Record<string, unknown>).text);
              }
            });
          }
        }
      }
      const text = await res.text;
      if (!text.trim()) {
        throw new LlmFailure('truncated', '模型在输出结论前耗尽 token 预算，请在设置中提高单次生成上限。');
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new LlmFailure('invalidOutput', '模型输出不是合法 JSON，已按零 Mock 规范拒收。');
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new LlmFailure('invalidOutput', '模型输出不是 JSON 对象。');
      }
      const usage = await res.usage;
      return {
        json: parsed as Record<string, unknown>,
        promptTokens: usage?.inputTokens ?? 0,
        completionTokens: usage?.outputTokens ?? 0,
        latencyMs: Date.now() - started,
      };
    } catch (err) {
      if (err instanceof LlmFailure) throw err;
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('401') || msg.includes('403')) {
        throw new LlmFailure('unauthorized', 'API 密钥无效或无权限，请检查密钥设置。');
      }
      if (msg.includes('429')) {
        throw new LlmFailure('rateLimited', '模型接口触发限流，请稍后重试。', true);
      }
      throw new LlmFailure('unavailable', `模型调用失败：${msg}`, true);
    }
  }

  async streamChat(params: {
    system: string;
    messages: Array<{ role: 'user' | 'assistant'; content: string }>;
    abortSignal?: AbortSignal;
  }): Promise<ReturnType<typeof streamText>> {
    const { model } = await this.resolveModel('long_context_causal');
    return streamText({
      model,
      system: params.system,
      messages: params.messages,
      temperature: 0.2,
      maxOutputTokens: 2500,
      abortSignal: params.abortSignal,
    });
  }
}
