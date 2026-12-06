import { Button, IconButton, Kbd } from '@cbr-maw/design-system';
import { Compass, X } from 'lucide-react';
import type React from 'react';
import { useMemo } from 'react';
import { ACTIONS, EVENTS, type Step, type TooltipRenderProps, useJoyride } from 'react-joyride';
import { useUiStore } from '../../store/ui';
import { CHECKLIST_TASKS } from './checklistConfig';

const SpotlightTooltip: React.FC<TooltipRenderProps> = ({ index, size, step, tooltipProps }) => {
  const spotlightTaskId = useUiStore((s) => s.spotlightTaskId);
  const nextSpotlightStep = useUiStore((s) => s.nextSpotlightStep);
  const stopSpotlight = useUiStore((s) => s.stopSpotlight);
  const markChecklistDone = useUiStore((s) => s.markChecklistDone);

  const isLast = index + 1 >= size;

  const handleConfirm = () => {
    if (isLast && (spotlightTaskId === 'situation' || spotlightTaskId === 'data')) {
      markChecklistDone(spotlightTaskId);
    }
    nextSpotlightStep(size);
  };

  return (
    <div
      key={index}
      {...tooltipProps}
      role="dialog"
      aria-modal={false}
      aria-live="polite"
      className="tutorial-tooltip-enter w-[min(20rem,calc(100vw-2rem))] rounded-xl border border-[var(--border-strong)] bg-[var(--surface-overlay)] p-3.5 text-left shadow-[var(--shadow-e3)]"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-meta font-medium text-[var(--info-ink)]">
          <Compass className="size-3" strokeWidth={1.7} />
          {size > 1 ? `指引 ${index + 1}/${size}` : '操作指引'}
        </span>
        <IconButton label="退出指引" onClick={stopSpotlight}>
          <X className="size-4" strokeWidth={1.7} />
        </IconButton>
      </div>

      <h2 className="mt-2 text-dense font-semibold text-pretty text-[var(--text-primary)]">{step.title}</h2>
      <p className="mt-1 text-dense leading-relaxed text-pretty text-[var(--text-secondary)]">
        {step.content}
      </p>

      <div className="mt-3 flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2.5">
        <span className="inline-flex items-center gap-1 text-meta text-[var(--text-tertiary)]">
          <Kbd>Esc</Kbd>
          退出
        </span>
        <Button variant="primary" size="sm" onClick={handleConfirm}>
          {isLast ? '知道了' : '下一步'}
        </Button>
      </div>
    </div>
  );
};

export const TutorialSpotlight: React.FC = () => {
  const spotlightTaskId = useUiStore((s) => s.spotlightTaskId);
  const spotlightStepIndex = useUiStore((s) => s.spotlightStepIndex);
  const stopSpotlight = useUiStore((s) => s.stopSpotlight);

  const task = useMemo(
    () => CHECKLIST_TASKS.find((t) => t.id === spotlightTaskId) ?? null,
    [spotlightTaskId],
  );

  const steps = useMemo<Step[]>(
    () =>
      (task?.steps ?? []).map((def) => ({
        target: `[data-tutorial="${def.target}"]`,
        title: def.title,
        content: def.body,
        placement: def.placement ?? 'bottom',
        spotlightPadding: 6,
        targetWaitTimeout: 6000,
        // 不要先落一个 beacon 让用户点一下才出卡片：暗色下 beacon 几乎不可见，
        // 而且「点了才出现」本身就违背主动引导。直接展示提示卡。
        disableBeacon: true,
      })),
    [task],
  );

  const { Tour } = useJoyride({
    run: Boolean(task && steps.length > 0),
    continuous: true,
    stepIndex: spotlightStepIndex,
    steps,
    tooltipComponent: SpotlightTooltip,
    floatingOptions: { hideArrow: true },
    options: {
      overlayColor: 'var(--surface-scrim)',
      overlayClickAction: 'close',
      blockTargetInteraction: false,
      dismissKeyAction: 'close',
      disableFocusTrap: true,
      spotlightPadding: 6,
      spotlightRadius: 10,
      zIndex: 60,
      offset: 12,
      scrollDuration: 220,
      scrollOffset: 48,
      targetWaitTimeout: 6000,
    },
    onEvent: (data) => {
      if (
        data.type === EVENTS.TARGET_NOT_FOUND ||
        data.type === EVENTS.TOUR_END ||
        data.action === ACTIONS.CLOSE
      ) {
        stopSpotlight();
      }
    },
  });

  return Tour;
};
