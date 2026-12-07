import { Button, cn, Tooltip } from '@cbr-maw/design-system';
import { gsap } from 'gsap';
import { motion } from 'motion/react';
import type React from 'react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAgentSessionStore } from '../store/agentSession';
import { useChatStore } from '../store/chat';
import { useRunStore } from '../store/run';

/**
 * 标题栏里的研判 Agent 状态。
 *
 * 空闲时只是一个罗盘图标，不占视觉重量；运行中向左展开，指针缓慢扫动、
 * 外圈弧光顺时针追，并给出现阶段码与计时。中断态常驻，直到用户点开浮层
 * 或开始新一轮。这里不承载工作区健康度——那是侧栏底部「诊断」的职责。
 */

const PANEL_WIDTH = 280;
const GAP = 8;
const PIPELINE = ['R0', 'R1', 'R2', 'R3', 'R4', 'R5'] as const;

const STAGE_LABEL: Record<string, string> = {
  MI: '确定时点',
  MEMORY: '调取记忆',
  R0: '独立分析',
  R1: '证据共享',
  R2: '交叉核验',
  R3: '分歧识别',
  R4: '协调处置',
  R5: '交付核验',
  HITL: '等你裁决',
  ERROR: '本轮异常',
};

/** 阶段码只做技术对照，主标签用中文。 */
const PIPELINE_LABEL = ['分析', '共享', '核验', '分歧', '处置', '核验'] as const;

const STAGE_CHIP: Record<string, string> = {
  MI: '准备',
  MEMORY: '准备',
  HITL: '裁决',
  ERROR: '异常',
};

type PillState = 'idle' | 'running' | 'interrupted';

function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/** 自绘罗盘：一条可摆动的指针 + 一圈可旋转的弧光。 */
const CompassMark: React.FC<{ running: boolean; className?: string }> = ({ running, className }) => {
  const needleRef = useRef<SVGGElement>(null);
  const arcRef = useRef<SVGCircleElement>(null);

  useLayoutEffect(() => {
    if (!running || !needleRef.current) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const ctx = gsap.context(() => {
      gsap.fromTo(
        needleRef.current,
        { rotation: -28 },
        { rotation: 28, svgOrigin: '12 12', duration: 1.4, yoyo: true, repeat: -1, ease: 'sine.inOut' },
      );
      gsap.to(arcRef.current, {
        rotation: 360,
        svgOrigin: '12 12',
        duration: 2.8,
        repeat: -1,
        ease: 'none',
      });
    });
    return () => ctx.revert();
  }, [running]);

  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      className={cn('size-4 shrink-0', className)}
      aria-hidden
    >
      <circle cx="12" cy="12" r="10" strokeWidth={1.5} strokeOpacity={running ? 0.3 : 0.85} />
      {running ? (
        <g ref={arcRef}>
          <circle
            cx="12"
            cy="12"
            r="10"
            pathLength={100}
            strokeWidth={1.8}
            strokeLinecap="round"
            strokeDasharray="12 88"
          />
        </g>
      ) : null}
      <g ref={needleRef}>
        <path
          d="m16.24 7.76-1.804 5.411a2 2 0 0 1-1.265 1.265L7.76 16.24l1.804-5.411a2 2 0 0 1 1.265-1.265z"
          strokeWidth={1.5}
          strokeLinejoin="round"
        />
      </g>
    </svg>
  );
};

export interface AgentPillProps {
  /** 进入研判页查看本轮。 */
  onOpenRun: () => void;
  /** 清空当前轮次并从当前时点重新开始。 */
  onNewRun: () => void;
  /** 打开右侧 AI 工作台。 */
  onOpenAi: () => void;
}

