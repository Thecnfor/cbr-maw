import { type RetryProgress, withProgressiveRetry } from '../llm/progressive-retry.js';
import type { ModelSlot } from '../llm/provider-registry.js';

/**
 * 三级韧性 L1 封装：统一使用 `p-retry`（via `progressive-retry.ts`）执行内核调用与 LLM 调用。
 * - 支持重试进度回调（驱动前端拓扑节点 `retrying` 态与重试计数）
 * - 支持非锁模（`lockModels=false`）时在主槽位耗尽后自动降级至备选槽位
 */

export interface ResilientNotify {
  onRetry?: (info: {
    attempt: number;
    maxAttempts: number;
    delayMs: number;
    reason: string;
    slot?: ModelSlot;
  }) => void;
  onFallbackSlot?: (fromSlot: ModelSlot, toSlot: ModelSlot, reason: string) => void;
}

const SLOT_FALLBACK_ORDER: Record<ModelSlot, ModelSlot[]> = {
  long_context_causal: ['reflection', 'strict_tool_call', 'multimodal_fast'],
  strict_tool_call: ['long_context_causal', 'reflection', 'multimodal_fast'],
  multimodal_fast: ['strict_tool_call', 'long_context_causal', 'reflection'],
  reflection: ['long_context_causal', 'strict_tool_call', 'multimodal_fast'],
};

export async function runKernelWithRetry<T>(
  fn: () => Promise<T>,
  opts?: { signal?: AbortSignal; maxAttempts?: number; notify?: ResilientNotify },
): Promise<T> {
  return withProgressiveRetry(() => fn(), {
    signal: opts?.signal,
    policy: {
      maxAttempts: opts?.maxAttempts ?? 3,
      baseDelayMs: 400,
      maxDelayMs: 3_000,
      jitterRatio: 0.25,
    },
    onRetry: (progress: RetryProgress) => {
      opts?.notify?.onRetry?.(progress);
    },
  });
}

export async function runLlmWithSlotFallback<T>(
  primarySlot: ModelSlot,
  lockModels: boolean,
  fn: (slot: ModelSlot) => Promise<T>,
  opts?: { signal?: AbortSignal; maxAttempts?: number; notify?: ResilientNotify },
): Promise<{ result: T; usedSlot: ModelSlot }> {
  const candidates: ModelSlot[] = lockModels
    ? [primarySlot]
    : [primarySlot, ...SLOT_FALLBACK_ORDER[primarySlot]];

  let lastError: unknown;
  for (let i = 0; i < candidates.length; i++) {
    const slot = candidates[i];
    try {
      const result = await withProgressiveRetry(() => fn(slot), {
        signal: opts?.signal,
        policy: {
          maxAttempts: opts?.maxAttempts ?? 2,
          baseDelayMs: 600,
          maxDelayMs: 5_000,
          jitterRatio: 0.25,
        },
        onRetry: (progress: RetryProgress) => {
          opts?.notify?.onRetry?.({ ...progress, slot });
        },
      });
      return { result, usedSlot: slot };
    } catch (err) {
      lastError = err;
      if (opts?.signal?.aborted) throw err;
      const nextSlot = candidates[i + 1];
      if (nextSlot) {
        opts?.notify?.onFallbackSlot?.(slot, nextSlot, err instanceof Error ? err.message : String(err));
      }
    }
  }
  throw lastError;
}
