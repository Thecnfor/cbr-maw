export interface RiskDisplayMeta {
  short: string;
  label: string;
  badgeVariant: 'green' | 'default' | 'purple' | 'orange' | 'destructive';
}

export function getRiskMeta(level: string | null | undefined): RiskDisplayMeta {
  switch (level) {
    case 'low':
      return { short: '平稳', label: '整体运行平稳', badgeVariant: 'green' };
    case 'medium':
    case 'moderate':
      return { short: '温和', label: '波动温和，保持关注', badgeVariant: 'default' };
    case 'elevated':
    case 'high':
      return { short: '预警', label: '多市场压力明显上升', badgeVariant: 'purple' };
    case 'severe':
    case 'critical':
      return { short: '高危', label: '多个市场明显承压', badgeVariant: 'orange' };
    default:
      return { short: level || '未知', label: '等待评估', badgeVariant: 'default' };
  }
}

export const ROLE_META: Record<
  string,
  { label: string; color: string; bgTint: string; badgeVariant: 'default' | 'green' | 'purple' }
> = {
  regulator: {
    label: '监管方',
    color: 'var(--ds-color-accent)',
    bgTint: 'var(--ds-color-accent-subtle)',
    badgeVariant: 'default',
  },
  institution: {
    label: '机构方',
    color: 'var(--ds-color-badge-green)',
    bgTint: 'var(--ds-color-badge-green-bg)',
    badgeVariant: 'green',
  },
  investor: {
    label: '投资者',
    color: 'var(--ds-color-badge-purple)',
    bgTint: 'var(--ds-color-badge-purple-bg)',
    badgeVariant: 'purple',
  },
  financing: {
    label: '融资方',
    color: 'var(--ds-color-text-secondary)',
    bgTint: 'var(--ds-color-selected-bg)',
    badgeVariant: 'default',
  },
  single: {
    label: '单视角',
    color: 'var(--ds-color-accent)',
    bgTint: 'var(--ds-color-accent-subtle)',
    badgeVariant: 'default',
  },
  crossValidator: {
    label: '交叉核对',
    color: 'var(--ds-color-badge-purple)',
    bgTint: 'var(--ds-color-badge-purple-bg)',
    badgeVariant: 'purple',
  },
};

export const CONFLICT_KIND: Record<string, string> = {
  fact: '事实不一致',
  directional: '判断方向相反',
  preference: '立场侧重不同',
  modality_conflict: '数据与文本矛盾',
};

export const RESOLVED_BY: Record<string, string> = {
  tool_recompute: '通过重算解决',
  evidence_grade: '按证据权重采信',
  hitl: '已由人工确认',
  preserved_preference: '保留各方立场',
  unresolved: '暂未解决',
};

export const FACTOR_LABEL: Record<string, string> = {
  evidenceCoverage: '证据充分度',
  semanticPass: '语义核对通过率',
  conflictClear: '分歧解决程度',
  subjectAgreement: '三方观点一致度',
  dataCoverage: '市场数据完整度',
  judgeAvailable: '交叉裁判可用性',
};

export const VERDICT_META: Record<string, { label: string; badgeVariant: 'green' | 'orange' | 'purple' }> = {
  confirmed: { label: '成立', badgeVariant: 'green' },
  refuted: { label: '不成立', badgeVariant: 'orange' },
  uncertain: { label: '待定', badgeVariant: 'purple' },
};
