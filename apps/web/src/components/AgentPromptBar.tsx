import { useUiStore } from '../store/ui';
import PromptBar, { type PromptBarProps } from './PromptBar';

export type AgentPromptBarProps = Omit<PromptBarProps, 'background' | 'color' | 'menuBackground'>;

/**
 * AI 工作台输入栏封装，保留 React Bits PromptBar 原版样式与交互，
 * 仅将宽度拉齐至对话主栏（760px）；深色使用原版默认配色，浅色同步为系统中性灰底色（#eaeef2）。
 */
export function AgentPromptBar({ width = 760, className, ...rest }: AgentPromptBarProps) {
  const isDark = useUiStore((s) => s.theme === 'dark');

  return (
    <PromptBar
      {...rest}
      width={width}
      background={isDark ? '#27272a' : '#eaeef2'}
      color={isDark ? '#f5f5f5' : '#1f2328'}
      menuBackground={isDark ? '#323236' : '#f6f8fa'}
      className={className ? `w-full ${className}` : 'w-full'}
    />
  );
}
