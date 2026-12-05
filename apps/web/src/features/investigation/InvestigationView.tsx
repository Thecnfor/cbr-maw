import { A2uiSurfaceRenderer, useA2uiStore } from '@cbr-maw/a2ui-react';
import { Attachment01Icon, ChartLineData01Icon, File02Icon } from '@hugeicons/core-free-icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { ChevronDown, ChevronUp, Clock, FileUp, MessageSquare, Play, ShieldAlert, X } from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AgentPromptBar } from '../../components/AgentPromptBar';
import type {
  PromptBarCommand,
  PromptBarModel,
  PromptBarSendDetail,
  PromptBarSource,
} from '../../components/PromptBar';
import { SituationSpecularButton } from '../../components/SituationSpecularButton';
import { Alert, AlertTitle } from '../../components/ui/alert';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/ui/select';
import { Separator } from '../../components/ui/separator';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../../components/ui/tooltip';
import {
  addAnnotation,
  addReview,
  fetchAgentRuntime,
  fetchAnnotations,
  fetchInvestigation,
  fetchRunEvents,
  runInvestigationStream,
  streamScholarChat,
  submitA2uiAction,
  submitHitl,
  uploadDroppedFile,
} from '../../lib/api';
import { useSetSpace } from '../../lib/nav';
import type { Search } from '../../router';
import { useCaseStore } from '../../store/case';
import { useRegisterPageContext } from '../../store/pageContext';
import { useRunStore } from '../../store/run';
import '../situation/styles/situation-theme.css';
import { DecisionDossier, DecisionHero } from './DecisionDossier';
import { EvidenceDrawer } from './EvidenceDrawer';
import { getRiskMeta } from './investigationUtils';
import { ProcessBoard } from './ProcessBoard';

const MODE_OPTIONS = [
  { value: 'collaborative', label: '三方协同分析 (R0–R5)' },
  { value: 'independent', label: '三方独立对照' },
  { value: 'single', label: '单视角基准' },
] as const;

const PROMPT_CHIPS = ['主要分歧是什么？', '哪些证据最关键？', '接下来怎么应对？'] as const;

const INVESTIGATION_COMMANDS: PromptBarCommand[] = [
  { key: 'divergence', name: '/分歧', description: '梳理监管、机构与投资者三方主要分歧' },
  { key: 'evidence', name: '/证据', description: '提炼当前结论最关键的量化与文献证据' },
  { key: 'action', name: '/应对', description: '给出下一步监测与风控应对建议' },
];

