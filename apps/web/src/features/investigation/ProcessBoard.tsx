import type { DecisionCard, RunEvent } from '@cbr-maw/contracts';
import { CheckCircle2, GitBranch, Loader2, Users } from 'lucide-react';
import type React from 'react';
import { useState } from 'react';
import { Badge } from '../../components/ui/badge';
import { Tabs, TabsList, TabsTrigger } from '../../components/ui/tabs';
import { ROLE_META } from './investigationUtils';

const STAGES = ['R1', 'R2', 'R3', 'R4', 'R5'] as const;

const STAGE_META: Record<(typeof STAGES)[number], { title: string; sub: string }> = {
  R1: { title: '汇集证据', sub: '整理公共证据池' },
  R2: { title: '交叉核对', sub: '数值与语义双检' },
  R3: { title: '识别分歧', sub: '对比事实与立场' },
  R4: { title: '解决分歧', sub: '重算或人工确认' },
  R5: { title: '最终把关', sub: '核对引用与口径' },
};

const LANES = [
  {
    id: 'regulator',
    label: ROLE_META.regulator?.label ?? '监管方',
    color: 'var(--ds-color-accent)',
    tint: 'var(--ds-color-accent-subtle)',
  },
  {
    id: 'institution',
    label: ROLE_META.institution?.label ?? '机构方',
    color: 'var(--ds-color-badge-green)',
    tint: 'var(--ds-color-badge-green-bg)',
  },
  {
    id: 'investor',
    label: ROLE_META.investor?.label ?? '投资者',
    color: 'var(--ds-color-badge-purple)',
    tint: 'var(--ds-color-badge-purple-bg)',
  },
] as const;

const KIND_DOT: Record<string, string> = {
  tool_call: 'bg-[var(--ds-color-accent)]',
  tool_result: 'bg-[var(--ds-color-badge-green)]',
  claim_rejected: 'bg-[var(--ds-color-badge-purple)]',
  permission_denied: 'bg-[var(--ds-color-badge-danger)]',
  conflict: 'bg-[var(--ds-color-badge-orange)]',
  verdict: 'bg-[var(--ds-color-badge-green)]',
  stage_start: 'bg-[var(--ds-color-text-muted)]',
  stage_end: 'bg-[var(--ds-color-badge-green)]',
  done: 'bg-[var(--ds-color-badge-green)]',
  error: 'bg-[var(--ds-color-badge-danger)]',
};

function eventKey(ev: RunEvent, idx: number): string {
  return `${ev.stage}-${ev.kind}-${ev.ts ?? idx}-${ev.message.slice(0, 16)}`;
}

const EventChip: React.FC<{ event: RunEvent }> = ({ event }) => {
  const tool = typeof event.detail?.tool === 'string' ? event.detail.tool : null;
  return (
    <div className="min-h-[40px] rounded-[var(--ds-radius-button)] border border-[var(--ds-color-border-subtle)] bg-[var(--ds-color-surface)] px-2.5 py-1.5">
      <div className="flex items-start gap-1.5">
        <span
          aria-hidden="true"
          className={`mt-[5px] size-1.5 shrink-0 rounded-full ${KIND_DOT[event.kind] ?? 'bg-[var(--ds-color-text-muted)]'}`}
        />
        <span className="text-[12px] leading-[17px] text-[var(--ds-color-text-secondary)]">
          {event.message}
        </span>
      </div>
      {tool ? (
        <div className="mt-0.5 truncate pl-3 font-mono text-[11px] text-[var(--ds-color-text-muted)]">
          {tool}
        </div>
      ) : null}
    </div>
  );
};

