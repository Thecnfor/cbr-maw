import { useUiStore } from '../store/ui';
import GlideSelect, { type GlideSelectOption, type GlideSelectProps } from './GlideSelect';

export type SituationGlideSelectOption = GlideSelectOption;

export interface SituationGlideSelectProps
  extends Omit<
    GlideSelectProps,
    'accentColor' | 'surfaceColor' | 'highlightColor' | 'borderColor' | 'textColor'
  > {}

/**
 * 基于 React Bits GlideSelect 的态势/研判选择器封装，
 * 按 useUiStore 明/暗主题自动绑定 GitHub Primer 中性表面、高亮滑块与描边令牌。
 */
export function SituationGlideSelect({
  size = 'md',
  radius = 10,
  menuWidth = 280,
  ...rest
}: SituationGlideSelectProps) {
  const isDark = useUiStore((s) => s.theme === 'dark');

  return (
    <GlideSelect
      {...rest}
      size={size}
      radius={radius}
      menuWidth={menuWidth}
      accentColor={isDark ? '#58a6ff' : '#0969da'}
      surfaceColor={isDark ? '#111111' : '#f6f8fa'}
      highlightColor={isDark ? '#1f1f1f' : '#eaeef2'}
      borderColor={isDark ? '#2e2e2e' : '#d1d9e0'}
      textColor={isDark ? '#fafafa' : '#1f2328'}
    />
  );
}
