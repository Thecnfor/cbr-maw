import { type CSSProperties, type ReactNode, useMemo } from 'react';
import { useUiStore } from '../store/ui';
import RubberSegment from './RubberSegment';

export interface SegmentedOption<T extends string> {
  value: T;
  label: ReactNode;
  icon?: ReactNode;
}

export interface SegmentedControlProps<T extends string> {
  ariaLabel: string;
  options: ReadonlyArray<SegmentedOption<T>>;
  value: T;
  onValueChange?: (value: T) => void;
  onChange?: (value: T) => void;
  /** sm: 28px 工具栏高度；md: 36px 顶栏主切换高度 */
  size?: 'sm' | 'md';
  equalSlots?: boolean;
  draggable?: boolean;
  disabled?: boolean;
  className?: string;
}

/**
 * 全站统一的分段选择器封装，基于 React Bits RubberSegment 实现点击弹性拉伸与拖拽切换，
 * 并同步明/暗双主题及键盘焦点环令牌。
 */
export function SegmentedControl<T extends string>({
  ariaLabel,
  options,
  value,
  onValueChange,
  onChange,
  size = 'sm',
  equalSlots = true,
  draggable = true,
  disabled = false,
  className,
}: SegmentedControlProps<T>) {
  const isDark = useUiStore((s) => s.theme === 'dark');

  const vars = useMemo(
    () =>
      ({
        '--rs-edge': isDark ? '#2e2e2e' : '#d8dee4',
        '--rs-thumb-shadow': isDark
          ? 'inset 0 0 0 1px rgb(255 255 255 / 12%)'
          : 'inset 0 0 0 1px rgb(31 35 40 / 10%)',
        '--rs-focus': isDark ? '#58a6ff' : '#0969da',
      }) as CSSProperties,
    [isDark],
  );

  const items = useMemo(
    () =>
      options.map((opt) => ({
        value: opt.value,
        label: opt.label,
        icon: opt.icon,
      })),
    [options],
  );

  const handleChange = (next: string) => {
    const typed = next as T;
    onValueChange?.(typed);
    onChange?.(typed);
  };

  return (
    <div style={vars} className={className ? `inline-flex shrink-0 ${className}` : 'inline-flex shrink-0'}>
      <RubberSegment
        aria-label={ariaLabel}
        items={items}
        value={value}
        onChange={handleChange}
        size={size}
        radius={8}
        inset={3}
        equalSlots={equalSlots}
        draggable={draggable}
        disabled={disabled}
        trackColor={isDark ? '#111111' : '#f6f8fa'}
        thumbColor={isDark ? '#242424' : '#ffffff'}
        textColor={isDark ? '#e4e4e7' : '#1f2328'}
        activeTextColor={isDark ? '#fafafa' : '#1f2328'}
      />
    </div>
  );
}
