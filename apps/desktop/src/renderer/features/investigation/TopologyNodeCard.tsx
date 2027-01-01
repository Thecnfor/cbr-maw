import { cn } from '@cbr-maw/design-system';
import { Handle, type Node, type NodeProps, Position } from '@xyflow/react';
import { ChevronDown, ChevronRight, GitBranch, MessageSquare } from 'lucide-react';
import { motion } from 'motion/react';
import type React from 'react';
import { stageLabel } from '../../lib/labels';
import type { FlowNodeData } from './topologyLayout';

const DOT_STYLE: Record<string, { bg: string; glow?: string; pulse?: boolean }> = {
  running: { bg: 'var(--info-solid)', glow: '0 0 0 3px var(--info-tint)', pulse: true },
  retrying: { bg: 'var(--warn-solid)', glow: '0 0 0 3px var(--warn-tint)', pulse: true },
  suspended: { bg: 'var(--danger-solid)', glow: '0 0 0 3px var(--danger-tint)', pulse: true },
  done: { bg: 'var(--ok-solid)', glow: '0 0 0 2px var(--ok-tint)' },
  failed: { bg: 'var(--danger-solid)' },
  skipped: { bg: 'var(--border-strong)' },
  pending: { bg: 'var(--idle-solid)' },
};

export const TopologyNodeCard: React.FC<NodeProps<Node<FlowNodeData>>> = ({ data }) => {
  const { node, focused, childCount, expanded, onToggleExpand, onAskNode, onBranchNode } = data;
  const isChild = Boolean(node.parent_id);
  const dot = DOT_STYLE[node.status] ?? DOT_STYLE.pending;

  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.96 }}
      animate={{ opacity: node.status === 'skipped' ? 0.65 : 1, scale: 1 }}
      transition={{ duration: 0.18 }}
      className={cn(
        'group relative rounded-lg border bg-[var(--surface-base)] px-3 py-2 shadow-[var(--shadow-e1)] transition-colors duration-[var(--dur-fast)] hover:border-[var(--border-strong)]',
        isChild ? 'w-[152px]' : 'w-[174px]',
        node.status === 'skipped' && 'border-dashed',
        focused
          ? 'border-[var(--focus-ring)] ring-1 ring-[var(--focus-ring)]'
          : node.status === 'running'
            ? 'border-[var(--info-border)]'
            : node.status === 'suspended'
              ? 'border-[var(--danger-border)]'
              : 'border-[var(--border-default)]',
      )}
    >
      <Handle
        type="target"
        position={Position.Left}
        className="!size-1.5 !border-none !bg-[var(--border-strong)]"
      />
      <div className="flex items-center justify-between gap-1.5">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={cn('size-2 shrink-0 rounded-full', dot.pulse && 'animate-pulse')}
            style={{ backgroundColor: dot.bg, boxShadow: dot.glow }}
          />
          <span className="truncate text-meta font-semibold text-[var(--text-primary)]">{node.label}</span>
        </div>

        {childCount > 0 && onToggleExpand ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleExpand(node.id);
            }}
            className="flex shrink-0 items-center gap-0.5 rounded bg-[var(--surface-inset)] px-1.5 py-0.5 text-meta text-[var(--text-secondary)] transition-colors duration-[var(--dur-fast)] hover:bg-[var(--surface-elevated)] hover:text-[var(--text-primary)]"
            title={expanded ? '收起' : '展开'}
          >
            <span>{childCount}</span>
            {expanded ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
          </button>
        ) : null}
      </div>

      <div className="mt-1.5 flex items-center justify-between gap-1">
        <span className="truncate text-meta text-[var(--text-tertiary)]">
          {node.status === 'retrying' && node.retry_attempt
            ? `重试 ${node.retry_attempt} 次`
            : node.subtitle || stageLabel(node.stage, '状态未知')}
        </span>

        {!isChild ? (
          <div className="flex items-center gap-0.5 opacity-0 transition-opacity duration-[var(--dur-fast)] group-hover:opacity-100">
            {onAskNode ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onAskNode(node);
                }}
                className="rounded p-1 text-[var(--text-tertiary)] transition-colors duration-[var(--dur-fast)] hover:bg-[var(--surface-inset)] hover:text-[var(--text-primary)]"
                title="追问"
              >
                <MessageSquare className="size-3" />
              </button>
            ) : null}
            {node.status === 'done' && onBranchNode ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onBranchNode(node);
                }}
                className="rounded p-1 text-[var(--text-tertiary)] transition-colors duration-[var(--dur-fast)] hover:bg-[var(--surface-inset)] hover:text-[var(--text-primary)]"
                title="从此步重跑"
              >
                <GitBranch className="size-3" />
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
      <Handle
        type="source"
        position={Position.Right}
        className="!size-1.5 !border-none !bg-[var(--border-strong)]"
      />
    </motion.div>
  );
};
