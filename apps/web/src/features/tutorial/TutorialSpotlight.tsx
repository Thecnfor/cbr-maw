import { Button, IconButton } from '@cbr-maw/design-system';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import { ArrowRight, Compass, X } from 'lucide-react';
import type React from 'react';
import { useEffect, useRef } from 'react';
import { useUiStore } from '../../store/ui';

/**
 * 新手引导：在真实工作区上分步熟悉核心操作。
 */
const TUTORIAL_STEPS = [
  {
    target: 'situation',
    title: '查看六维压力',
    body: '雷达图展示六个维度的风险压力，先看整体轮廓和突出方向。',
  },
  {
    target: 'situation',
    title: '定位异常维度',
    body: '右侧按压力排序，直接标出主导项、近期变化和缺失维度。',
  },
  {
    target: 'investigation',
    title: '发起研判',
    body: '确认顶部的档案、时点与模式后，点击「开始协同研判」。',
  },
  {
    target: 'investigation',
    title: '查看研判过程',
    body: '三方并行取证后再汇总核验，悬停证据编号可看摘要。',
  },
  {
    target: 'investigation',
    title: '核查证据',
    body: '点击任意证据编号，在右侧抽屉查看摘要与原始出处。',
  },
  {
    target: 'investigation',
    title: '确认结论',
    body: '需要人工复核时，可在决策栏底部批准、修改或驳回。',
  },
] as const;

export const TutorialSpotlight: React.FC = () => {
  const { tutorialActive, tutorialStep, nextTutorialStep, stopTutorial } = useUiStore();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const nextRef = useRef<HTMLButtonElement>(null);

  const current = TUTORIAL_STEPS[tutorialStep] ?? TUTORIAL_STEPS[0];

  useEffect(() => {
    if (!tutorialActive) return;
    if (pathname !== `/${current.target}`) {
      void navigate({ to: '/$space', params: { space: current.target }, search: {} });
    }
  }, [tutorialActive, current.target, navigate, pathname]);

  // 引导打开时把焦点交给「下一步」，键盘用户不必重新找位置。
  useEffect(() => {
    if (tutorialActive) nextRef.current?.focus();
  }, [tutorialActive]);

  if (!tutorialActive) return null;

  const isLast = tutorialStep === TUTORIAL_STEPS.length - 1;

  return (
    <div
      role="dialog"
      aria-label="新手引导"
      aria-live="polite"
      className="pointer-events-none fixed bottom-16 right-5 z-[var(--z-overlay)] w-[min(21rem,calc(100vw-2.5rem))]"
    >
      <div className="pointer-events-auto rounded-xl border border-[var(--border-strong)] bg-[var(--surface-overlay)] p-3.5 shadow-[var(--shadow-e3)]">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-meta font-medium text-[var(--info-ink)]">
            <Compass className="size-3" strokeWidth={1.7} />
            新手引导 · {tutorialStep + 1} / {TUTORIAL_STEPS.length}
          </span>
          <IconButton label="退出引导" onClick={stopTutorial}>
            <X className="size-4" strokeWidth={1.7} />
          </IconButton>
        </div>

        <div className="mt-2 flex gap-1" aria-hidden>
          {TUTORIAL_STEPS.map((step, i) => (
            <span
              key={step.title}
              className={`h-0.5 flex-1 rounded-full ${
                i <= tutorialStep ? 'bg-[var(--info-solid)]' : 'bg-[var(--border-default)]'
              }`}
            />
          ))}
        </div>

        <h2 className="mt-2.5 text-body font-semibold text-pretty text-[var(--text-primary)]">
          {current.title}
        </h2>
        <p className="mt-1 text-dense leading-relaxed text-pretty text-[var(--text-secondary)]">
          {current.body}
        </p>

        <div className="mt-3 flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2.5">
          <Button variant="ghost" size="sm" onClick={stopTutorial}>
            跳过
          </Button>
          <Button ref={nextRef} variant="primary" size="sm" onClick={nextTutorialStep}>
            {isLast ? '完成' : '下一步'}
            <ArrowRight className="size-3" strokeWidth={1.8} />
          </Button>
        </div>
      </div>
    </div>
  );
};
