import type React from 'react';
import { Badge, type Tone } from './ui/feedback.js';

/**
 * 设计系统出口。
 *
 * 结构：ui/* 是 shadcn 结构的通用基元；本文件只保留产品领域语义。
 * 业务页一律从这里导入，不直接引用 ui/* 或 radix，保证只有一套组件词汇。
 */

export * from './ui/containers.js';
export * from './ui/data.js';
export * from './ui/feedback.js';
export * from './ui/form.js';
export * from './ui/navigation.js';
export * from './ui/overlay.js';
export * from './ui/select.js';
export * from './ui/toast.js';

// ---------------------------------------------------------------------------
// 风险等级：全应用唯一口径。
// ---------------------------------------------------------------------------
export type RiskLevel = 'low' | 'medium' | 'high' | 'critical';

// 颜色已由徽标底色表达，文案不再重复颜色词，只保留等级。
export const RISK_META: Record<RiskLevel, { label: string; short: string; tone: Tone }> = {
  low: { label: '低风险', short: '低', tone: 'info' },
  medium: { label: '中度风险', short: '中', tone: 'warn' },
  high: { label: '高风险', short: '高', tone: 'warn' },
  critical: { label: '极高风险', short: '极高', tone: 'danger' },
};

export function riskMeta(level: string | null | undefined) {
  return RISK_META[(level ?? 'medium') as RiskLevel] ?? RISK_META.medium;
}

export const RiskBadge: React.FC<{ level: string | null | undefined; className?: string }> = ({
  level,
  className,
}) => {
  const meta = riskMeta(level);
  return (
    <Badge tone={meta.tone} className={className}>
      {meta.label}
    </Badge>
  );
};
