import { type ReactNode, useMemo } from 'react';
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
 * 全站统一的分段选择器封装，保留 React Bits RubberSegment 原版几何与交互，
 * 深色使用原版默认配色，浅色将未选中轨道同步为系统中性灰底色（#eaeef2）。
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
    <RubberSegment
      aria-label={ariaLabel}
      items={items}
      value={value}
      onChange={handleChange}
      size={size}
      equalSlots={equalSlots}
      draggable={draggable}
      disabled={disabled}
      trackColor={isDark ? '#27272a' : '#eaeef2'}
      thumbColor={isDark ? '#fafafa' : '#ffffff'}
      textColor={isDark ? '#fafafa' : '#424a53'}
      activeTextColor={isDark ? '#18181b' : '#1f2328'}
      className={className ? `shrink-0 ${className}` : 'shrink-0'}
    />
  );
}
