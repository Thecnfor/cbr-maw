import type {
  DecisionCard,
  RoleId,
  RunEvent,
  StageSnapshot,
  TopologyEdge,
  TopologyNode,
} from '@cbr-maw/contracts';
import { Button, Collapse } from '@cbr-maw/design-system';
import { Background, Controls, MiniMap, ReactFlow, ReactFlowProvider, useReactFlow } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type React from 'react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { TopologyNodeCard } from './TopologyNodeCard';
import { buildFlowLayout, deriveTopologyFromEvents, synthesizeFallbackTopology } from './topologyLayout';

interface TopologyGraphProps {
  nodes: TopologyNode[];
  edges: TopologyEdge[];
  events: RunEvent[];
  snapshots: StageSnapshot[];
  card: DecisionCard | null;
  isRunning: boolean;
  focusedNode: string;
  onSelectNode: (nodeId: string, role?: RoleId) => void;
  onAskNode?: (node: TopologyNode) => void;
  onBranchNode?: (node: TopologyNode) => void;
}

const NODE_TYPES = { xalertNode: TopologyNodeCard };

const TopologyCanvasInner: React.FC<{
  flowNodes: ReturnType<typeof buildFlowLayout>['flowNodes'];
  flowEdges: ReturnType<typeof buildFlowLayout>['flowEdges'];
  onSelectNode: (nodeId: string, role?: RoleId) => void;
}> = ({ flowNodes, flowEdges, onSelectNode }) => {
  const { fitView } = useReactFlow();

  useEffect(() => {
    if (flowNodes.length === 0) return;
    const id = requestAnimationFrame(() => {
      void fitView({ padding: 0.22, duration: 220 });
    });
    return () => cancelAnimationFrame(id);
  }, [flowNodes.length, fitView]);

  return (
    <ReactFlow
      nodes={flowNodes}
      edges={flowEdges}
      nodeTypes={NODE_TYPES}
      fitView
      fitViewOptions={{ padding: 0.22 }}
      proOptions={{ hideAttribution: true }}
      onNodeClick={(_ev, node) => {
        onSelectNode(node.id, node.data.node.role);
      }}
    >
      <Background gap={16} size={1} color="var(--border-subtle)" />
      <Controls showInteractive={false} />
      <MiniMap
        pannable
        zoomable
        nodeColor={() => 'var(--border-strong)'}
        maskColor="var(--surface-inset)"
        style={{ width: 96, height: 64 }}
      />
    </ReactFlow>
  );
};

/**
 * 动态分层协同拓扑（React Flow + Dagre）：
 * 运行中只呈现真实推送的节点与边（有了才出现），历史案卷回放时从持久化拓扑或快照恢复。
 */
export const TopologyGraph: React.FC<TopologyGraphProps> = ({
  nodes,
  edges,
  events,
  snapshots,
  card,
  isRunning,
  focusedNode,
  onSelectNode,
  onAskNode,
  onBranchNode,
}) => {
  const [collapsed, setCollapsed] = useState(false);
  const [expandedParents, setExpandedParents] = useState<Set<string>>(() => new Set());

  const resolved = useMemo(() => {
    if (nodes.length > 0) return { nodes, edges };
    if (isRunning) return deriveTopologyFromEvents(events, snapshots, isRunning);
    return synthesizeFallbackTopology(card, snapshots);
  }, [nodes, edges, events, isRunning, card, snapshots]);

  const toggleExpand = useCallback((id: string) => {
    setExpandedParents((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const { flowNodes, flowEdges } = useMemo(
    () =>
      buildFlowLayout({
        nodes: resolved.nodes,
        edges: resolved.edges,
        expandedParents,
        focusedNode,
        onToggleExpand: toggleExpand,
        onAskNode,
        onBranchNode,
      }),
    [resolved, expandedParents, focusedNode, onAskNode, onBranchNode, toggleExpand],
  );

  return (
    <div className="overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-base)]">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-3.5 py-2">
        <div className="flex items-center gap-2">
          <span className="text-dense font-semibold text-[var(--text-primary)]">协同流程</span>
          <span className="meta">
            {isRunning
              ? resolved.nodes.length > 0
                ? `进行中 · ${resolved.nodes.length} 步`
                : '等待主助手分派…'
              : resolved.nodes.length > 0
                ? `${resolved.nodes.length} 步 · 点击展开详情`
                : '开始研判后显示流程'}
          </span>
        </div>
        <Button variant="text" size="sm" onClick={() => setCollapsed((v) => !v)}>
          {collapsed ? <ChevronRight className="size-3.5" /> : <ChevronDown className="size-3.5" />}
          {collapsed ? '展开' : '收起'}
        </Button>
      </div>

      <Collapse open={!collapsed}>
        <div className="w-full bg-[var(--surface-inset)]" style={{ height: 260 }}>
          {flowNodes.length > 0 ? (
            <ReactFlowProvider>
              <TopologyCanvasInner flowNodes={flowNodes} flowEdges={flowEdges} onSelectNode={onSelectNode} />
            </ReactFlowProvider>
          ) : (
            <div className="flex h-full items-center justify-center text-meta text-[var(--text-tertiary)]">
              {isRunning ? '主助手正在分析上下文，即将分派子助手…' : '暂无流程，点击右上角「开始研判」'}
            </div>
          )}
        </div>
      </Collapse>
    </div>
  );
};
