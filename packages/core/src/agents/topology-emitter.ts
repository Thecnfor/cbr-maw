import type { TopologyEdge, TopologyNode, TopologyPatchEvent } from '@cbr-maw/contracts';

/**
 * 动态拓扑增量推送辅助器：
 * 确保后端各阶段只推送真实发生的节点与边，供前端 React Flow 增量合并与布局。
 */

export type TopologySink = (patch: TopologyPatchEvent) => void;

export function emitTopologyPatch(
  sink: TopologySink | undefined,
  runId: string,
  upsertNodes: TopologyNode[] = [],
  upsertEdges: TopologyEdge[] = [],
): void {
  if (!sink || (upsertNodes.length === 0 && upsertEdges.length === 0)) return;
  sink({
    run_id: runId,
    ts: new Date().toISOString(),
    upsert_nodes: upsertNodes,
    upsert_edges: upsertEdges,
  });
}

export function stageNode(
  id: string,
  stage: string,
  kind: TopologyNode['kind'],
  label: string,
  status: TopologyNode['status'],
  extra?: Partial<Omit<TopologyNode, 'id' | 'stage' | 'kind' | 'label' | 'status'>>,
): TopologyNode {
  return {
    id,
    stage,
    kind,
    label,
    status,
    ...extra,
  };
}

export function stageEdge(
  source: string,
  target: string,
  kind: TopologyEdge['kind'],
  extra?: Partial<Omit<TopologyEdge, 'id' | 'source' | 'target' | 'kind'>>,
): TopologyEdge {
  return {
    id: `${source}__${target}__${kind}`,
    source,
    target,
    kind,
    ...extra,
  };
}