export const InvestigationView: React.FC = () => {
  const setSpace = useSetSpace();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const {
    asOf,
    setAsOf,
    analysisMode,
    setAnalysisMode,
    currentCard,
    setCurrentCard,
    inspectedEvidence,
    setInspectedEvidence,
  } = useCaseStore();

  const {
    isRunning,
    setIsRunning,
    runEvents,
    pushRunEvent,
    setRunEvents,
    clearRunEvents,
    chatTurns,
    addChatTurn,
    appendToLastAssistant,
    flushChat,
  } = useRunStore();

  const applyA2ui = useA2uiStore((s) => s.applyMessage);
  const search = useSearch({ strict: false }) as Partial<Search>;

  const [dragging, setDragging] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [annBusy, setAnnBusy] = useState(false);
  const [reviewComment, setReviewComment] = useState('');
  const [hitlBusy, setHitlBusy] = useState(false);
  const [hitlMsg, setHitlMsg] = useState<string | null>(null);
  const [chatCollapsed, setChatCollapsed] = useState(false);
  const [chatBusy, setChatBusy] = useState(false);

  const runAbort = useRef<AbortController | null>(null);
  const chatAbort = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const attachResolverRef = useRef<((name: string | undefined) => void) | null>(null);

  const runId = currentCard?.run_id;
  const activeStage = isRunning ? runEvents[runEvents.length - 1]?.stage : undefined;

  useRegisterPageContext(
    'investigation',
    currentCard ? `研判 ${currentCard.run_id.slice(-8)}` : '协同研判',
    currentCard
      ? [
          { label: '定级', value: getRiskMeta(currentCard.risk_level).short },
          {
            label: 'CFSI',
            value: typeof currentCard.cfsi_value === 'number' ? currentCard.cfsi_value.toFixed(1) : '—',
          },
          { label: '冲突', value: String(currentCard.verification.unresolved_conflicts) },
          { label: '证据', value: String(currentCard.evidence.length) },
        ]
      : [{ label: '时点', value: new Date(asOf).toLocaleDateString('zh-CN') }],
  );

  const runtimeQuery = useQuery({
    queryKey: ['agent-runtime'],
    queryFn: fetchAgentRuntime,
    staleTime: 60_000,
  });

  const { data: annData } = useQuery({
    queryKey: ['annotations', runId],
    queryFn: () => fetchAnnotations(runId as string),
    enabled: Boolean(runId),
  });
  const annList = annData?.annotations ?? [];

  const { data: linkedCard } = useQuery({
    queryKey: ['investigation', search.run],
    queryFn: () => fetchInvestigation(search.run as string),
    enabled: Boolean(search.run) && currentCard?.run_id !== search.run,
  });
  React.useEffect(() => {
    if (linkedCard) setCurrentCard(linkedCard);
  }, [linkedCard, setCurrentCard]);

  const { data: historicalEvents } = useQuery({
    queryKey: ['run-events', search.run],
    queryFn: () => fetchRunEvents(search.run as string),
    enabled: Boolean(search.run) && !isRunning,
    staleTime: 60_000,
  });
  React.useEffect(() => {
    if (historicalEvents && !isRunning) setRunEvents(historicalEvents);
  }, [historicalEvents, isRunning, setRunEvents]);

  React.useEffect(() => {
    if (!currentCard?.run_id) return;
    if (search.run === currentCard.run_id) return;
    void navigate({
      to: '/$space',
      params: { space: 'investigation' },
      search: (prev: Partial<Search>) => ({ ...prev, run: currentCard.run_id }),
      replace: true,
    });
  }, [currentCard?.run_id, search.run, navigate]);

  const jumpSection = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleRunInvestigation = async () => {
    const controller = new AbortController();
    runAbort.current = controller;
    setIsRunning(true);
    setRunError(null);
    clearRunEvents();
    try {
      await runInvestigationStream({
        asOf,
        mode: analysisMode,
        signal: controller.signal,
        onEvent: (ev) => pushRunEvent(ev),
        onCard: (card) => setCurrentCard(card),
        onError: (msg) => setRunError(msg),
      });
    } catch (err) {
      if (!controller.signal.aborted) {
        setRunError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      runAbort.current = null;
      setIsRunning(false);
      flushChat();
    }
  };

  const handleCancelRun = () => {
    runAbort.current?.abort();
    runAbort.current = null;
    setIsRunning(false);
    setRunError('已停止本次研判（已生成的进度和证据已保留）。');
  };

  const handleAddAnnotation = async (text: string): Promise<boolean> => {
    if (!currentCard || !text.trim()) return false;
    setAnnBusy(true);
    try {
      const res = await addAnnotation(currentCard.run_id, {
        target: 'card',
        target_id: currentCard.run_id,
        text: text.trim(),
      });
      if (res.ok) {
        await queryClient.invalidateQueries({ queryKey: ['annotations', currentCard.run_id] });
        return true;
      }
      setRunError(res.error ?? '标注保存失败');
      return false;
    } finally {
      setAnnBusy(false);
    }
  };

  const handleHitl = async (status: 'approved' | 'rejected' | 'overridden') => {
    if (!currentCard) return;
    setHitlBusy(true);
    setHitlMsg(null);
    try {
      await addReview(currentCard.run_id, { decision: status, comment: reviewComment });
      const res = await submitHitl(currentCard.run_id, status);
      if ('error' in res) {
        setHitlMsg(res.error);
      } else {
        setCurrentCard(res);
        setHitlMsg('复核结果已保存');
      }
    } catch (err) {
      setHitlMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setHitlBusy(false);
    }
  };

  const handleSendChat = async (questionText: string) => {
    const q = questionText.trim();
    if (!q || chatBusy) return;
    if (chatCollapsed) setChatCollapsed(false);
    addChatTurn({ id: `u_${Date.now()}`, role: 'user', content: q });
    addChatTurn({ id: `a_${Date.now()}`, role: 'assistant', content: '' });

    let latestSurfaceId: string | undefined;
    const controller = new AbortController();
    chatAbort.current = controller;
    setChatBusy(true);
    try {
      await streamScholarChat({
        question: q,
        contextCard: currentCard,
        history: chatTurns.map((t) => ({ role: t.role, content: t.content })),
        signal: controller.signal,
        onDelta: (d) => appendToLastAssistant(d),
        onA2ui: (msg) => {
          if (msg.type === 'createSurface') latestSurfaceId = msg.surfaceId;
          applyA2ui(msg);
          if (latestSurfaceId) appendToLastAssistant('', latestSurfaceId);
        },
        onError: (msg) => appendToLastAssistant(`\n[错误] ${msg}`),
      });
    } catch (err) {
      if (controller.signal.aborted) appendToLastAssistant('\n[已停止生成]');
      else appendToLastAssistant(`\n[错误] ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      chatAbort.current = null;
      setChatBusy(false);
      flushChat();
    }
  };

  const stopChat = () => chatAbort.current?.abort();

  const models = useMemo<PromptBarModel[]>(() => {
    const m = runtimeQuery.data?.model;
    if (!m) return [];
    return [{ key: m, name: m, tag: runtimeQuery.data?.harness === 'pi' ? 'Agent' : '内置' }];
  }, [runtimeQuery.data]);

  const promptSources = useMemo<PromptBarSource[]>(
    () => [
      {
        key: 'files',
        name: '上传资料文件',
        description: '导入 CSV / Excel / PDF 至资料库',
        icon: Attachment01Icon,
        attach: true,
      },
      {
        key: 'investigation',
        name: '当前研判',
        description: currentCard ? `研判 #${currentCard.run_id.slice(-8)}` : '尚未生成研判结论',
        icon: File02Icon,
      },
      {
        key: 'evidence',
        name: '证据链',
        description: currentCard
          ? `引用 ${currentCard.evidence.length} 条可追溯证据`
          : '引用当前研判的量化内核证据',
        icon: ChartLineData01Icon,
      },
    ],
    [currentCard],
  );

  const handleAttach = () =>
    new Promise<string | undefined>((resolve) => {
      attachResolverRef.current?.(undefined);
      attachResolverRef.current = resolve;
      fileInputRef.current?.click();
    });

  useEffect(() => {
    const inputEl = fileInputRef.current;
    if (!inputEl) return undefined;
    const onCancel = () => {
      attachResolverRef.current?.(undefined);
      attachResolverRef.current = null;
    };
    inputEl.addEventListener('cancel', onCancel);
    return () => {
      inputEl.removeEventListener('cancel', onCancel);
      attachResolverRef.current?.(undefined);
      attachResolverRef.current = null;
    };
  }, []);

  const handleFilePicked = async (file: File | undefined) => {
    const resolve = attachResolverRef.current;
    attachResolverRef.current = null;
    if (!file) {
      resolve?.(undefined);
      return;
    }
    try {
      const res = await uploadDroppedFile(file);
      if (res.error) {
        if (chatCollapsed) setChatCollapsed(false);
        addChatTurn({
          id: `a_file_err_${Date.now()}`,
          role: 'assistant',
          content: `资料上传失败：${res.error}`,
        });
        resolve?.(undefined);
        return;
      }
      void queryClient.invalidateQueries({ queryKey: ['library-sources'] });
      void queryClient.invalidateQueries({ queryKey: ['agent-memory'] });
      resolve?.(file.name);
    } catch (err) {
      if (chatCollapsed) setChatCollapsed(false);
      addChatTurn({
        id: `a_file_err_${Date.now()}`,
        role: 'assistant',
        content: `资料上传失败：${err instanceof Error ? err.message : String(err)}`,
      });
      resolve?.(undefined);
    }
  };

  const handlePromptSend = (text: string, detail: PromptBarSendDetail) => {
    const trimmed = text.trim();
    if (detail.attachments.length === 0) {
      if (trimmed === '/分歧') {
        void handleSendChat('主要分歧是什么？');
        return;
      }
      if (trimmed === '/证据') {
        void handleSendChat('哪些证据最关键？');
        return;
      }
      if (trimmed === '/应对') {
        void handleSendChat('接下来怎么应对？');
        return;
      }
    }
    const attachNote = detail.attachments.length > 0 ? `[已附资料: ${detail.attachments.join(', ')}]\n` : '';
    const body = trimmed || '请解析并结合我刚刚上传的资料对当前研判进行分析。';
    void handleSendChat(`${attachNote}${body}`);
  };

  const ingestFile = async (file: File) => {
    if (chatCollapsed) setChatCollapsed(false);
    addChatTurn({ id: `u_file_${Date.now()}`, role: 'user', content: `上传资料：《${file.name}》` });
    const res = await uploadDroppedFile(file);
    void queryClient.invalidateQueries({ queryKey: ['library-sources'] });
    addChatTurn({
      id: `a_file_${Date.now()}`,
      role: 'assistant',
      content: res.summary ?? '文件已处理。',
    });
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) await ingestFile(file);
  };

  return (
    <TooltipProvider>
      <section
        aria-label="协同研判开放画布"
        data-accessibility="enhanced"
        className="light-web-theme relative h-full overflow-y-auto"
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => void handleDrop(e)}
      >
        {/* 全屏拖放提示覆盖层 */}
        {dragging ? (
          <div className="pointer-events-none fixed inset-6 z-40 flex items-center justify-center rounded-[var(--ds-radius-card)] border-2 border-dashed border-[var(--ds-color-accent)] bg-[var(--ds-color-drag-scrim)]">
            <div className="flex h-[120px] w-[320px] flex-col items-center justify-center gap-1.5 rounded-[var(--ds-radius-card)] border border-[var(--ds-color-border-subtle)] bg-[var(--ds-color-surface)] px-4 text-center shadow-[var(--ds-shadow-subtle)]">
              <FileUp className="size-7 text-[var(--ds-color-accent)]" />
              <span className="text-[13px] font-semibold text-[var(--ds-color-heading)]">
                松开鼠标即可导入并整理资料
              </span>
              <span className="text-[11px] text-[var(--ds-color-text-muted)]">CSV / Excel / PDF / 文本</span>
            </div>
          </div>
        ) : null}

        {/* Zone A: 粘性控制顶栏 (H: 56px) */}
        <header className="sticky top-0 z-20 border-b border-[var(--ds-color-border-subtle)] bg-[var(--ds-color-header-bg)] backdrop-blur-sm">
          <div className="mx-auto flex min-h-[56px] max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-2 sm:px-6">
            <div className="flex min-w-0 flex-wrap items-center gap-2.5">
              <h1 className="shrink-0 font-[family-name:var(--ds-font-ui)] text-[22px] leading-7 font-semibold tracking-[var(--ds-letter-spacing-heading)] text-[var(--ds-color-heading)]">
                协同研判
              </h1>

              <div className="flex h-8 w-[180px] items-center gap-1.5 rounded-[var(--ds-radius-button)] border border-[var(--ds-color-border-subtle)] bg-[var(--ds-color-canvas)] px-2.5 text-[12px] text-[var(--ds-color-text-secondary)] tabular-nums">
                <Clock className="size-3.5 shrink-0 text-[var(--ds-color-accent)]" />
                <span className="truncate">
                  {new Date(asOf).toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })}
                </span>
              </div>

              <SituationSpecularButton
                variant="ghost"
                size="sm"
                className="h-7 min-w-[68px]"
                onClick={() => setAsOf(new Date().toISOString())}
              >
                切回当前
              </SituationSpecularButton>

              <Separator orientation="vertical" className="mx-0.5 hidden h-4 sm:block" />

              <Select value={analysisMode} onValueChange={(v) => setAnalysisMode(v as typeof analysisMode)}>
                <SelectTrigger aria-label="选择分析模式" className="h-8 w-[196px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="light-web-theme" data-accessibility="enhanced">
                  {MODE_OPTIONS.map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              {isRunning && activeStage ? (
                <Badge variant="purple" className="h-6 min-w-[88px] justify-center">
                  正在执行 {activeStage}
                </Badge>
              ) : null}

              {isRunning ? (
                <SituationSpecularButton
                  variant="destructive"
                  className="h-[34px] min-w-[76px]"
                  onClick={handleCancelRun}
                >
                  <X className="size-3.5" />
                  取消
                </SituationSpecularButton>
              ) : null}

              <SituationSpecularButton
                className="h-[34px] min-w-[136px]"
                disabled={isRunning}
                onClick={() => void handleRunInvestigation()}
              >
                <Play className="size-3.5" />
                {isRunning ? '正在分析…' : '开始研判'}
              </SituationSpecularButton>
            </div>
          </div>
        </header>

        {/* 开放式纵向画布 (max-w-1440px, 流畅单轴阅读与操作流) */}
        <main className="mx-auto w-full max-w-[1440px] space-y-5 px-4 py-4 sm:px-6 sm:py-5">
          {runError ? (
            <Alert variant="warning" className="min-h-[44px] justify-between">
              <div className="flex items-center gap-2">
                <ShieldAlert className="size-4 shrink-0 text-[var(--ds-color-badge-orange)]" />
                <AlertTitle className="text-[13px]">{runError}</AlertTitle>
              </div>
              <SituationSpecularButton
                variant="outline"
                size="sm"
                className="h-7 shrink-0"
                onClick={() => setSpace('settings')}
              >
                前往设置
              </SituationSpecularButton>
            </Alert>
          ) : null}

          {/* Zone B: 核心结论 Hero 与快捷定位带 */}
          <DecisionHero
            card={currentCard}
            onJumpSection={jumpSection}
            onOpenResearch={() => setSpace('experiments')}
          />

          {/* Zone C: R0–R5 协同推演过程板 (开放高度流) */}
          <div id="investigation-process" className="scroll-mt-[72px]">
            <ProcessBoard events={runEvents} card={currentCard} isRunning={isRunning} />
          </div>

          {/* Zone D: 开放式追问与 A2UI 协作区 (随消息自然展开, 无外层卡片墙) */}
          <section
            id="investigation-chat"
            aria-label="追问与 A2UI 对话"
            className={`scroll-mt-[72px] space-y-3 ${
              currentCard ? 'border-b border-[var(--ds-color-border-subtle)] pb-6' : ''
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <MessageSquare className="size-4 shrink-0 text-[var(--ds-color-accent)]" />
                <h2 className="font-[family-name:var(--ds-font-ui)] text-[15px] font-semibold text-[var(--ds-color-heading)]">
                  追问与交互分析
                </h2>
                {chatTurns.length > 0 ? (
                  <Badge variant="secondary" className="h-5 px-2 text-[11px]">
                    {chatTurns.length} 条消息
                  </Badge>
                ) : null}
                <span className="hidden truncate text-[12px] text-[var(--ds-color-text-muted)] md:inline">
                  针对当前结论继续提问，或直接把 CSV / Excel / PDF 拖进页面补充资料
                </span>
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                {PROMPT_CHIPS.map((p) => (
                  <Button
                    key={p}
                    variant="secondary"
                    size="xs"
                    className="h-6 rounded-full px-2.5 text-[11px]"
                    onClick={() => void handleSendChat(p)}
                  >
                    {p}
                  </Button>
                ))}

                {chatTurns.length > 0 ? (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="ghost"
                        size="xs"
                        className="h-7 px-2"
                        aria-label={chatCollapsed ? '展开对话记录' : '收起对话记录'}
                        onClick={() => setChatCollapsed((v) => !v)}
                      >
                        {chatCollapsed ? (
                          <>
                            <ChevronDown className="size-3.5" />
                            展开对话
                          </>
                        ) : (
                          <>
                            <ChevronUp className="size-3.5" />
                            收起对话
                          </>
                        )}
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent className="light-web-theme" data-accessibility="enhanced">
                      {chatCollapsed ? '展开对话记录' : '折叠对话记录，只保留输入框'}
                    </TooltipContent>
                  </Tooltip>
                ) : null}
              </div>
            </div>

            {chatTurns.length > 0 && !chatCollapsed ? (
              <div className="space-y-2.5">
                {chatTurns.map((t) => (
                  <div
                    key={t.id}
                    className={
                      t.role === 'user'
                        ? 'ml-auto max-w-[82%] rounded-[var(--ds-radius-panel)] border border-[var(--ds-color-accent-border)] bg-[var(--ds-color-accent-subtle)] px-3.5 py-2.5 text-[13px] leading-[21px] text-[var(--ds-color-heading)]'
                        : 'max-w-[92%] rounded-[var(--ds-radius-panel)] border border-[var(--ds-color-border-subtle)] bg-[var(--ds-color-canvas)] px-3.5 py-2.5 text-[13px] leading-[21px] text-[var(--ds-color-text-secondary)]'
                    }
                  >
                    <div className="whitespace-pre-wrap">{t.content || '…'}</div>
                    {t.surfaceId ? (
                      <div className="mt-2.5">
                        <A2uiSurfaceRenderer
                          surfaceId={t.surfaceId}
                          onAction={async (actionId, idempotencyKey) => {
                            const res = await submitA2uiAction(actionId, idempotencyKey);
                            addChatTurn({
                              id: `a_act_${Date.now()}`,
                              role: 'assistant',
                              content: res?.deduplicated
                                ? `操作 ${actionId} 此前已执行过，本次未重复提交。`
                                : `操作 ${actionId} 已完成。`,
                            });
                          }}
                        />
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : null}

            {/* 宽幅输入栏 (始终就绪) */}
            <div>
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.xlsx,.xls,.pdf,.txt,.md,.json"
                className="hidden"
                aria-label="选择上传资料文件"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  void handleFilePicked(file);
                }}
              />

              <AgentPromptBar
                placeholder="就当前结论或证据继续提问… 输入 @ 引用上下文，/ 使用快捷指令"
                sources={promptSources}
                commands={INVESTIGATION_COMMANDS}
                models={models}
                efforts={[]}
                busy={chatBusy}
                onSend={handlePromptSend}
                onStop={stopChat}
                onAttach={handleAttach}
              />
            </div>
          </section>

          {/* Zone E: 开放式结构化决策档案流 (三主体 → 分歧 → 置信度与核验 → HITL 与标注) */}
          <DecisionDossier
            card={currentCard}
            annotations={annList}
            reviewComment={reviewComment}
            setReviewComment={setReviewComment}
            hitlBusy={hitlBusy}
            hitlMsg={hitlMsg}
            onHitl={(status) => void handleHitl(status)}
            annBusy={annBusy}
            onAddAnnotation={handleAddAnnotation}
            onInspectEvidence={(item) => setInspectedEvidence(item)}
            onRerun={() => void handleRunInvestigation()}
            onGoLibrary={() => setSpace('library')}
            onGoSettings={() => setSpace('settings')}
          />
        </main>

        {/* 右侧按需滑出证据溯源抽屉 */}
        <EvidenceDrawer evidence={inspectedEvidence} onClose={() => setInspectedEvidence(null)} />
      </section>
    </TooltipProvider>
  );
};
