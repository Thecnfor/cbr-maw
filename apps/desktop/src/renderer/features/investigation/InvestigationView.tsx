import type { EvidenceItem, SuspendedRunSummary } from '@cbr-maw/contracts';
import {
  Alert,
  Button,
  cn,
  EmptyState,
  RiskBadge,
  riskMeta,
  SegmentedControl,
  Select,
} from '@cbr-maw/design-system';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { MessageSquare, PanelLeft, Play, ShieldAlert, Square } from 'lucide-react';
import React, { useState } from 'react';
import { hitlStatusLabel, stageLabel } from '../../lib/labels';
import { orpcClient } from '../../lib/orpc';
import { useSpaceActive } from '../../lib/spaceActivity';
import type { Annotation, InvestigationSummary, ReviewRecord } from '../../lib/types';
import type { Search } from '../../router';
import { useCaseStore } from '../../store/case';
import { useRegisterPageActions } from '../../store/pageActions';
import { useRegisterPageContext, useRegisterViewContext } from '../../store/pageContext';
import { useRunStore } from '../../store/run';
import { useUiStore } from '../../store/ui';
import { AblationPopover } from './AblationPopover';
import { AnnotationRail } from './AnnotationRail';
import { DecisionBrief } from './DecisionBrief';
import { EvidenceDrawer } from './EvidenceDrawer';
import { ExportBriefMenu, MODE_OPTIONS, VerificationGatePill } from './InvestigationChrome';
import { ProcessBoard } from './ProcessBoard';
import { SignoffBar } from './SignoffBar';
import { useInvestigationRunner } from './useInvestigationRunner';

