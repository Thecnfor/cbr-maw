import type { AciErr } from '@cbr-maw/contracts';
import type { RolePolicy } from '../agents/gate/permission-gate.js';
import { aciErr } from './envelope.js';

/**
 * ACI 门卫。
 *
 * 三条硬约束：
 * 1. 权限默认拒绝：工具/信息域必须在角色 `tool_permissions` / `info_permissions` 内；
 * 2. PIT 强制：`as_of` / `pit_strict` 只由 Harness 注入，`pit_strict` 下
 *    `max_source_as_of > as_of` 一律拒绝（宁缺勿泄）；
 * 3. 污点传播：一旦上下文读过 `untrusted` 内容，后续向非白名单域
 *    发起 fetch 或 propose 必须升级为人工确认，防止间接提示词注入把本地数据带出。
 */

export interface AciContext {
  sessionId: string;
  roleId: string;
  asOf: string;
  pitStrict: boolean;
  /** 当前上下文是否已被不可信外部内容污染。 */
  tainted: boolean;
  /** 会话工作区绝对路径（`ws://` 的物理根）。 */
  workspaceDir: string;
}

export interface GateDeps {
  roles: Record<string, RolePolicy>;
  /** 允许外部抓取的域名白名单（空表示全部需要人工确认）。 */
  fetchAllowlist?: string[];
}

export class AciGate {
  private readonly allowlist: Set<string>;

  constructor(private readonly deps: GateDeps) {
    this.allowlist = new Set((deps.fetchAllowlist ?? []).map((d) => d.toLowerCase()));
  }

  private policy(roleId: string): RolePolicy | null {
    const normalized = roleId === 'institution' && !this.deps.roles.institution ? 'financing' : roleId;
    return this.deps.roles[normalized] ?? null;
  }

  canInvokeTool(ctx: AciContext, tool: string): AciErr | null {
    if (ctx.roleId === 'single') return null;
    const policy = this.policy(ctx.roleId);
    if (!policy) {
      return aciErr({
        kind: 'E_PERMISSION_DENIED',
        reason: `未知角色 ${ctx.roleId}，按 default_deny 拒绝`,
        hint: '检查 configs/roles.json 是否登记了该角色。',
      });
    }
    if (!policy.tool_permissions.includes(tool)) {
      return aciErr({
        kind: 'E_PERMISSION_DENIED',
        reason: `角色 ${policy.display_name} 无权调用工具 ${tool}`,
        hint: `本角色可用工具：${policy.tool_permissions.join('、')}。请改用其中之一。`,
      });
    }
    return null;
  }

  canAccessInfoDomain(ctx: AciContext, domain: string): AciErr | null {
    if (ctx.roleId === 'single') return null;
    const policy = this.policy(ctx.roleId);
    if (!policy) {
      return aciErr({
        kind: 'E_PERMISSION_DENIED',
        reason: `未知角色 ${ctx.roleId}，按 default_deny 拒绝`,
        hint: '检查 configs/roles.json。',
      });
    }
    const allowed = policy.info_permissions.some((p) => domain === p || domain.startsWith(`${p}.`));
    if (!allowed) {
      return aciErr({
        kind: 'E_PERMISSION_DENIED',
        reason: `角色 ${policy.display_name} 无权访问信息域 ${domain}`,
        hint: `本角色可访问：${policy.info_permissions.join('、')}。`,
      });
    }
    return null;
  }

  /**
   * 角色可见的信息域集合，供 `knowledge.recall` 的域过滤使用。
   * `single` 角色返回 `null`（不做域过滤）；未知角色返回空数组（默认拒绝全部命中）。
   */
  allowedDomains(ctx: AciContext): string[] | null {
    if (ctx.roleId === 'single') return null;
    return this.policy(ctx.roleId)?.info_permissions ?? [];
  }
  /**
   * PIT 校验：`max_source_as_of` 不得晚于会话 `as_of`。
   * 严格模式一律拒绝（含缺失时点）；非严格模式只允许 `available_at <= as_of`。
   */
  checkPit(ctx: AciContext, maxSourceAsOf: string | null | undefined): AciErr | null {
    if (!maxSourceAsOf) {
      if (!ctx.pitStrict) return null;
      return aciErr({
        kind: 'E_PIT_VIOLATION',
        reason: '该资源缺少可用时点，严格时点模式下拒绝使用',
        hint: '请检索带可用时点的材料，或把会话切换到实时研究模式（pit_strict=false）。',
      });
    }
    const limit = ctx.asOf.slice(0, 10);
    const actual = maxSourceAsOf.slice(0, 10);
    if (actual <= limit) return null;
    return aciErr({
      kind: 'E_PIT_VIOLATION',
      reason: `该资源最早可用时点为 ${actual}，晚于会话时点 ${limit}`,
      hint: ctx.pitStrict
        ? '当前是历史回放/论文模式，禁止使用未来信息。请检索该时点之前的材料。'
        : '如需使用实时信息，请把会话切换到实时研究模式（pit_strict=false）。',
    });
  }

  /**
   * 污点传播检查：上下文已污染时，向非白名单域名抓取或提交提案都需要人工确认。
   * 返回需要人工确认的原因；null 表示可直接执行。
   */
  requiresHumanForEgress(ctx: AciContext, target: { url?: string; proposeTarget?: string }): string | null {
    if (!ctx.tainted) return null;
    if (target.url) {
      let host = '';
      try {
        host = new URL(target.url).hostname.toLowerCase();
      } catch {
        return '当前上下文已读取不可信外部内容，且目标 URL 无法解析，需要人工确认。';
      }
      if (!this.allowlist.has(host)) {
        return `当前上下文已读取不可信外部内容；向非白名单域名 ${host} 发起请求可能泄露本地数据，需要人工确认。`;
      }
    }
    if (target.proposeTarget) {
      return '当前上下文已读取不可信外部内容；提交提案前需要人工确认来源可信。';
    }
    return null;
  }
}

/** 从一行证据里提取可用时点（available_at / max_source_as_of / as_of）。 */
export function sourceAsOf(record: Record<string, unknown>): string | null {
  for (const key of ['max_source_as_of', 'available_at', 'as_of', 'publish_time']) {
    const v = record[key];
    if (typeof v === 'string' && v.length >= 10) return v;
  }
  return null;
}
