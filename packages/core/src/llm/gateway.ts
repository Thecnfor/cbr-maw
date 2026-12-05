import type { LanguageModel } from 'ai';
import { wrapLanguageModel } from 'ai';
import { dsmlToolCallMiddleware } from './dsml-middleware.js';
import type { ModelSlot, SlotRouter } from './slot-router.js';

/**
 * 统一的网关模型入口。
 *
 * 目的：把「是否需要 DSML 兼容」收敛到一处，业务层只拿 LanguageModel。
 * 默认不挂中间件（实测内网网关原生 tool_calls 正常），
 * 设置 `CBR_DSML_MIDDLEWARE=1` 才启用，保证标准官方接口零额外损耗。
 */
export function dsmlEnabled(): boolean {
  return process.env.CBR_DSML_MIDDLEWARE === '1';
}

export async function createGatewayModel(router: SlotRouter, slot: ModelSlot): Promise<LanguageModel> {
  const { model } = await router.resolveLanguageModel(slot);
  if (!dsmlEnabled()) return model;
  return wrapLanguageModel({
    model: model as Parameters<typeof wrapLanguageModel>[0]['model'],
    middleware: dsmlToolCallMiddleware,
  });
}
