import type {
  DecisionCard,
  InterruptAction,
  InterruptPayload,
  RoleId,
  RoleStreamEvent,
  RunEvent,
  StageSnapshot,
  SuspendedRunSummary,
  TopologyEdge,
  TopologyNode,
} from '@cbr-maw/contracts';
import { Badge, Collapse, cn, EmptyState, Surface } from '@cbr-maw/design-system';
import { ChevronDown, ChevronRight, Eye, Loader2, Users } from 'lucide-react';
import type React from 'react';
import { useState } from 'react';
import { askAssistant } from '../../lib/askAssistant';
import { HitlActionBar } from './HitlActionBar';
import { RoleThoughtModal } from './RoleThoughtModal';
import { TopologyGraph } from './TopologyGraph';

const LANES = [
  { id: 'regulator' as RoleId, label: '监管助手', ink: 'var(--role-regulator-ink)' },
  { id: 'institution' as RoleId, label: '机构助手', ink: 'var(--role-institution-ink)' },
  { id: 'investor' as RoleId, label: '投资者助手', ink: 'var(--role-investor-ink)' },
] as const;

const STAGES = [
  { id: 'R1', title: '证据共享', sub: '统一证据池' },
  { id: 'R2', title: '交叉核验', sub: '语义 + 工具' },
  { id: 'R3', title: '分歧识别', sub: '事实 / 方向 / 偏好' },
  { id: 'R4', title: '协调处置', sub: '重算 / 裁决' },
  { id: 'R5', title: '交付核验', sub: '四项硬门槛' },
] as const;

interface ProcessBoardProps {
  events: RunEvent[];
  card: DecisionCard | null;
  comparisonCard: DecisionCard | null;
  isRunning: boolean;
  snapshots: StageSnapshot[];
  roleStreams: Array<{ role: RoleId; field: RoleStreamEvent['field']; text: string }>;
  topologyNodes: TopologyNode[];
  topologyEdges: TopologyEdge[];
  pendingInterrupt: InterruptPayload | null;
  suspendedRuns: SuspendedRunSummary[];
  hoverRole: RoleId | null;
  focusRole: RoleId | null;
  onHoverRole: (role: RoleId | null) => void;
  onFocusRole: (role: RoleId | null) => void;
  onResumeInterrupt: (
    action: InterruptAction,
    opts?: { note?: string; targetRole?: RoleId },
  ) => Promise<void>;
  onSteer: (instruction: string, targetRole?: RoleId) => Promise<void>;
  onResumeSuspended: (run: SuspendedRunSummary) => Promise<void>;
  onAskNode: (node: TopologyNode) => void;
  onBranchNode: (node: TopologyNode) => void;
  onCloseComparison: () => void;
}

/**
 * 协同过程主画布：顶部 React Flow 动态分层拓扑 + HITL 人机协作栏 + 三主体并发思维流与阶段核验。
 */
