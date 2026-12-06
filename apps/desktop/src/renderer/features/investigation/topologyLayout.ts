import type { DecisionCard, RunEvent, StageSnapshot, TopologyEdge, TopologyNode } from '@cbr-maw/contracts';
import dagre from '@dagrejs/dagre';
import type { Edge, Node } from '@xyflow/react';

export interface FlowNodeData extends Record<string, unknown> {
  node: TopologyNode;
  focused: boolean;
  childCount: number;
  expanded: boolean;
  onToggleExpand?: (id: string) => void;
  onAskNode?: (node: TopologyNode) => void;
  onBranchNode?: (node: TopologyNode) => void;
}

const NODE_W = 168;
const NODE_H = 58;
const CHILD_W = 148;
const CHILD_H = 46;

/** 将后端实时推送的 TopologyNode/Edge 经 Dagre 转为分层自动布局；未展开的子节点自动折叠。 */
export function buildFlowLayout(opts: {
  nodes: TopologyNode[];
  edges: TopologyEdge[];
  expandedParents: Set<string>;
  focusedNode: string;
  onToggleExpand: (id: string) => void;
  onAskNode?: (node: TopologyNode) => void;
  onBranchNode?: (node: TopologyNode) => void;
}): { flowNodes: Node<FlowNodeData>[]; flowEdges: Edge[] } {
  const childrenByParent = new Map<string, TopologyNode[]>();
  for (const n of opts.nodes) {
    if (!n.parent_id) continue;
    const list = childrenByParent.get(n.parent_id) ?? [];
    list.push(n);
    childrenByParent.set(n.parent_id, list);
  }

  const visibleNodes = opts.nodes.filter((n) => !n.parent_id || opts.expandedParents.has(n.parent_id));
  const visibleIds = new Set(visibleNodes.map((n) => n.id));

  const syntheticEdges: TopologyEdge[] = [];
  for (const n of visibleNodes) {
    if (n.parent_id && visibleIds.has(n.parent_id)) {
      syntheticEdges.push({
        id: `${n.parent_id}__${n.id}__sub`,
        source: n.parent_id,
        target: n.id,
        kind: n.kind === 'llr' || n.kind === 'hlr' ? 'reflection' : 'data',
      });
    }
  }

  const allEdges = [
    ...opts.edges.filter((e) => visibleIds.has(e.source) && visibleIds.has(e.target)),
    ...syntheticEdges,
  ];

  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: 'LR', nodesep: 28, ranksep: 48, marginx: 16, marginy: 16 });
  g.setDefaultEdgeLabel(() => ({}));

  for (const n of visibleNodes) {
    const isChild = Boolean(n.parent_id);
    g.setNode(n.id, { width: isChild ? CHILD_W : NODE_W, height: isChild ? CHILD_H : NODE_H });
  }
  for (const e of allEdges) {
    if (g.hasNode(e.source) && g.hasNode(e.target)) {
      g.setEdge(e.source, e.target);
    }
  }

  dagre.layout(g);

  const flowNodes: Node<FlowNodeData>[] = visibleNodes.map((n) => {
    const pos = g.node(n.id);
    const isChild = Boolean(n.parent_id);
    const w = isChild ? CHILD_W : NODE_W;
    const h = isChild ? CHILD_H : NODE_H;
    return {
      id: n.id,
      type: 'xalertNode',
      position: { x: (pos?.x ?? 0) - w / 2, y: (pos?.y ?? 0) - h / 2 },
      data: {
        node: n,
        focused: opts.focusedNode === n.id,
        childCount: childrenByParent.get(n.id)?.length ?? 0,
        expanded: opts.expandedParents.has(n.id),
        onToggleExpand: opts.onToggleExpand,
        onAskNode: opts.onAskNode,
        onBranchNode: opts.onBranchNode,
      },
    };
  });

  const flowEdges: Edge[] = allEdges.map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    label: e.label,
    animated: Boolean(e.animated),
    style: {
      stroke:
        e.kind === 'recompute'
          ? 'var(--warn-solid)'
          : e.kind === 'hitl'
            ? 'var(--danger-solid)'
            : e.kind === 'steering' || e.kind === 'feedback'
              ? 'var(--info-solid)'
              : 'var(--border-strong)',
      strokeWidth: e.kind === 'steering' || e.kind === 'recompute' ? 1.8 : 1.4,
      strokeDasharray: e.kind === 'recompute' || e.kind === 'steering' ? '4 4' : undefined,
    },
    labelStyle: { fill: 'var(--text-tertiary)', fontSize: 10 },
  }));

  return { flowNodes, flowEdges };
}