const StageHead: React.FC<{ stage: string; count: number; active: boolean; completed: boolean }> = ({
  stage,
  count,
  active,
  completed,
}) => {
  const meta = STAGE_META[stage as (typeof STAGES)[number]];
  return (
    <div className="flex min-h-[48px] shrink-0 flex-col justify-center border-b border-[var(--ds-color-border-subtle)] bg-[var(--ds-color-canvas)] px-3 py-2">
      <div className="flex items-center justify-between gap-1.5">
        <span className="font-mono text-[12px] font-semibold text-[var(--ds-color-heading)]">{stage}</span>
        {active ? (
          <Loader2 className="size-3.5 animate-spin text-[var(--ds-color-accent)]" aria-label="进行中" />
        ) : completed ? (
          <CheckCircle2 className="size-3.5 text-[var(--ds-color-badge-green)]" aria-label="已完成" />
        ) : (
          <span
            aria-hidden="true"
            className={`size-2 rounded-full ${count > 0 ? 'bg-[var(--ds-color-accent)]' : 'bg-[var(--ds-color-border-control)]'}`}
          />
        )}
      </div>
      <div className="truncate text-[11px] leading-[16px] font-medium text-[var(--ds-color-text-secondary)]">
        {meta?.title ?? stage}
      </div>
    </div>
  );
};