export const AgentPill: React.FC<AgentPillProps> = ({ onOpenRun, onNewRun, onOpenAi }) => {
  const investigationRunning = useRunStore((s) => s.isRunning);
  const runEvents = useRunStore((s) => s.runEvents);

  // 胶囊要同时反映「研判」和「AI 工作台对话」两种运行态，
  // 否则在对话里提问时标题栏永远停在待命，动态胶囊不会展开。
  const activeSessionId = useAgentSessionStore((s) => s.activeSessionId);
  const chatRunning = useChatStore((s) =>
    activeSessionId ? Boolean(s.slices[activeSessionId]?.running) : false,
  );
  const chatStatus = useChatStore((s) =>
    activeSessionId ? (s.slices[activeSessionId]?.statusText ?? '') : '',
  );
  const chatPhase = useChatStore((s) =>
    activeSessionId ? (s.slices[activeSessionId]?.phase ?? 'idle') : 'idle',
  );
  const isRunning = investigationRunning || chatRunning;

  const [open, setOpen] = useState(false);
  const [interrupted, setInterrupted] = useState(false);
  const [pos, setPos] = useState({ left: 0, top: 0 });
  const [elapsed, setElapsed] = useState('00:00');

  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const startedAt = useRef<number | null>(null);
  const hadRunning = useRef(false);

  const currentStage = useMemo(() => {
    for (let i = runEvents.length - 1; i >= 0; i -= 1) {
      const stage = runEvents[i].stage;
      if (stage) return stage;
    }
    return null;
  }, [runEvents]);

  const completedStages = useMemo(
    () => new Set(runEvents.filter((e) => e.kind === 'stage_end' || e.kind === 'done').map((e) => e.stage)),
    [runEvents],
  );

  const lastMessage =
    !chatRunning || investigationRunning
      ? runEvents.length > 0
        ? runEvents[runEvents.length - 1].message
        : '还没有开始研判'
      : '当前会话正在处理';

  // 流结束时事件仍可能在 rAF 批里，延后一拍再判断是否真的完成。
  // 中断判定只针对研判；一次对话答完不算中断。
  useEffect(() => {
    if (investigationRunning) {
      hadRunning.current = true;
      setInterrupted(false);
      return;
    }
    if (!hadRunning.current) return;
    hadRunning.current = false;
    const timer = window.setTimeout(() => {
      const events = useRunStore.getState().runEvents;
      const last = events[events.length - 1];
      setInterrupted(last?.kind !== 'done');
    }, 120);
    return () => window.clearTimeout(timer);
  }, [investigationRunning]);

  useEffect(() => {
    if (!isRunning) {
      startedAt.current = null;
      return;
    }
    if (startedAt.current === null) startedAt.current = Date.now();
    const tick = () => setElapsed(formatElapsed(Date.now() - (startedAt.current ?? Date.now())));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [isRunning]);

  const state: PillState = isRunning ? 'running' : interrupted ? 'interrupted' : 'idle';
  const active = state !== 'idle';
  const chatWord = chatStatus || '思考中';
  const stateWord =
    state === 'running'
      ? investigationRunning
        ? '推演中'
        : chatWord
      : state === 'interrupted'
        ? '本轮中断'
        : '待命';
  const stageLabel =
    state === 'idle'
      ? '当前没有运行中的研判'
      : investigationRunning
        ? currentStage
          ? (STAGE_LABEL[currentStage] ?? currentStage)
          : '准备中'
        : chatStatus || '正在处理';
  const stageChip = investigationRunning
    ? currentStage
      ? (STAGE_CHIP[currentStage] ?? currentStage)
      : null
    : chatPhase === 'answering'
      ? '生成'
      : chatPhase === 'tool'
        ? '工具'
        : chatPhase === 'thinking'
          ? '思考'
          : null;
  const activeIndex = currentStage ? PIPELINE.indexOf(currentStage as (typeof PIPELINE)[number]) : -1;

  const dismiss = () => {
    setOpen(false);
    setInterrupted(false);
  };

  const openPanel = () => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const left = Math.min(Math.max(GAP, rect.right - PANEL_WIDTH), window.innerWidth - PANEL_WIDTH - GAP);
    const height = state === 'idle' ? 132 : 220;
    const top = Math.min(rect.bottom + GAP, Math.max(GAP, window.innerHeight - height - GAP));
    setPos({ left, top });
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return;
    const close = () => {
      setOpen(false);
      setInterrupted(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    const onViewportChange = () => close();
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('scroll', onViewportChange, true);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('scroll', onViewportChange, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const first = panelRef.current?.querySelector<HTMLButtonElement>('[data-agent-action]');
    first?.focus({ preventScroll: true });
  }, [open]);

  useLayoutEffect(() => {
    if (!open || !panelRef.current) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const ctx = gsap.context(() => {
      gsap.fromTo(
        '.agent-panel',
        { opacity: 0, y: -4, scale: 0.985 },
        { opacity: 1, y: 0, scale: 1, duration: 0.16, ease: 'power2.out' },
      );
      gsap.fromTo(
        '.agent-item',
        { opacity: 0, y: -2 },
        { opacity: 1, y: 0, duration: 0.18, stagger: 0.03, ease: 'power2.out', delay: 0.03 },
      );
    }, panelRef);
    return () => ctx.revert();
  }, [open]);

  const runAction = (fn: () => void) => () => {
    dismiss();
    fn();
  };

  const pill = (
    <motion.button
      layout
      transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
      ref={buttonRef}
      type="button"
      onClick={() => (open ? dismiss() : openPanel())}
      aria-label={`研判助手：${stateWord}`}
      aria-expanded={open}
      aria-haspopup="dialog"
      className={cn(
        'group inline-flex h-7 shrink-0 items-center justify-center rounded-full [-webkit-app-region:no-drag]',
        'transition-[background-color,border-color,color] duration-[var(--dur-fast)] ease-[var(--ease-out)]',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]',
        active
          ? 'gap-2 border pl-2 pr-2'
          : 'size-7 text-[var(--text-tertiary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--text-secondary)]',
        state === 'running' &&
          'border-[var(--border-default)] bg-[var(--surface-elevated)] text-[var(--text-primary)] hover:border-[var(--border-strong)]',
        state === 'interrupted' &&
          'border-[var(--danger-border)] bg-[var(--surface-elevated)] text-[var(--danger-ink)] hover:bg-[var(--danger-tint)]',
      )}
    >
      <CompassMark
        running={state === 'running'}
        className={state === 'running' ? 'text-[var(--text-primary)]' : undefined}
      />
      <span
        className={cn(
          'grid overflow-hidden transition-[grid-template-columns] duration-[var(--dur-base)] ease-[var(--ease-out)]',
          active ? 'grid-cols-[1fr]' : 'grid-cols-[0fr]',
        )}
        aria-hidden={!active}
      >
        <span className="flex min-w-0 items-center gap-1.5 overflow-hidden">
          <span className="min-w-16 whitespace-nowrap text-left text-dense font-medium transition-opacity duration-[var(--dur-fast)]">
            {stateWord}
          </span>
          {stageChip ? (
            <span className="whitespace-nowrap rounded-sm bg-[var(--surface-inset)] px-1 font-mono-code text-meta leading-4 text-[var(--text-secondary)]">
              {stageChip}
            </span>
          ) : null}
          {state === 'running' ? (
            <span className="whitespace-nowrap font-mono-code text-meta leading-4 tabular-nums text-[var(--text-tertiary)]">
              {elapsed}
            </span>
          ) : null}
        </span>
      </span>
      <span className="sr-only" role="status">
        {stateWord}
      </span>
    </motion.button>
  );

  return (
    <>
      <Tooltip
        content={
          state === 'running'
            ? '查看本轮研判'
            : state === 'interrupted'
              ? '本轮中断，点开看原因'
              : '研判助手，当前待命'
        }
        side="bottom"
      >
        {pill}
      </Tooltip>

      {open
        ? createPortal(
            <div ref={panelRef} className="fixed inset-0 z-[var(--z-overlay)]">
              <button
                type="button"
                aria-label="关闭"
                className="absolute inset-0 cursor-default"
                onClick={dismiss}
              />
              <div
                role="dialog"
                aria-label="研判助手状态"
                className="agent-panel absolute overflow-hidden rounded-xl border border-[var(--border-default)] bg-[var(--surface-overlay)] shadow-[var(--shadow-e2)]"
                style={{ left: pos.left, top: pos.top, width: PANEL_WIDTH }}
              >
                <div className="p-3">
                  <div className="flex items-baseline justify-between gap-2">
                    <span
                      className={cn(
                        'text-dense font-medium',
                        state === 'interrupted' ? 'text-[var(--danger-ink)]' : 'text-[var(--text-primary)]',
                      )}
                    >
                      {stateWord}
                    </span>
                    {state === 'running' ? (
                      <span className="font-mono-code text-meta tabular-nums text-[var(--text-tertiary)]">
                        {elapsed}
                      </span>
                    ) : null}
                  </div>

                  <div className="mt-0.5 text-meta text-[var(--text-secondary)]">{stageLabel}</div>

                  {state !== 'idle' ? (
                    <>
                      {investigationRunning || state === 'interrupted' ? (
                        <>
                          <div className="mt-2.5 flex items-center gap-1" aria-hidden>
                            {PIPELINE.map((code, index) => {
                              const isActive = state === 'running' && index === activeIndex;
                              const done = completedStages.has(code);
                              return (
                                <span
                                  key={code}
                                  className={cn(
                                    'h-1 flex-1 rounded-full',
                                    state === 'interrupted' && index === activeIndex
                                      ? 'bg-[var(--danger-solid)]'
                                      : isActive
                                        ? 'bg-[var(--text-primary)] motion-safe:animate-pulse motion-reduce:animate-none'
                                        : done
                                          ? 'bg-[var(--text-secondary)]'
                                          : 'bg-[var(--border-default)]',
                                  )}
                                />
                              );
                            })}
                          </div>
                          <div className="mt-1 flex justify-between font-mono-code text-meta leading-none text-[var(--text-tertiary)]">
                            {PIPELINE.map((code, index) => (
                              <span key={code}>{PIPELINE_LABEL[index]}</span>
                            ))}
                          </div>
                        </>
                      ) : null}

                      <div className="agent-item mt-2.5 flex items-start gap-1.5 border-t border-[var(--border-subtle)] pt-2">
                        <span
                          aria-hidden
                          className={cn(
                            'mt-[5px] size-1 shrink-0 rounded-full',
                            state === 'interrupted'
                              ? 'bg-[var(--danger-solid)]'
                              : 'bg-[var(--text-tertiary)]',
                          )}
                        />
                        <span className="line-clamp-2 text-meta leading-snug text-[var(--text-secondary)]">
                          {lastMessage}
                        </span>
                      </div>
                    </>
                  ) : null}
                </div>

                <div className="agent-item flex items-center gap-1.5 border-t border-[var(--border-subtle)] p-2">
                  {state === 'idle' ? (
                    <>
                      <Button
                        data-agent-action
                        variant="primary"
                        size="sm"
                        className="h-7 flex-1"
                        onClick={runAction(onNewRun)}
                      >
                        新开研判
                      </Button>
                      <Button variant="ghost" size="sm" className="h-7 flex-1" onClick={runAction(onOpenAi)}>
                        打开 AI 工作台
                      </Button>
                    </>
                  ) : investigationRunning ? (
                    <>
                      <Button
                        data-agent-action
                        variant="primary"
                        size="sm"
                        className="h-7 flex-1"
                        onClick={runAction(onOpenRun)}
                      >
                        进入研判
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 flex-1"
                        disabled={state === 'running'}
                        onClick={runAction(onNewRun)}
                      >
                        重新研判
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button
                        data-agent-action
                        variant="primary"
                        size="sm"
                        className="h-7 flex-1"
                        onClick={runAction(onOpenAi)}
                      >
                        打开 AI 工作台
                      </Button>
                      <Button variant="ghost" size="sm" className="h-7 flex-1" onClick={runAction(onOpenRun)}>
                        进入研判
                      </Button>
                    </>
                  )}
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
};
