import type { Tone } from '@cbr-maw/design-system';

/**
 * 界面状态与枚举标签的唯一来源。
 * 所有面向用户的状态都从这里取中文；未知值一律走中性中文兜底，不把原始枚举或阶段码直接上屏。
 */

export const STAGE_ORDER = ['MI', 'MEMORY', 'R0', 'R1', 'R2', 'R3', 'R4', 'R5'] as const;

export const STAGE_LABEL: Record<string, string> = {
  MI: '时点与信号',
  MEMORY: '记忆召回',
  R0: '独立分析',
  R1: '证据共享',
  R2: '交叉核验',
  R3: '分歧识别',
  R4: '协调处置',
  R5: '交付核验',
  HITL: '人工裁决',
  ERROR: '本轮异常',
};

export const STAGE_SHORT: Record<string, string> = {
  MI: '准备',
  MEMORY: '准备',
  R0: '分析',
  R1: '共享',
  R2: '核验',
  R3: '分歧',
  R4: '处置',
  R5: '交付',
  HITL: '裁决',
  ERROR: '异常',
};

export function stageLabel(stage: string | null | undefined, fallback = '处理中'): string {
  if (!stage) return fallback;
  return STAGE_LABEL[stage] ?? fallback;
}

/** 阶段短标签；未登记阶段返回 null，调用方不渲染芯片，避免出现看不懂的代码。 */
export function stageShort(stage: string | null | undefined): string | null {
  if (!stage) return null;
  return STAGE_SHORT[stage] ?? null;
}

export const MODE_LABEL: Record<string, string> = {
  collaborative: '三主体协同',
  independent: '三主体独立对照',
  single: '单智能体基准',
};

export function modeLabel(mode: string | null | undefined): string {
  if (!mode) return '未知模式';
  return MODE_LABEL[mode] ?? '未知模式';
}

export const ROLE_LABEL: Record<string, string> = {
  regulator: '监管',
  institution: '机构',
  financing: '融资',
  investor: '投资者',
  crossValidator: '交叉核验',
  single: '单主体',
};

export function roleLabel(role: string | null | undefined): string {
  if (!role) return '其他主体';
  return ROLE_LABEL[role] ?? '其他主体';
}

export function roleAssistantLabel(role: string | null | undefined): string {
  if (!role) return '其他主体助手';
  const short = ROLE_LABEL[role];
  return short ? `${short}助手` : '其他主体助手';
}

export const TOPOLOGY_STATUS_LABEL: Record<string, string> = {
  pending: '等待中',
  running: '运行中',
  retrying: '重试中',
  suspended: '已暂停',
  done: '已完成',
  failed: '失败',
  skipped: '已跳过',
};

export function topologyStatusLabel(status: string | null | undefined): string {
  if (!status) return '状态未知';
  return TOPOLOGY_STATUS_LABEL[status] ?? '状态未知';
}

export const CONFLICT_KIND_LABEL: Record<string, string> = {
  fact: '事实分歧',
  directional: '方向分歧',
  preference: '偏好分歧',
  modality_conflict: '模态冲突',
};

export function conflictKindLabel(kind: string | null | undefined): string {
  if (!kind) return '其他分歧';
  return CONFLICT_KIND_LABEL[kind] ?? '其他分歧';
}

export const CONFLICT_KIND_TONE: Record<string, Tone> = {
  fact: 'ok',
  directional: 'warn',
  preference: 'info',
  modality_conflict: 'warn',
};

export const RESOLVED_BY_LABEL: Record<string, string> = {
  tool_recompute: '工具重算',
  evidence_grade: '证据分级',
  hitl: '人工裁决',
  preserved_preference: '永久保留偏好',
  unresolved: '待人工裁决',
};

export function resolvedByLabel(resolvedBy: string | null | undefined): string {
  if (!resolvedBy) return '其他处置';
  return RESOLVED_BY_LABEL[resolvedBy] ?? '其他处置';
}

export const FACTOR_LABEL: Record<string, string> = {
  evidenceCoverage: '证据覆盖',
  semanticPass: '语义核验',
  conflictClear: '冲突清晰',
  subjectAgreement: '主体一致',
  dataCoverage: '数据覆盖',
  judgeAvailable: '语义裁判',
};

export function factorLabel(factor: string | null | undefined): string {
  if (!factor) return '其他因子';
  return FACTOR_LABEL[factor] ?? '其他因子';
}

/** 与 packages/core/src/agents/r2-r5-stages.ts 的 ACTION_ZH 保持一致。 */
export const SUBJECT_ACTION_LABEL: Record<string, string> = {
  In: '介入干预',
  Watch: '密切观察',
  Out: '保持退出',
  Discount: '折价收紧',
  Hedge: '对冲敞口',
  Equilibrium: '均衡定价',
  Buy: '逢低配置',
  Hold: '维持持有',
  Sell: '减仓避险',
};