export const InvestigationView: React.FC = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const search = useSearch({ strict: false }) as Partial<Search>;
  const spaceActive = useSpaceActive();

  const {
    asOf,
    analysisMode,
    setAnalysisMode,
    currentCard,
    setCurrentCard,
    inspectedEvidence,
    setInspectedEvidence,
  } = useCaseStore();

  const {
    isRunning,
    runEvents,
    snapshots,
    roleStreams,
    topologyNodes,
    topologyEdges,
    pendingInterrupt,
    ablationFlags,
    comparisonCard,
    hoverRole,
    focusRole,
    setTopology,
    setAblationFlags,
    setComparisonCard,
    setRunEvents,
    setSnapshots,
    setHoverRole,
    setFocusRole,
  } = useRunStore();

  const [tab, setTab] = useState<'brief' | 'process'>('brief');
  const queueOpen = useUiStore((s) => s.investigationQueueOpen);
  const setQueueOpen = useUiStore((s) => s.setInvestigationQueueOpen);
  const annMode = useUiStore((s) => s.annotationRailOpen);
  const setAnnMode = useUiStore((s) => s.setAnnotationRailOpen);
  const [annBusy, setAnnBusy] = useState(false);
  const [hitlBusy, setHitlBusy] = useState(false);
  const [hitlMsg, setHitlMsg] = useState<string | null>(null);
  const [runError, setRunError] = useState<string | null>(null);

  const {
    handleStart,
    handleStop,
    handleResumeInterrupt,
    handleResumeSuspended,
    handleSteer,
    handleBranchNode,
    handleAskNode,
  } = useInvestigationRunner({ setTab, setRunError });

  const runId = currentCard?.run_id;

  const { data: queueList = [] } = useQuery({
    queryKey: ['investigations'],
    queryFn: () => orpcClient.investigations.list() as Promise<InvestigationSummary[]>,
    staleTime: 30_000,
  });

  const { data: annData } = useQuery({
    queryKey: ['annotations', runId],
    queryFn: () =>
      orpcClient.investigations.annotationsList({ id: runId as string }) as Promise<{
        annotations: Annotation[];
        reviews: ReviewRecord[];
      }>,
    enabled: Boolean(runId),
  });
  const annotations = annData?.annotations ?? [];
  const openAnnotationsCount = annotations.filter((a) => !a.parent_id && a.status !== 'resolved').length;

  useRegisterPageContext(
    'investigation',
    currentCard ? `研判 ${currentCard.as_of.slice(0, 10)}` : '协同研判',
    [
      ...(isRunning
        ? [
            { label: '子智能体状态', value: '协同运行中' },
            { label: '已完成阶段', value: snapshots.map((s) => stageLabel(s.stage)).join(' → ') || '准备中' },
            { label: '拓扑节点', value: String(topologyNodes.length) },
          ]
        : []),
      ...(pendingInterrupt ? [{ label: '挂起闸门', value: pendingInterrupt.summary.slice(0, 32) }] : []),
      ...(currentCard
        ? [
            { label: '定级', value: riskMeta(currentCard.risk_level).short },
            {
              label: 'CFSI',
              value: typeof currentCard.cfsi_value === 'number' ? currentCard.cfsi_value.toFixed(1) : '—',
            },
            { label: '未决批注', value: String(openAnnotationsCount) },
            { label: '证据', value: String(currentCard.evidence.length) },
          ]
        : [{ label: '时点', value: new Date(asOf).toLocaleDateString('zh-CN') }]),
    ],
  );

  useRegisterViewContext({
    resources: currentCard ? [`run://${currentCard.run_id}`] : [],
    selection: inspectedEvidence ? { kind: 'evidence', uri: `ev://${inspectedEvidence.evidence_id}` } : null,
  });

  const { data: linkedCard } = useQuery({
    queryKey: ['investigation', search.run],
    queryFn: () => orpcClient.investigations.get({ id: search.run as string }),
    enabled: Boolean(search.run) && currentCard?.run_id !== search.run,
  });
  React.useEffect(() => {
    // 只接受当前 URL 指向的那张案卷，避免切换过程中把旧缓存写回当前案卷。
    if (spaceActive && linkedCard && linkedCard.run_id === search.run) setCurrentCard(linkedCard);
  }, [spaceActive, linkedCard, search.run, setCurrentCard]);

  const { data: historicalEvents } = useQuery({
    queryKey: ['run-events', search.run],
    queryFn: async () => {
      const res = await orpcClient.investigations.events({ id: search.run as string });
      return res.events ?? [];
    },
    enabled: Boolean(search.run) && !isRunning,
    staleTime: 60_000,
  });
  React.useEffect(() => {
    if (spaceActive && historicalEvents && !isRunning) setRunEvents(historicalEvents);
  }, [spaceActive, historicalEvents, isRunning, setRunEvents]);

  const { data: historicalSnapshots } = useQuery({
    queryKey: ['run-snapshots', search.run],
    queryFn: async () => {
      const res = await orpcClient.investigations.snapshots({ id: search.run as string });
      return res.snapshots ?? [];
    },
    enabled: Boolean(search.run) && !isRunning,
    staleTime: 60_000,
  });
  React.useEffect(() => {
    if (spaceActive && historicalSnapshots && !isRunning) setSnapshots(historicalSnapshots);
  }, [spaceActive, historicalSnapshots, isRunning, setSnapshots]);

  const { data: historicalTopology } = useQuery({
    queryKey: ['run-topology', search.run],
    queryFn: () => orpcClient.investigations.topology({ id: search.run as string }),
    enabled: Boolean(search.run) && !isRunning,
    staleTime: 60_000,
  });
  React.useEffect(() => {
    if (spaceActive && historicalTopology && !isRunning && (historicalTopology.nodes?.length ?? 0) > 0) {
      setTopology(historicalTopology.nodes ?? [], historicalTopology.edges ?? []);
    }
  }, [spaceActive, historicalTopology, isRunning, setTopology]);

  const { data: suspendedRuns = [] } = useQuery({
    queryKey: ['suspended-runs'],
    queryFn: () => orpcClient.investigations.suspendedList() as Promise<SuspendedRunSummary[]>,
    staleTime: 10_000,
  });

  React.useEffect(() => {
    // URL 显式带了 run 就以 URL 为准；只补写缺失的 run 参数。
    // 反向用 currentCard 覆盖 URL 会在两个已缓存案卷之间形成导航死循环。
    if (!spaceActive || search.run || !currentCard?.run_id) return;
    void navigate({
      to: '/$space',
      params: { space: 'investigation' },
      search: (prev: Partial<Search>) => ({ ...prev, run: currentCard.run_id }),
      replace: true,
    });
  }, [spaceActive, currentCard?.run_id, search.run, navigate]);

  const handleAddAnnotation = async (input: {
    text: string;
    quote?: string;
    anchorId?: string;
    parentId?: string;
  }): Promise<boolean> => {
    if (!currentCard || !input.text.trim()) return false;
    setAnnBusy(true);
    try {
      const res = await orpcClient.investigations.annotationsAdd({
        id: currentCard.run_id,
        target: 'card',
        target_id: currentCard.run_id,
        text: input.text.trim(),
        quote: input.quote,
        anchor_id: input.anchorId,
        parent_id: input.parentId,
      });
      if (res.ok) {
        await queryClient.invalidateQueries({ queryKey: ['annotations', currentCard.run_id] });
        return true;
      }
      setRunError(res.error ?? '批注保存失败');
      return false;
    } finally {
      setAnnBusy(false);
    }
  };

  const handleToggleAnnStatus = async (annotationId: string, status: 'open' | 'resolved') => {
    if (!currentCard) return;
    await orpcClient.investigations.annotationsStatus({
      id: currentCard.run_id,
      annotation_id: annotationId,
      status,
    });
    await queryClient.invalidateQueries({ queryKey: ['annotations', currentCard.run_id] });
  };

  const handleHitl = async (status: 'approved' | 'rejected' | 'overridden'): Promise<string> => {
    if (!currentCard) return '当前没有可复核的研判';
    setHitlBusy(true);
    setHitlMsg(null);
    try {
      await orpcClient.investigations.reviewAdd({
        id: currentCard.run_id,
        decision: status,
        comment: openAnnotationsCount > 0 ? `关联 ${openAnnotationsCount} 条文档批注` : '',
      });
      const res = await orpcClient.investigations.hitl({ id: currentCard.run_id, status });
      if ('error' in res) {
        setHitlMsg(res.error);
        return `裁决失败：${res.error}`;
      }
      setCurrentCard(res);
      setHitlMsg('裁决已记录');
      return `裁决已记录：${hitlStatusLabel(status)}`;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setHitlMsg(msg);
      return `裁决失败：${msg}`;
    } finally {
      setHitlBusy(false);
    }
  };

  useRegisterPageActions([
    {
      id: 'page.investigation.start',
      label: '开始协同研判',
      risk: 'L1',
      enabled: !isRunning,
      run: () => handleStart().then(() => '已发起协同研判'),
    },
    {
      id: 'page.investigation.approve',
      label: '通过并归档研判',
      risk: 'L1',
      enabled: currentCard?.hitl_status === 'pending' && !hitlBusy,
      run: () => handleHitl('approved'),
    },
  ]);

  const selectRun = (id: string) => {
    void navigate({ to: '/$space', params: { space: 'investigation' }, search: { run: id } });
  };

  return (
    <section aria-label="研判工作台" className="@container flex h-full w-full overflow-hidden">
      {/* 左侧可折叠研判队列 */}
      <aside
        aria-hidden={!queueOpen}
        className={cn(
          'hidden shrink-0 flex-col overflow-hidden border-r bg-[var(--surface-base)] transition-[width,opacity,border-color] duration-[var(--dur-slow)] ease-[var(--ease-out)] @4xl:flex',
          queueOpen
            ? 'w-[220px] border-[var(--border-subtle)] opacity-100'
            : 'w-0 border-transparent opacity-0',
        )}
      >
        <div className="flex h-11 w-[220px] shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-3">
          <span className="text-dense font-semibold text-[var(--text-primary)]">研判队列</span>
          <span className="meta">{queueList.length}</span>
        </div>
        <div className="min-h-0 w-[220px] flex-1 space-y-0.5 overflow-y-auto p-1.5">
          {queueList.slice(0, 20).map((item) => {
            const active = item.run_id === currentCard?.run_id;
            return (
              <button
                key={item.run_id}
                type="button"
                onClick={() => selectRun(item.run_id)}
                className={`flex w-full flex-col gap-1 rounded-md px-2.5 py-2 text-left transition-colors duration-[var(--dur-fast)] ${
                  active ? 'bg-[var(--surface-elevated)]' : 'hover:bg-[var(--surface-inset)]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="meta">{item.as_of.slice(0, 10)}</span>
                  <RiskBadge level={item.risk_level} />
                </div>
                <span className="truncate text-dense text-[var(--text-primary)]">{item.headline}</span>
              </button>
            );
          })}
        </div>
      </aside>

      {/* 主区 */}
      <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* 极简单行顶栏 */}
        <header className="flex min-h-11 shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-1.5 border-b border-[var(--border-subtle)] bg-[var(--surface-base)] px-3 py-1.5">
          {/* 窄容器下换行而不是裁切或挤压，控件始终完整可点 */}
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 [&>*]:shrink-0">
            <Button
              variant="ghost"
              size="sm"
              className="hidden h-7 px-2 @4xl:inline-flex"
              onClick={() => setQueueOpen(!queueOpen)}
              aria-label="收起或展开研判队列"
            >
              <PanelLeft className="size-3.5" strokeWidth={1.7} />
            </Button>
            {queueList.length > 0 ? (
              <div className="@4xl:hidden">
                <Select
                  value={currentCard?.run_id ?? queueList[0]?.run_id ?? ''}
                  onValueChange={selectRun}
                  ariaLabel="切换历史研判"
                  size="sm"
                  options={queueList.slice(0, 15).map((q) => ({
                    value: q.run_id,
                    label: `${q.as_of.slice(0, 10)} · ${q.headline.slice(0, 18)}`,
                  }))}
                />
              </div>
            ) : null}
            <SegmentedControl
              ariaLabel="研判视图"
              value={tab}
              onChange={setTab}
              options={[
                { value: 'brief', label: '决策案卷' },
                { value: 'process', label: '协同过程' },
              ]}
            />
            <Select
              value={analysisMode}
              onValueChange={(v) => setAnalysisMode(v as typeof analysisMode)}
              ariaLabel="协作模式"
              size="sm"
              options={MODE_OPTIONS.map((o) => ({ value: o.value, label: o.label, hint: o.hint }))}
            />
            <AblationPopover flags={ablationFlags} onChange={setAblationFlags} />
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 [&>*]:shrink-0">
            {tab === 'brief' ? (
              <Button
                variant={annMode ? 'secondary' : 'ghost'}
                size="sm"
                onClick={() => setAnnMode(!annMode)}
              >
                <MessageSquare className="size-3" strokeWidth={1.7} />
                批注 {openAnnotationsCount > 0 ? `· ${openAnnotationsCount}` : ''}
              </Button>
            ) : null}
            {currentCard ? <VerificationGatePill card={currentCard} /> : null}
            {currentCard ? <ExportBriefMenu runId={currentCard.run_id} /> : null}
            <Button
              variant={isRunning ? 'danger' : 'primary'}
              size="sm"
              onClick={() => (isRunning ? handleStop() : void handleStart())}
              data-tutorial="investigation-run"
            >
              {isRunning ? (
                <Square className="size-3" strokeWidth={2} />
              ) : (
                <Play className="size-3" strokeWidth={1.8} />
              )}
              {isRunning ? '停止研判' : currentCard ? '重新研判' : '开始协同研判'}
            </Button>
          </div>
        </header>

        {runError ? (
          <Alert
            tone="danger"
            className="mx-4 mt-2 shrink-0"
            icon={<ShieldAlert className="size-4" strokeWidth={1.6} />}
            title={runError}
          />
        ) : null}

        {/* 内容滚动区 */}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
          {tab === 'process' ? (
            <ProcessBoard
              events={runEvents}
              card={currentCard}
              comparisonCard={comparisonCard}
              isRunning={isRunning}
              snapshots={snapshots}
              roleStreams={roleStreams}
              topologyNodes={topologyNodes}
              topologyEdges={topologyEdges}
              pendingInterrupt={pendingInterrupt}
              suspendedRuns={suspendedRuns}
              hoverRole={hoverRole}
              focusRole={focusRole}
              onHoverRole={setHoverRole}
              onFocusRole={setFocusRole}
              onResumeInterrupt={handleResumeInterrupt}
              onSteer={handleSteer}
              onResumeSuspended={handleResumeSuspended}
              onAskNode={handleAskNode}
              onBranchNode={handleBranchNode}
              onCloseComparison={() => setComparisonCard(null)}
            />
          ) : !currentCard ? (
            <EmptyState
              icon={<ShieldAlert className="size-6" strokeWidth={1.5} />}
              title="尚未生成决策案卷"
              description="点击右上角「开始协同研判」或在右侧工作台发起研判，完成后这里生成可核验、可批注、可签字的案卷。"
              action={
                <Button variant="primary" size="sm" onClick={() => void handleStart()}>
                  开始协同研判
                </Button>
              }
            />
          ) : (
            <div
              className={cn(
                'mx-auto grid max-w-[1120px] grid-cols-1 gap-6 transition-[grid-template-rows] duration-[var(--dur-slow)] ease-[var(--ease-out)] @4xl:transition-[grid-template-columns]',
                annMode
                  ? 'grid-rows-[auto_1fr] @4xl:grid-rows-none @4xl:grid-cols-[minmax(0,1fr)_272px]'
                  : 'grid-rows-[auto_0fr] @4xl:grid-rows-none @4xl:grid-cols-[minmax(0,1fr)_0px]',
              )}
            >
              <DecisionBrief
                card={currentCard}
                annotations={annotations}
                onInspectEvidence={setInspectedEvidence}
                onQuickAnnotate={async (quote) => {
                  setAnnMode(true);
                  await handleAddAnnotation({ text: '请核查此处依据', quote });
                }}
              />
              <div
                aria-hidden={!annMode}
                className={cn(
                  'min-h-0 min-w-0 overflow-hidden transition-opacity duration-[var(--dur-base)] ease-[var(--ease-out)]',
                  annMode ? 'opacity-100' : 'pointer-events-none opacity-0',
                )}
              >
                <AnnotationRail
                  annotations={annotations}
                  busy={annBusy}
                  onAdd={handleAddAnnotation}
                  onToggleStatus={handleToggleAnnStatus}
                />
              </div>
            </div>
          )}
        </div>

        {tab === 'brief' && currentCard ? (
          <SignoffBar
            card={currentCard}
            openAnnotationsCount={openAnnotationsCount}
            hitlBusy={hitlBusy}
            hitlMsg={hitlMsg}
            onHitl={(status) => void handleHitl(status)}
          />
        ) : null}

        <EvidenceDrawer
          evidence={inspectedEvidence as EvidenceItem | null}
          onClose={() => setInspectedEvidence(null)}
        />
      </div>
    </section>
  );
};
