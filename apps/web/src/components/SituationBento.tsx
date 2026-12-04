import { type CSSProperties, useMemo } from 'react';
import { useUiStore } from '../store/ui';
import MagicBento, { type MagicBentoItem, type MagicBentoProps } from './MagicBento';

export type SituationBentoItem = MagicBentoItem;

export interface SituationBentoProps
  extends Omit<
    MagicBentoProps,
    'theme' | 'glowColor' | 'enableTilt' | 'enableMagnetism' | 'enableStars' | 'intro'
  > {
  /** 紧凑列表模式：收窄内边距以适配 6 维排行与时间线条目 */
  compact?: boolean;
}

/**
 * 基于 React Bits MagicBento 的态势卡片容器，统一同步明/暗双主题画布与 Primer 边光令牌，
 * 禁用 3D 倾斜与入场平移动效以保持数据排版稳定。
 */
export function SituationBento({
  compact = false,
  radius = 10,
  gap = 12,
  spotlightRadius = 260,
  enableBorderGlow = true,
  enableSpotlight = true,
  clickEffect = true,
  textAutoHide = false,
  autoRows = true,
  style,
  ...rest
}: SituationBentoProps) {
  const isDark = useUiStore((s) => s.theme === 'dark');

  const mergedStyle = useMemo(
    () =>
      ({
        ...(isDark
          ? {
              '--mb-surface': 'var(--ds-color-canvas, #0a0a0a)',
              '--mb-edge': 'var(--ds-color-border-subtle, #1f1f1f)',
              '--mb-highlight': 'rgb(255 255 255 / 5%)',
              '--mb-shadow': 'none',
              '--mb-ink': 'var(--ds-color-heading, #fafafa)',
              '--mb-muted': 'var(--ds-color-text-muted, #8f8f8f)',
              '--mb-focus': 'var(--ds-focus-color, #58a6ff)',
              '--mb-glow-alpha': 0.75,
              '--mb-spot-alpha': 0.055,
            }
          : {
              '--mb-surface': 'var(--ds-color-canvas, #f6f8fa)',
              '--mb-edge': 'var(--ds-color-border-subtle, #d8dee4)',
              '--mb-highlight': 'rgb(255 255 255 / 80%)',
              '--mb-shadow': '0 1px 2px rgb(31 35 40 / 4%)',
              '--mb-ink': 'var(--ds-color-heading, #1f2328)',
              '--mb-muted': 'var(--ds-color-text-muted, #59636e)',
              '--mb-focus': 'var(--ds-focus-color, #0969da)',
              '--mb-glow-alpha': 0.55,
              '--mb-spot-alpha': 0.045,
            }),
        ...(compact ? { '--mb-pad': '9px 12px' } : {}),
        ...style,
      }) as CSSProperties,
    [isDark, compact, style],
  );

  return (
    <MagicBento
      {...rest}
      radius={radius}
      gap={gap}
      autoRows={autoRows}
      theme={isDark ? 'dark' : 'light'}
      glowColor={isDark ? '#58a6ff' : '#0969da'}
      textAutoHide={textAutoHide}
      enableBorderGlow={enableBorderGlow}
      enableSpotlight={enableSpotlight}
      spotlightRadius={spotlightRadius}
      enableStars={false}
      enableTilt={false}
      enableMagnetism={false}
      clickEffect={clickEffect}
      intro={false}
      style={mergedStyle}
    />
  );
}