export function subjectActionLabel(action: string | null | undefined): string {
  if (!action) return '其他动作';
  return SUBJECT_ACTION_LABEL[action] ?? '其他动作';
}

export const HITL_STATUS_LABEL: Record<string, string> = {
  approved: '通过并归档',
  rejected: '驳回',
  overridden: '要求补证',
};

export function hitlStatusLabel(status: string | null | undefined): string {
  if (!status) return '已记录';
  return HITL_STATUS_LABEL[status] ?? '已记录';
}

export const SOURCE_STATE: Record<string, { label: string; tone: Tone }> = {
  reachable: { label: '已获取', tone: 'ok' },
  need_auth: { label: '需授权', tone: 'warn' },
  need_login: { label: '需登录', tone: 'warn' },
  restricted: { label: '访问受限', tone: 'danger' },
  unreachable: { label: '不可达', tone: 'danger' },
  unknown: { label: '未探测', tone: 'neutral' },
};

export function sourceStateMeta(state: string | null | undefined): { label: string; tone: Tone } {
  if (!state) return { label: '状态未知', tone: 'neutral' };
  return SOURCE_STATE[state] ?? { label: '状态未知', tone: 'neutral' };
}

const MODALITY_LABEL: Record<string, string> = {
  numeric: '数值',
  text: '文本',
  table: '表格',
  document: '文档',
  mixed: '混合',
};

export function modalityLabel(modality: string | null | undefined): string {
  if (!modality) return '其他模态';
  return MODALITY_LABEL[modality] ?? '其他模态';
}

const ACCESS_MODE_LABEL: Record<string, string> = {
  publicHttp: '公开接口',
  public: '公开',
  apiKey: '密钥接口',
  login: '登录访问',
  browserSession: '浏览器会话',
  upload: '人工上传',
  t1Public: '公开级',
  t2Authorized: '授权级',
  t3Internal: '内部级',
  t4NotAllowed: '未授权',
};

export function accessModeLabel(access: string | null | undefined): string {
  if (!access) return '其他接入';
  return ACCESS_MODE_LABEL[access] ?? '其他接入';
}

const EMBEDDING_MODE_LABEL: Record<string, string> = {
  fastembed: '向量检索',
  fts_fallback: '全文兜底',
  unknown: '未探测',
};

export function embeddingModeLabel(mode: string | null | undefined): string {
  if (!mode) return '状态未知';
  return EMBEDDING_MODE_LABEL[mode] ?? '状态未知';
}

const WORKSPACE_ROLE_LABEL: Record<string, string> = {
  owner: '所有者',
  admin: '管理员',
  member: '成员',
};

export function workspaceRoleLabel(role: string | null | undefined): string {
  if (!role) return '成员';
  return WORKSPACE_ROLE_LABEL[role] ?? '成员';
}

const CJK_RE = /[\u4e00-\u9fff]/;

/** 更新失败提示：常见英文报错映射成中文人话，未知报错给中文兜底。 */
export function updateErrorHint(raw: string | null | undefined): string {
  const text = (raw ?? '').trim();
  if (!text) return '更新未完成，请稍后重试；仍失败可前往 GitHub Release 手动下载。';
  if (
    /net::ERR|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|ECONNRESET|EAI_AGAIN|fetch failed|network|timeout/i.test(text)
  ) {
    return '网络连接失败，请检查网络后重试。';
  }
  if (/404|not found|no published|latest.*\.yml|cannot find/i.test(text)) {
    return '没有找到可用更新包，请稍后重试，或前往 GitHub Release 手动下载。';
  }
  if (/sha512|checksum|signature|verif/i.test(text)) {
    return '安装包校验未通过，请前往 GitHub Release 手动下载安装。';
  }
  if (/EACCES|EPERM|permission|权限/i.test(text)) {
    return '没有安装写入权限，请前往 GitHub Release 手动下载安装。';
  }
  if (/ENOSPC|disk|space|空间/i.test(text)) {
    return '磁盘空间不足，请清理后重试。';
  }
  if (CJK_RE.test(text)) return text;
  return '更新未完成，请稍后重试；仍失败可前往 GitHub Release 手动下载。';
}

/** 登录失败提示：常见英文报错映射成中文人话，未知报错给中文兜底。 */
export function authErrorHint(raw: string | null | undefined): string {
  const text = (raw ?? '').trim();
  if (!text) return '登录未完成，请重新发起登录。';
  if (
    /fetch failed|network|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|ECONNRESET|EAI_AGAIN|socket|timeout/i.test(text)
  ) {
    return '无法连接统一登录中心，请检查网络后重试。';
  }
  if (
    /invalid_grant|invalid_token|unauthorized|401|403|过期|state 校验失败|回调来源不受信任|缺少 code/i.test(
      text,
    )
  ) {
    return '登录凭证无效或已过期，请重新发起登录。';
  }
  if (CJK_RE.test(text)) return text;
  return '登录未完成，请重新发起登录；仍失败请联系管理员。';
}
