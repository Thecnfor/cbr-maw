import fs from 'node:fs';
import path from 'node:path';
import type { Tool } from 'ai';
import { tool } from 'ai';
import { z } from 'zod';
import type { SidecarSupervisor } from '../sidecar/supervisor.js';
import { aciErr } from './envelope.js';
import type { AciContext, AciGate } from './gate.js';

/**
 * 领域计算工具（9 个确定性工具）作为**一级工具**暴露给 ToolLoopAgent。
 *
 * 为什么不是 `compute(tool, params)`（fix.md #1）：
 * - 泛化包装会让每个工具的参数失去原生 JSON Schema 校验与受限解码；
 * - `ai@7` 的 `toolSearch` 会把匹配到的 deferred tool 放进「下一个 step」的
 *   工具定义队列，配合 `prepareStep.activeTools` 即可实现「按需加载完整参数
 *   Schema」，泛化 `compute` 反而多余。
 *
 * 统一在 `execute` 包装器里注入 `as_of` 并过门卫，模型看不到这些字段。
 */

export interface DomainToolMeta {
  name: string;
  description: string;
  riskLevel: 'L0' | 'L1' | 'L2';
}

/** 与 contracts/tools/tools.json 对齐的工具元数据（description 用于 tool_search 排序）。 */
export const DOMAIN_TOOL_META: DomainToolMeta[] = [
  { name: 'risk_measure', description: '年化波动率、VaR/CVaR、最大回撤、压力分位', riskLevel: 'L0' },
  { name: 'systemic_risk', description: 'ΔCoVaR、MES、跨市场溢出指数', riskLevel: 'L0' },
  { name: 'capital_flow', description: '跨境资金净流入 z-score、同步撤离、集中度、AH 溢价', riskLevel: 'L0' },
  { name: 'funding_cost', description: '信用利差代理、融资成本变化、再融资窗口', riskLevel: 'L0' },
  { name: 'scenario', description: '汇率/美股/利差冲击情景映射与压力传导', riskLevel: 'L0' },
  { name: 'forecast', description: '读取共享多模态风险信号并输出统一 Evidence', riskLevel: 'L0' },
  { name: 'knowledge_search', description: '时点过滤的知识库检索，返回可核验引文', riskLevel: 'L0' },
  { name: 'dimension_dispersion', description: '六维压力分极差、主导维度与阶段判读', riskLevel: 'L0' },
  { name: 'capital_linkage', description: '双序列滚动 Kendall tau 联动性与领先性诊断', riskLevel: 'L0' },
];

export const DOMAIN_TOOL_NAMES = DOMAIN_TOOL_META.map((t) => t.name);

export interface DomainToolDeps {
  kernel: SidecarSupervisor;
  gate: AciGate;
}

/** 从 contracts/tools/*.params.schema.json 读取参数 JSON Schema，转成宽松 Zod。 */
function loadParamsSchema(repoRoot: string, toolName: string): Record<string, unknown> | null {
  const file = path.join(repoRoot, 'contracts/tools', `${toolName}.params.schema.json`);
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * 构建 9 个领域工具。
 * 参数使用 `z.record(z.string(), z.unknown())` 透传，真实校验由内核按契约 schema 执行；
 * 这样既保留强类型边界（内核拒绝非法参数），又不把 JSON Schema 复制成 TS 类型。
 */
export function createDomainTools(
  deps: DomainToolDeps,
  ctx: AciContext,
  repoRoot: string,
): Record<string, Tool> {
  const tools: Record<string, Tool> = {};
  for (const meta of DOMAIN_TOOL_META) {
    const schema = loadParamsSchema(repoRoot, meta.name);
    const definition = tool({
      description: `${meta.description}。参数遵循 contracts/tools/${meta.name}.params.schema.json。`,
      inputSchema: z.object({
        params: z.record(z.string(), z.unknown()).describe('工具参数；不要包含 as_of，时点由 Harness 注入'),
      }),
      execute: async ({ params }) => {
        const denied = deps.gate.canInvokeTool(ctx, meta.name);
        if (denied) return denied;
        try {
          const res = (await deps.kernel.request('tools.invoke', {
            tool: meta.name,
            params: { ...params, as_of: ctx.asOf },
            idempotency_key: `${ctx.sessionId}:${meta.name}:${Date.now()}`,
            as_of: ctx.asOf,
          })) as { evidence?: Record<string, unknown> };
          const evidence = res?.evidence ?? {};
          return {
            ok: true,
            handle: `ev://${String(evidence.evidence_id ?? 'unknown')}`,
            as_of: ctx.asOf,
            summary: `${meta.name} 计算完成`,
            preview: evidence,
            provenance: {
              source: meta.name,
              available_at: typeof evidence.as_of === 'string' ? evidence.as_of : ctx.asOf,
            },
          };
        } catch (err) {
          return aciErr({
            kind: 'E_DATA_MISSING',
            reason: `${meta.name} 执行失败：${err instanceof Error ? err.message : String(err)}`,
            hint: '检查序列是否存在（read series://）、时点是否在数据覆盖范围内。',
            retryable: true,
          });
        }
      },
    });
    tools[meta.name] = definition as unknown as Tool;
    void schema;
  }
  return tools;
}

/** `tool_search` 的检索函数：按名字与描述做子串/词元匹配，返回排序后的工具名。 */
export function searchDomainTools(query: string, maxResults = 5): string[] {
  const q = query.toLowerCase();
  const tokens = q.split(/[\s,，、]+/).filter((t) => t.length > 0);
  const scored: Array<{ name: string; score: number }> = [];
  for (const meta of DOMAIN_TOOL_META) {
    const hay = `${meta.name} ${meta.description}`.toLowerCase();
    let score = 0;
    if (hay.includes(q)) score += 10;
    for (const t of tokens) if (hay.includes(t)) score += 2;
    // 名称前缀命中额外加分，避免描述里的泛词把不相关工具顶上来。
    for (const t of tokens) if (meta.name.toLowerCase().startsWith(t)) score += 3;
    if (score > 0) scored.push({ name: meta.name, score });
  }
  scored.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return scored.slice(0, maxResults).map((s) => s.name);
}