export const ProcessBoard: React.FC<ProcessBoardProps> = ({
  events,
  card,
  comparisonCard,
  isRunning,
  snapshots,
  roleStreams,
  topologyNodes,
  topologyEdges,
  pendingInterrupt,
  suspendedRuns,
  hoverRole,
  focusRole,
  onHoverRole,
  onFocusRole,
  onResumeInterrupt,
  onSteer,
  onResumeSuspended,
  onAskNode,
  onBranchNode,
  onCloseComparison,
}) => {
  const [focusedNode, setFocusedNode] = useState<string>('R0_regulator');
  const [modalRole, setModalRole] = useState<RoleId | null>(null);
  const [openStages, setOpenStages] = useState<Record<string, boolean>>({ R3: true, R4: true });

  const hasContent = events.length > 0 || snapshots.length > 0 || topologyNodes.length > 0 || Boolean(card);

  const streamOf = (role: RoleId): string => {
    const items = roleStreams.filter((item) => item.role === role);
    for (const field of ['rationale', 'headline', 'claim'] as const) {
      const hit = items.find((item) => item.field === field && item.text.trim());
      if (hit) return hit.text;
    }
    return '';
  };

  const roleEvents = (role: RoleId) => events.filter((e) => e.stage === 'R0' && e.role === role);
  const stageEvents = (stage: string) => events.filter((e) => e.stage === stage);

  const stageSummary = (stageId: string): string => {
    const snap = snapshots.find((s) => s.stage === stageId);
    if (snap?.summary) return snap.summary;
    if (!card) return '等待执行';
    if (stageId === 'R1') return `汇总 ${card.evidence.length} 条已绑定证据进入共享池`;
    if (stageId === 'R2') return `${card.semantic_checks.length} 条主张完成两路核验`;
    if (stageId === 'R3') return `识别 ${card.conflicts.length} 项跨主体分歧`;
    if (stageId === 'R4') {
      const solved = card.conflicts.filter((c) => c.resolved).length;
      return `已处置 ${solved}/${card.conflicts.length} 项分歧`;
    }
    return `核验${card.verification.passed ? '通过' : '未通过'}，综合置信度 ${card.confidence.toFixed(2)}`;
  };

  return (
    <div className="mx-auto max-w-[1040px] space-y-4">
      <HitlActionBar
        isRunning={isRunning}
        pendingInterrupt={pendingInterrupt}
        suspendedRuns={suspendedRuns}
        currentCard={card}
        comparisonCard={comparisonCard}
        onResumeInterrupt={onResumeInterrupt}
        onSteer={onSteer}
        onResumeSuspended={onResumeSuspended}
        onCloseComparison={onCloseComparison}
      />

      <TopologyGraph
        nodes={topologyNodes}
        edges={topologyEdges}
        events={events}
        snapshots={snapshots}
        card={card}
        isRunning={isRunning}
        focusedNode={focusedNode}
        onSelectNode={(id, role) => {
          setFocusedNode(id);
          if (role) onFocusRole(role);
          if (STAGES.some((s) => s.id === id)) {
            setOpenStages((prev) => ({ ...prev, [id]: true }));
          }
        }}
        onAskNode={onAskNode}
        onBranchNode={onBranchNode}
      />

      {!hasContent ? (
        <EmptyState
          icon={<Users className="size-6" strokeWidth={1.5} />}
          title="还没有协同过程事件"
          description="点击右上角「开始协同研判」或在右侧工作台发起研判，这里会实时呈现多助手调度与并发思维流。"
        />
      ) : (
        <div className="space-y-4">
          {/* 1. 分角色进展 */}
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <h2 className="text-dense font-semibold text-[var(--text-primary)]">分角色进展</h2>
              <span className="meta">点击查看详情</span>
            </div>
            <div className="grid grid-cols-1 gap-3 @3xl:grid-cols-3">
              {LANES.map((lane) => {
                const rc = card?.role_cards.find((r) => r.role === lane.id);
                const stream = streamOf(lane.id);
                const evs = roleEvents(lane.id);
                const highlighted = hoverRole === lane.id || focusRole === lane.id;
                return (
                  <button
                    key={lane.id}
                    type="button"
                    onClick={() => setModalRole(lane.id)}
                    onMouseEnter={() => onHoverRole(lane.id)}
                    onMouseLeave={() => onHoverRole(null)}
                    className="flex rounded-lg text-left focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                  >
                    <Surface
                      interactive
                      padding="sm"
                      className={cn(
                        'flex w-full flex-col gap-2',
                        highlighted && 'border-[var(--focus-ring)]',
                      )}
                    >
                      <div className="flex w-full items-center justify-between gap-2">
                        <span className="text-dense font-semibold" style={{ color: lane.ink }}>
                          {lane.label}
                        </span>
                        {rc ? (
                          <Badge tone="neutral" pill={false}>
                            {rc.action_label_zh}
                          </Badge>
                        ) : isRunning ? (
                          <span className="inline-flex items-center gap-1 text-meta text-[var(--info-ink)]">
                            <Loader2 className="size-3.5 animate-spin" strokeWidth={1.8} />
                            正在思考
                          </span>
                        ) : null}
                      </div>

                      <p className="text-meta font-medium leading-relaxed text-pretty text-[var(--text-primary)]">
                        {rc?.headline || stream || (isRunning ? '正在思考…' : '等待执行')}
                      </p>

                      {evs.length > 0 ? (
                        <div className="w-full space-y-1 border-t border-[var(--border-subtle)] pt-2">
                          {evs.slice(-3).map((ev) => (
                            <div
                              key={`${ev.ts}_${ev.kind}_${ev.message}`}
                              className="flex items-center justify-between gap-2 rounded bg-[var(--surface-inset)] px-2 py-1 text-meta text-[var(--text-secondary)]"
                            >
                              <span className="truncate">{ev.message}</span>
                              {typeof ev.detail?.tool === 'string' ? (
                                <span className="shrink-0 font-mono-code text-[var(--text-tertiary)]">
                                  {ev.detail.tool}
                                </span>
                              ) : null}
                            </div>
                          ))}
                        </div>
                      ) : null}

                      <div className="mt-auto flex w-full items-center justify-between gap-2 pt-1 text-meta text-[var(--text-tertiary)]">
                        <div className="flex flex-wrap gap-x-3">
                          <span>{rc ? `${rc.claims.length} 条观点` : '分析中'}</span>
                          <span className="font-mono-code">工具 {rc ? rc.tool_calls_count : evs.length}</span>
                        </div>
                        <span className="inline-flex items-center gap-1 text-[var(--text-secondary)]">
                          <Eye className="size-3" />
                          详情
                        </span>
                      </div>
                    </Surface>
                  </button>
                );
              })}
            </div>
          </section>

          {/* 3. 主/子协同回合与 R1–R5 阶段折叠流 */}
          <section className="space-y-2">
            <h2 className="text-dense font-semibold text-[var(--text-primary)]">协同回合与阶段核验</h2>
            <div className="space-y-2">
              {STAGES.map((st) => {
                const open = Boolean(openStages[st.id]);
                const evs = stageEvents(st.id);
                return (
                  <div
                    key={st.id}
                    className="overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-base)]"
                  >
                    <button
                      type="button"
                      onClick={() => setOpenStages((prev) => ({ ...prev, [st.id]: !open }))}
                      className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors duration-[var(--dur-fast)] hover:bg-[var(--surface-inset)]"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        {open ? (
                          <ChevronDown className="size-3.5 shrink-0 text-[var(--text-tertiary)]" />
                        ) : (
                          <ChevronRight className="size-3.5 shrink-0 text-[var(--text-tertiary)]" />
                        )}
                        <span className="font-mono-code text-meta font-semibold text-[var(--text-primary)]">
                          {st.id}
                        </span>
                        <span className="text-dense font-medium text-[var(--text-primary)]">{st.title}</span>
                        <span className="truncate text-meta text-[var(--text-tertiary)]">
                          {stageSummary(st.id)}
                        </span>
                      </div>
                      <span className="meta shrink-0">{st.sub}</span>
                    </button>
                    <Collapse
                      open={open}
                      contentClassName="space-y-1.5 border-t border-[var(--border-subtle)] px-3.5 py-2.5 text-meta text-[var(--text-secondary)]"
                    >
                      {evs.length > 0 ? (
                        evs.map((ev, idx) => (
                          <div key={idx} className="flex items-start justify-between gap-2">
                            <span>{ev.message}</span>
                            {ev.role ? (
                              <span className="font-mono-code text-[var(--text-tertiary)]">@{ev.role}</span>
                            ) : null}
                          </div>
                        ))
                      ) : (
                        <span>{stageSummary(st.id)}</span>
                      )}
                    </Collapse>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {modalRole ? (
        <RoleThoughtModal
          role={modalRole}
          label={LANES.find((l) => l.id === modalRole)?.label ?? modalRole}
          ink={LANES.find((l) => l.id === modalRole)?.ink ?? 'var(--text-primary)'}
          card={card?.role_cards.find((r) => r.role === modalRole)}
          streamText={streamOf(modalRole)}
          events={roleEvents(modalRole)}
          subNodes={topologyNodes.filter((n) => n.role === modalRole && Boolean(n.parent_id))}
          isRunning={isRunning}
          onClose={() => setModalRole(null)}
          onAskAssistant={(role, label) => {
            void askAssistant(
              `请对子智能体「${label}」（${role}）当前的研判推理过程与结论进行复核和补充解释。`,
            );
          }}
        />
      ) : null}
    </div>
  );
};