/** 兼容没有 topology.jsonl 的历史案卷：根据 card/snapshots 合成最小拓扑。 */
export function synthesizeFallbackTopology(
  card: DecisionCard | null,
  snapshots: StageSnapshot[],
): {
  nodes: TopologyNode[];
  edges: TopologyEdge[];
} {
  if (!card && snapshots.length === 0) return { nodes: [], edges: [] };
  const done = (stage: string): TopologyNode['status'] =>
    card || snapshots.some((s) => s.stage === stage) ? 'done' : 'pending';

  const nodes: TopologyNode[] = [
    { id: 'SUP', stage: 'MI', kind: 'supervisor', label: '监督调度', status: 'done' },
    {
      id: 'R0_regulator',
      stage: 'R0',
      kind: 'agent',
      role: 'regulator',
      label: '监管助手',
      status: done('R0'),
    },
    {
      id: 'R0_institution',
      stage: 'R0',
      kind: 'agent',
      role: 'institution',
      label: '机构助手',
      status: done('R0'),
    },
    {
      id: 'R0_investor',
      stage: 'R0',
      kind: 'agent',
      role: 'investor',
      label: '投资者助手',
      status: done('R0'),
    },
    { id: 'R1', stage: 'R1', kind: 'stage', label: '证据共享', status: done('R1') },
    { id: 'R2', stage: 'R2', kind: 'stage', label: '交叉核验', status: done('R2') },
    { id: 'R3', stage: 'R3', kind: 'stage', label: '分歧识别', status: done('R3') },
    { id: 'R4', stage: 'R4', kind: 'stage', label: '协调处置', status: done('R4') },
    { id: 'R5', stage: 'R5', kind: 'stage', label: '交付核验', status: done('R5') },
  ];
  const edges: TopologyEdge[] = [
    { id: 'e1', source: 'SUP', target: 'R0_regulator', kind: 'dispatch' },
    { id: 'e2', source: 'SUP', target: 'R0_institution', kind: 'dispatch' },
    { id: 'e3', source: 'SUP', target: 'R0_investor', kind: 'dispatch' },
    { id: 'e4', source: 'R0_regulator', target: 'R1', kind: 'data' },
    { id: 'e5', source: 'R0_institution', target: 'R1', kind: 'data' },
    { id: 'e6', source: 'R0_investor', target: 'R1', kind: 'data' },
    { id: 'e7', source: 'R1', target: 'R2', kind: 'data' },
    { id: 'e8', source: 'R2', target: 'R3', kind: 'data' },
    { id: 'e9', source: 'R3', target: 'R4', kind: 'data' },
    { id: 'e10', source: 'R4', target: 'R5', kind: 'data' },
  ];
  return { nodes, edges };
}

/** 运行中尚未收到 topology_patch 时，按已到达的真实 runEvents / snapshots 渐进长出节点，绝不提前全出也不空白。 */
export function deriveTopologyFromEvents(
  events: RunEvent[],
  snapshots: StageSnapshot[],
  isRunning: boolean,
): { nodes: TopologyNode[]; edges: TopologyEdge[] } {
  if (events.length === 0 && snapshots.length === 0) return { nodes: [], edges: [] };

  const seen = new Set<string>();
  const doneSet = new Set<string>(snapshots.map((s) => s.stage));
  for (const ev of events) {
    seen.add(ev.stage);
    if (ev.kind === 'stage_end' || ev.kind === 'done') doneSet.add(ev.stage);
  }

  const statusOf = (stage: string): TopologyNode['status'] => {
    if (doneSet.has(stage)) return 'done';
    if (isRunning && seen.has(stage)) return 'running';
    return 'done';
  };

  const nodes: TopologyNode[] = [
    { id: 'SUP', stage: 'MI', kind: 'supervisor', label: '主助手', status: 'done' },
  ];
  const edges: TopologyEdge[] = [];

  if (seen.has('MI') || doneSet.has('MI')) {
    nodes.push({ id: 'MI', stage: 'MI', kind: 'mi', label: '市场信号', status: statusOf('MI') });
    edges.push({ id: 'SUP__MI', source: 'SUP', target: 'MI', kind: 'data' });
  }
  if (seen.has('MEMORY') || doneSet.has('MEMORY')) {
    nodes.push({
      id: 'MEMORY',
      stage: 'MEMORY',
      kind: 'memory',
      label: '三层记忆',
      status: statusOf('MEMORY'),
    });
    edges.push({ id: 'MI__MEMORY', source: 'MI', target: 'MEMORY', kind: 'data' });
  }
  if (seen.has('R0') || doneSet.has('R0')) {
    const parent = seen.has('MEMORY') ? 'MEMORY' : 'MI';
    for (const [role, label] of [
      ['regulator', '监管助手'],
      ['institution', '机构助手'],
      ['investor', '投资者助手'],
    ] as const) {
      nodes.push({ id: `R0_${role}`, stage: 'R0', kind: 'agent', role, label, status: statusOf('R0') });
      edges.push({ id: `${parent}__R0_${role}`, source: parent, target: `R0_${role}`, kind: 'dispatch' });
    }
  }
  const linear: Array<[string, string]> = [
    ['R1', '证据共享'],
    ['R2', '交叉核验'],
    ['R3', '分歧识别'],
    ['R4', '协调处置'],
    ['R5', '交付核验'],
  ];
  for (let i = 0; i < linear.length; i++) {
    const [stage, label] = linear[i];
    if (!seen.has(stage) && !doneSet.has(stage)) continue;
    nodes.push({ id: stage, stage, kind: 'stage', label, status: statusOf(stage) });
    if (i === 0) {
      edges.push(
        { id: 'R0_regulator__R1', source: 'R0_regulator', target: 'R1', kind: 'data' },
        { id: 'R0_institution__R1', source: 'R0_institution', target: 'R1', kind: 'data' },
        { id: 'R0_investor__R1', source: 'R0_investor', target: 'R1', kind: 'data' },
      );
    } else {
      const prev = linear[i - 1][0];
      edges.push({ id: `${prev}__${stage}`, source: prev, target: stage, kind: 'data' });
    }
  }
  return { nodes, edges };
}