export const ProcessBoard: React.FC<{
  events: RunEvent[];
  card: DecisionCard | null;
  isRunning: boolean;
}> = ({ events, card, isRunning }) => {
  const [viewMode, setViewMode] = useState<'lanes' | 'timeline'>('lanes');

  const lastEvent = events[events.length - 1];
  const activeStage = isRunning ? lastEvent?.stage : undefined;
  const completedStages = new Set(
    events.filter((e) => e.kind === 'stage_end' || e.kind === 'done').map((e) => e.stage),
  );

  const shared = (stage: string) => events.filter((e) => e.stage === stage && !e.role);
  const laneEvents = (role: string) => events.filter((e) => e.stage === 'R0' && e.role === role);
  const prelude = events.filter((e) => e.stage === 'MI' || e.stage === 'MEMORY');

  const hasLiveEvents = events.length > 0;
  const roleCards = card?.role_cards ?? [];

  const fallbackShared = (stage: (typeof STAGES)[number]): string[] => {
    if (!card) return [];
    if (stage === 'R1') return [`共汇集 ${card.evidence.length} 条证据`];
    if (stage === 'R2') return [`完成 ${card.semantic_checks.length} 条观点核对`];
    if (stage === 'R3') return [`发现 ${card.conflicts.length} 处跨方分歧`];
    if (stage === 'R4') {
      return [`已处理 ${card.conflicts.filter((c) => c.resolved).length} / ${card.conflicts.length} 处分歧`];
    }
    return [`最终核验${card.verification.passed ? '已通过' : '未通过'}`];
  };

  return (
    <section
      aria-label="推演与核验过程"
      className="space-y-3 border-b border-[var(--ds-color-border-subtle)] pb-6"
    >
      {/* 开放式标题栏 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <GitBranch className="size-4 shrink-0 text-[var(--ds-color-accent)]" />
          <h2 className="font-[family-name:var(--ds-font-ui)] text-[15px] leading-6 font-semibold text-[var(--ds-color-heading)]">
            推演与核验过程 (R0–R5)
          </h2>
          {hasLiveEvents ? (
            <Badge variant="default" className="h-5 px-2 text-[11px]">
              {events.length} 条动态
            </Badge>
          ) : card ? (
            <Badge variant="secondary" className="h-5 px-2 text-[11px]">
              历史摘要
            </Badge>
          ) : null}
          {activeStage ? (
            <Badge variant="purple" className="h-5 px-2 text-[11px]">
              当前 {activeStage}
            </Badge>
          ) : null}
          {card ? (
            <span className="hidden truncate text-[12px] text-[var(--ds-color-text-muted)] tabular-nums sm:inline">
              {card.total_latency_ms > 0 ? `${(card.total_latency_ms / 1000).toFixed(1)}s · ` : ''}
              {card.total_tokens} tokens
            </span>
          ) : null}
        </div>

        {hasLiveEvents || card ? (
          <div className="flex shrink-0 items-center gap-3">
            <div className="hidden items-center gap-2.5 text-[11px] text-[var(--ds-color-text-muted)] md:flex">
              {LANES.map((lane) => (
                <span key={lane.id} className="inline-flex items-center gap-1">
                  <span
                    aria-hidden="true"
                    className="size-2 rounded-full"
                    style={{ background: lane.color }}
                  />
                  {lane.label}
                </span>
              ))}
            </div>

            <Tabs
              value={viewMode}
              onValueChange={(v) => setViewMode(v as 'lanes' | 'timeline')}
              className="w-[144px]"
            >
              <TabsList aria-label="切换过程视图" className="h-7 w-full">
                <TabsTrigger value="lanes" className="h-5.5 px-2 text-[11px]">
                  协同泳道
                </TabsTrigger>
                <TabsTrigger value="timeline" className="h-5.5 px-2 text-[11px]">
                  阶段流水
                </TabsTrigger>
              </TabsList>
            </Tabs>
          </div>
        ) : null}
      </div>

      {/* 前导阶段条 (MI / MEMORY, 按需) */}
      {prelude.length > 0 ? (
        <div className="flex min-h-[34px] items-center gap-1.5 overflow-x-auto rounded-[var(--ds-radius-panel)] border border-[var(--ds-color-border-subtle)] bg-[var(--ds-color-canvas)] px-3 py-1.5">
          <span className="shrink-0 text-[11px] font-medium text-[var(--ds-color-text-muted)]">准备</span>
          {prelude.slice(-6).map((ev, i) => (
            <span
              key={eventKey(ev, i)}
              className="inline-flex h-[22px] shrink-0 items-center rounded-[6px] border border-[var(--ds-color-border-subtle)] bg-[var(--ds-color-surface)] px-2 text-[11px] text-[var(--ds-color-text-secondary)]"
            >
              {ev.stage} · {ev.message}
            </span>
          ))}
        </div>
      ) : null}

      {/* 主体：轻量空态条 / 阶段摘要流 / R0+R1-R5 矩阵 */}
      {!hasLiveEvents && !card ? (
        <div className="flex min-h-[44px] items-center gap-2.5 rounded-[var(--ds-radius-panel)] border border-dashed border-[var(--ds-color-border-control)] bg-[var(--ds-color-canvas)] px-3.5 py-2 text-[12px] text-[var(--ds-color-text-muted)]">
          <Users className="size-4 shrink-0 text-[var(--ds-color-accent)]" />
          <span>
            点击右上角「开始研判」，监管、机构与投资者三方将并行查找证据、互相核对并梳理出最终结论。
          </span>
        </div>
      ) : viewMode === 'timeline' ? (
        <div className="space-y-2.5">
          {(['R0', ...STAGES] as const).map((st) => {
            const list = st === 'R0' ? events.filter((e) => e.stage === 'R0') : shared(st);
            const meta =
              st === 'R0'
                ? { title: '独立分析', sub: '三方并行查找证据' }
                : STAGE_META[st as (typeof STAGES)[number]];
            return (
              <div
                key={st}
                className="rounded-[var(--ds-radius-panel)] border border-[var(--ds-color-border-subtle)] bg-[var(--ds-color-canvas)] p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Badge variant="default" className="h-5 px-2 font-mono text-[11px]">
                      {st}
                    </Badge>
                    <span className="text-[13px] font-medium text-[var(--ds-color-heading)]">
                      {meta.title}
                    </span>
                    <span className="text-[11px] text-[var(--ds-color-text-muted)]">{meta.sub}</span>
                  </div>
                  <span className="text-[11px] text-[var(--ds-color-text-muted)]">{list.length} 条动态</span>
                </div>
                {list.length > 0 ? (
                  <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {list.slice(0, 9).map((ev, i) => (
                      <EventChip key={eventKey(ev, i)} event={ev} />
                    ))}
                  </div>
                ) : st !== 'R0' && !hasLiveEvents ? (
                  <p className="mt-2 text-[12px] text-[var(--ds-color-text-muted)]">
                    {fallbackShared(st as (typeof STAGES)[number]).join('；')}
                  </p>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-[var(--ds-radius-panel)] border border-[var(--ds-color-border-subtle)] bg-[var(--ds-color-surface)]">
          <div className="grid min-w-[920px] grid-cols-[248px_1fr]">
            {/* 左翼：R0 三主体独立分析列 */}
            <div className="flex flex-col border-r border-[var(--ds-color-border-subtle)] bg-[var(--ds-color-canvas)]">
              <div className="flex min-h-[48px] shrink-0 flex-col justify-center border-b border-[var(--ds-color-border-subtle)] px-3 py-2">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[12px] font-semibold text-[var(--ds-color-heading)]">
                    R0 · 独立分析
                  </span>
                  {activeStage === 'R0' ? (
                    <Loader2 className="size-3.5 animate-spin text-[var(--ds-color-accent)]" />
                  ) : completedStages.has('R0') ? (
                    <CheckCircle2 className="size-3.5 text-[var(--ds-color-badge-green)]" />
                  ) : null}
                </div>
                <div className="text-[11px] leading-[16px] text-[var(--ds-color-text-muted)]">
                  三方并行查找证据
                </div>
              </div>

              <div className="divide-y divide-[var(--ds-color-border-subtle)]">
                {LANES.map((lane) => {
                  const laneEvs = laneEvents(lane.id);
                  const rc = roleCards.find((r) => r.role === lane.id);
                  return (
                    <div key={lane.id} className="p-2.5">
                      <div className="mb-1.5 flex h-6 items-center justify-between gap-1">
                        <span
                          className="inline-flex items-center gap-1.5 rounded-[6px] px-2 py-0.5 text-[11px] font-semibold"
                          style={{ background: lane.tint, color: lane.color }}
                        >
                          <span
                            aria-hidden="true"
                            className="size-1.5 rounded-full"
                            style={{ background: lane.color }}
                          />
                          {lane.label}
                        </span>
                        {!hasLiveEvents && rc ? (
                          <Badge variant="outline" className="h-[20px] px-1.5 font-mono text-[10px]">
                            {rc.recommended_action}
                          </Badge>
                        ) : null}
                      </div>

                      {hasLiveEvents ? (
                        <div className="space-y-1.5">
                          {laneEvs.slice(0, 6).map((ev, i) => (
                            <EventChip key={eventKey(ev, i)} event={ev} />
                          ))}
                          {laneEvs.length === 0 ? (
                            <span className="text-[11px] text-[var(--ds-color-text-muted)]">
                              {isRunning ? '正在查找证据…' : '暂无本阶段动态'}
                            </span>
                          ) : null}
                        </div>
                      ) : rc ? (
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="truncate font-medium text-[var(--ds-color-heading)]">
                            {rc.action_label_zh}
                          </span>
                          <span className="shrink-0 text-[var(--ds-color-text-muted)] tabular-nums">
                            {rc.claims.length} 条观点
                          </span>
                        </div>
                      ) : (
                        <span className="text-[11px] text-[var(--ds-color-text-muted)]">
                          本次未启用该角色
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* 右翼：R1–R5 五阶段协同带 */}
            <div className="grid grid-cols-5 divide-x divide-[var(--ds-color-border-subtle)] bg-[var(--ds-color-surface)]">
              {STAGES.map((stage) => {
                const stageEvents = shared(stage);
                const fallback = fallbackShared(stage);
                return (
                  <div key={stage} className="flex min-w-0 flex-col">
                    <StageHead
                      stage={stage}
                      count={stageEvents.length}
                      active={activeStage === stage}
                      completed={completedStages.has(stage)}
                    />
                    <div className="space-y-1.5 p-2">
                      {hasLiveEvents ? (
                        <>
                          {stageEvents.slice(0, 8).map((ev, i) => (
                            <EventChip key={eventKey(ev, i)} event={ev} />
                          ))}
                          {stageEvents.length === 0 ? (
                            <span className="block px-1 py-1 text-[11px] text-[var(--ds-color-text-muted)]">
                              —
                            </span>
                          ) : null}
                        </>
                      ) : (
                        <ul className="space-y-1.5">
                          {fallback.map((text) => (
                            <li
                              key={text}
                              className="rounded-[var(--ds-radius-button)] border border-dashed border-[var(--ds-color-border-control)] bg-[var(--ds-color-canvas)] px-2.5 py-2 text-[11px] leading-[16px] text-[var(--ds-color-text-secondary)]"
                            >
                              {text}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
