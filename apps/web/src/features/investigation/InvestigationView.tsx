import { A2uiSurfaceRenderer, useA2uiStore } from '@cbr-maw/a2ui-react';
import { Alert, Button, Field, IconButton, riskMeta, Select, Tooltip } from '@cbr-maw/design-system';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { FileUp, Play, Send, ShieldAlert, X } from 'lucide-react';
import React, { useRef, useState } from 'react';
import {
  addAnnotation,
  addReview,
  fetchAnnotations,
  fetchInvestigation,
  fetchRunEvents,
  runInvestigationStream,
  streamAgentChat,
  submitA2uiAction,
  submitHitl,
  uploadDroppedFile,
} from '../../lib/api';
import { makeEvidenceResolver } from '../../lib/evidenceResolver';
import { useSetSpace } from '../../lib/nav';
import type { Search } from '../../router';
import { useAgentSessionStore } from '../../store/agentSession';
import { useCaseStore } from '../../store/case';
import { useRegisterPageContext, useRegisterViewContext } from '../../store/pageContext';
import { useRunStore } from '../../store/run';
import { DecisionDossier } from './DecisionDossier';
import { EvidenceDrawer } from './EvidenceDrawer';
import { ProcessBoard } from './ProcessBoard';

const MODE_OPTIONS = [
  { value: 'collaborative', label: '三主体协同 (R0–R5)' },
  { value: 'independent', label: '三主体独立对照' },
  { value: 'single', label: '单智能体基准' },
] as const;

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

  const activeSessionId = useAgentSessionStore((s) => s.activeSessionId);
  const setActiveSessionId = useAgentSessionStore((s) => s.setActiveSessionId);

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

  const [input, setInput] = useState('');
  const [dragging, setDragging] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [annBusy, setAnnBusy] = useState(false);
  const [reviewComment, setReviewComment] = useState('');
  const [hitlBusy, setHitlBusy] = useState(false);
  const [hitlMsg, setHitlMsg] = useState<string | null>(null);
  const runAbort = useRef<AbortController | null>(null);
  const chatAbort = useRef<AbortController | null>(null);

  const runId = currentCard?.run_id;

  useRegisterPageContext(
    'investigation',
    currentCard ? `研判 ${currentCard.run_id.slice(-8)}` : '协同研判',
    currentCard
      ? [
          { label: '定级', value: riskMeta(currentCard.risk_level).short },
          {
            label: 'CFSI',
            value: typeof currentCard.cfsi_value === 'number' ? currentCard.cfsi_value.toFixed(1) : '—',
          },
          { label: '冲突', value: String(currentCard.verification.unresolved_conflicts) },
          { label: '证据', value: String(currentCard.evidence.length) },
        ]
      : [{ label: '时点', value: new Date(asOf).toLocaleDateString('zh-CN') }],
  );

  // 结构化视图上下文：屏幕上正在展示的研判与选中证据，供 Copilot 精准引用。
  useRegisterViewContext({
    resources: currentCard ? [`run://${currentCard.run_id}`] : [],
    selection: inspectedEvidence ? { kind: 'evidence', uri: `ev://${inspectedEvidence.evidence_id}` } : null,
  });

  const { data: annData } = useQuery({
    queryKey: ['annotations', runId],
    queryFn: () => fetchAnnotations(runId as string),
    enabled: Boolean(runId),
  });
  const annList = annData?.annotations ?? [];

  // 深链接 ?run=xxx：直接打开某次研判。
  const { data: linkedCard } = useQuery({
    queryKey: ['investigation', search.run],
    queryFn: () => fetchInvestigation(search.run as string),
    enabled: Boolean(search.run) && currentCard?.run_id !== search.run,
  });
  React.useEffect(() => {
    if (linkedCard) setCurrentCard(linkedCard);
  }, [linkedCard, setCurrentCard]);

  // 历史过程回放：打开旧研判时把服务端落盘的 RunEvent 重新装回过程板。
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
    setRunError('已取消本次研判（已产生的事件与证据保留）。');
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
        setHitlMsg('裁决已写入审计链');
      }
    } catch (err) {
      setHitlMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setHitlBusy(false);
    }
  };

  const handleSendChat = async (questionText?: string) => {
    const q = (questionText ?? input).trim();
    if (!q) return;
    if (!questionText) setInput('');
    addChatTurn({ id: `u_${Date.now()}`, role: 'user', content: q });
    addChatTurn({ id: `a_${Date.now()}`, role: 'assistant', content: '' });

    let latestSurfaceId: string | undefined;
    const controller = new AbortController();
    chatAbort.current = controller;
    try {
      await streamAgentChat({
        sessionId: activeSessionId ?? undefined,
        question: q,
        contextCard: currentCard,
        asOf,
        history: chatTurns.map((t) => ({ role: t.role, content: t.content })),
        signal: controller.signal,
        onSession: (session) => setActiveSessionId(session.id),
        onTool: () => undefined,
        onDelta: (d) => appendToLastAssistant(d),
        onA2ui: (msg) => {
          if (msg.type === 'createSurface') latestSurfaceId = msg.surfaceId;
          applyA2ui(msg);
          if (latestSurfaceId) appendToLastAssistant('', latestSurfaceId);
        },
        onDone: () => undefined,
        onError: (msg) => appendToLastAssistant(`\n[错误] ${msg}`),
      });
    } catch (err) {
      if (controller.signal.aborted) appendToLastAssistant('\n[已停止生成]');
      else appendToLastAssistant(`\n[错误] ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      chatAbort.current = null;
      flushChat();
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    addChatTurn({ id: `u_file_${Date.now()}`, role: 'user', content: `上传资料：《${file.name}》` });
    const res = await uploadDroppedFile(file);
    addChatTurn({
      id: `a_file_${Date.now()}`,
      role: 'assistant',
      content: res.summary ?? '文件已处理。',
    });
  };

  return (
    <section
      aria-label="研判工作台"
      className="relative flex h-full w-full flex-col overflow-hidden"
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => void handleDrop(e)}
    >
      {dragging && (
        <div className="pointer-events-none absolute inset-0 z-[var(--z-overlay)] flex items-center justify-center border-2 border-dashed border-[var(--info-solid)] bg-[var(--surface-sunken)]/90">
          <div className="flex flex-col items-center gap-2 text-center">
            <FileUp className="size-7 text-[var(--info-ink)]" strokeWidth={1.5} />
            <span className="text-dense font-medium text-[var(--info-ink)]">
              松开即可交由 Agent 清洗并入库
            </span>
            <span className="text-meta text-[var(--text-tertiary)]">CSV / Excel / PDF / 文本</span>
          </div>
        </div>
      )}

      {/* 上下文条：档案、时点、模式、唯一主动作 */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--surface-base)] px-3 py-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="text-meta text-[var(--text-tertiary)]">时点</span>
          <span className="text-dense tabular-nums text-[var(--text-secondary)]">
            {new Date(asOf).toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })}
          </span>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-meta"
            onClick={() => setAsOf(new Date().toISOString())}
          >
            回到当前
          </Button>

          <span className="mx-0.5 h-4 w-px bg-[var(--border-subtle)]" aria-hidden />

          <span className="text-meta text-[var(--text-tertiary)]">协作模式</span>
          <Select
            value={analysisMode}
            onValueChange={(v) => setAnalysisMode(v as typeof analysisMode)}
            ariaLabel="协作模式"
            size="sm"
            options={MODE_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
          />
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {isRunning ? (
            <Button variant="danger" size="md" onClick={handleCancelRun}>
              <X className="size-3" strokeWidth={1.8} />
              取消
            </Button>
          ) : null}
          <Button
            variant="primary"
            size="md"
            onClick={() => void handleRunInvestigation()}
            loading={isRunning}
          >
            {!isRunning && <Play className="size-3" strokeWidth={1.8} />}
            {isRunning ? '协同推演中' : '开始协同研判'}
          </Button>
        </div>
      </div>

      {runError ? (
        <Alert
          tone="danger"
          className="mx-3 mt-2 shrink-0"
          icon={<ShieldAlert className="size-4" strokeWidth={1.6} />}
          title={runError}
          action={
            <Button variant="secondary" size="sm" onClick={() => setSpace('settings')}>
              前往设置
            </Button>
          }
        />
      ) : null}

      <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto xl:grid-cols-[minmax(0,1fr)_440px] xl:overflow-hidden">
        <div className="flex min-h-0 flex-col xl:h-full">
          <div className="h-[420px] shrink-0 p-3 xl:h-auto xl:min-h-0 xl:flex-1 xl:overflow-hidden">
            <ProcessBoard events={runEvents} card={currentCard} isRunning={isRunning} />
          </div>

          {/* 底部对话：追问与 A2UI 卡片 */}
          <div className="flex h-[250px] shrink-0 flex-col border-t border-[var(--border-subtle)] bg-[var(--surface-base)]">
            <div className="flex shrink-0 items-center justify-between gap-2 px-3 py-1.5">
              <div className="flex items-center gap-2">
                <span className="text-meta font-medium text-[var(--text-secondary)]">对话</span>
                <span className="text-meta text-[var(--text-tertiary)]">
                  追问结论与证据，回答会渲染成可交互卡片
                </span>
              </div>
              {chatTurns.length === 0 ? (
                <div className="flex max-w-[55%] flex-wrap justify-end gap-1">
                  {['解释主要分歧', '哪些证据最关键', '给出下一步行动'].map((p) => (
                    <Button
                      key={p}
                      variant="secondary"
                      size="sm"
                      onClick={() => void handleSendChat(p)}
                      className="h-6 rounded-full px-2 text-meta"
                    >
                      {p}
                    </Button>
                  ))}
                </div>
              ) : null}
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-2">
              {chatTurns.length === 0 ? (
                <p className="text-dense leading-relaxed text-pretty text-[var(--text-tertiary)]">
                  运行研判后，追问与可交互卡片会出现在这里。数字与结论都可以点开证据编号核对来源。
                </p>
              ) : (
                <div className="space-y-2">
                  {chatTurns.map((t) => (
                    <div
                      key={t.id}
                      className={
                        t.role === 'user'
                          ? 'ml-10 rounded-lg border border-[var(--border-default)] bg-[var(--surface-elevated)] px-2.5 py-2 text-dense leading-relaxed text-[var(--text-primary)]'
                          : 'mr-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-inset)] px-2.5 py-2 text-dense leading-relaxed text-[var(--text-secondary)]'
                      }
                    >
                      <div className="whitespace-pre-wrap text-pretty">{t.content || '…'}</div>
                      {t.surfaceId ? (
                        <A2uiSurfaceRenderer
                          surfaceId={t.surfaceId}
                          resolveEvidence={makeEvidenceResolver(currentCard)}
                          onAction={async (actionId, idempotencyKey) => {
                            const res = await submitA2uiAction(actionId, idempotencyKey);
                            addChatTurn({
                              id: `a_act_${Date.now()}`,
                              role: 'assistant',
                              content: res?.deduplicated
                                ? `动作 ${actionId} 此前已执行（幂等键命中，未重复执行）。`
                                : `动作 ${actionId} 已执行。`,
                            });
                          }}
                        />
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="shrink-0 border-t border-[var(--border-subtle)] p-2">
              <div className="flex items-center gap-2 rounded-lg border border-[var(--border-default)] bg-[var(--surface-inset)] py-1 pl-3 pr-1.5 transition-colors duration-[var(--dur-fast)] focus-within:border-[var(--border-strong)] focus-within:ring-1 focus-within:ring-[var(--focus-ring)]">
                <Field
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void handleSendChat();
                    }
                  }}
                  aria-label="追问研判结论"
                  placeholder="追问结论与证据，或把 Excel / CSV / PDF 拖进窗口…"
                  className="w-full border-0 bg-transparent px-0 py-1.5 focus-visible:outline-none"
                />
                <Tooltip content="发送（Enter）" side="top">
                  <IconButton
                    label="发送"
                    onClick={() => void handleSendChat()}
                    disabled={!input.trim()}
                    className="bg-[var(--accent-primary)] text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] hover:text-[var(--accent-ink)] disabled:opacity-40"
                  >
                    <Send className="size-3.5" strokeWidth={1.8} />
                  </IconButton>
                </Tooltip>
              </div>
            </div>
          </div>
        </div>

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
          onOpenResearch={() => setSpace('experiments')}
        />
      </div>

      <EvidenceDrawer evidence={inspectedEvidence} onClose={() => setInspectedEvidence(null)} />
    </section>
  );
};
