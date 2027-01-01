import { Button, cn, IconButton, Popover, PopoverContent, PopoverTrigger } from '@cbr-maw/design-system';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Check, Circle, Sparkles, X } from 'lucide-react';
import type React from 'react';
import { useEffect, useState } from 'react';
import { orpcClient } from '../../lib/orpc';
import { useRunStore } from '../../store/run';
import { isChecklistVisible, useUiStore } from '../../store/ui';
import { CHECKLIST_TASKS, type ChecklistTaskDef } from './checklistConfig';

const ProgressRing: React.FC<{ done: number; total: number }> = ({ done, total }) => {
  const r = 7;
  const c = 2 * Math.PI * r;
  const pct = total > 0 ? done / total : 0;
  const offset = c * (1 - pct);
  return (
    <svg viewBox="0 0 18 18" className="size-[18px] shrink-0 -rotate-90" aria-hidden>
      <circle cx="9" cy="9" r={r} fill="none" stroke="var(--border-default)" strokeWidth="2" />
      <circle
        cx="9"
        cy="9"
        r={r}
        fill="none"
        stroke="var(--accent-primary)"
        strokeWidth="2"
        strokeDasharray={c}
        strokeDashoffset={offset}
        strokeLinecap="round"
      />
    </svg>
  );
};

/**
 * 上手清单：全局右下角浮层。
 *
 * 教程只有一次机会，所以它不缩在侧栏里等人发现——默认悬浮在右下角，
 * 首次出现时自动展开一次说明；当引导高亮需要占用右下角时，卡片自动让到左下角。
 */
export const OnboardingChecklistCard: React.FC = () => {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();

  const {
    welcomeOpen,
    checklistOpen,
    checklistOverride,
    checklistCompleted,
    checklistDismissed,
    checklistIntroSeen,
    markChecklistIntroSeen,
    markChecklistDone,
    dismissChecklist,
    focusChecklistTask,
    openWelcome,
    cmdkOpen,
    spotlightTaskId,
  } = useUiStore();

  const visible = isChecklistVisible({ checklistOpen, checklistOverride });
  const hasRun = useRunStore((s) => s.isRunning || s.runEvents.length > 0);
  const { data: status } = useQuery({
    queryKey: ['init-status'],
    queryFn: () => orpcClient.system.initStatus(),
    staleTime: 15_000,
  });

  // 自动感应真实进度，已完成的里程碑自动打勾
  useEffect(() => {
    if (status?.llm_configured) markChecklistDone('model');
    if ((status?.workspace_obs_count ?? 0) > 0) markChecklistDone('data');
  }, [status?.llm_configured, status?.workspace_obs_count, markChecklistDone]);

  useEffect(() => {
    if (hasRun) markChecklistDone('investigation');
  }, [hasRun, markChecklistDone]);

  useEffect(() => {
    if (cmdkOpen) markChecklistDone('shortcuts');
  }, [cmdkOpen, markChecklistDone]);

  const total = CHECKLIST_TASKS.length;
  const doneCount = CHECKLIST_TASKS.filter((t) => checklistCompleted[t.id]).length;
  const nextTask = CHECKLIST_TASKS.find((t) => !checklistCompleted[t.id]);
  const allDone = doneCount === total;

  // 教程只主动引导一次：首次露面直接摊开清单，而不是等人去点。
  useEffect(() => {
    if (!visible || welcomeOpen || spotlightTaskId || checklistDismissed || checklistIntroSeen) return;
    markChecklistIntroSeen();
    setOpen(true);
  }, [visible, welcomeOpen, spotlightTaskId, checklistDismissed, checklistIntroSeen, markChecklistIntroSeen]);

  if (!visible || welcomeOpen) return null;

  const flip = Boolean(spotlightTaskId);

  const handleSelectTask = (task: ChecklistTaskDef) => {
    setOpen(false);
    void navigate({
      to: '/$space',
      params: { space: task.space },
      search: task.search ?? {},
    });
    focusChecklistTask(task.id);
  };

  return (
    <div
      data-tutorial="onboarding-card"
      className={cn(
        'fixed bottom-3 z-[var(--z-overlay)] w-[268px]',
        'transition-[left,right] duration-[var(--dur-base)] ease-[var(--ease-out)]',
        flip ? 'left-3' : 'right-3',
      )}
    >
      <Popover open={open} onOpenChange={setOpen}>
        <div className="rounded-lg border border-[var(--border-default)] bg-[var(--surface-overlay)] p-2.5 shadow-[var(--shadow-e2)] transition-colors duration-[var(--dur-fast)] hover:border-[var(--border-strong)]">
          <div className="flex items-center justify-between gap-2">
            <PopoverTrigger asChild>
              <button
                type="button"
                className="flex min-w-0 flex-1 items-center gap-2 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <ProgressRing done={doneCount} total={total} />
                <span className="truncate text-dense font-medium text-[var(--text-primary)]">上手清单</span>
                <span className="ml-auto font-mono-code text-meta text-[var(--text-tertiary)]">
                  {doneCount}/{total}
                </span>
              </button>
            </PopoverTrigger>
            <IconButton label="隐藏上手清单" onClick={dismissChecklist}>
              <X className="size-3.5" strokeWidth={1.7} />
            </IconButton>
          </div>

          <div
            className="mt-2 h-0.5 w-full overflow-hidden rounded-full bg-[var(--border-default)]"
            aria-hidden
          >
            <div
              className="h-full rounded-full bg-[var(--accent-primary)] transition-[width] duration-[var(--dur-base)]"
              style={{ width: `${Math.round((doneCount / total) * 100)}%` }}
            />
          </div>

          <PopoverTrigger asChild>
            <button
              type="button"
              className="mt-2 block w-full truncate text-left text-meta text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
            >
              {allDone ? '5 项已全部完成' : `下一项：${nextTask?.title ?? ''}`}
            </button>
          </PopoverTrigger>
        </div>

        <PopoverContent side={flip ? 'right' : 'left'} align="end" sideOffset={10} className="w-[320px] p-0">
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-3.5 py-2.5">
            <div>
              <div className="text-dense font-semibold text-[var(--text-primary)]">上手清单</div>
              <div className="text-meta text-[var(--text-tertiary)]">
                已完成 {doneCount}/{total}
              </div>
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setOpen(false);
                openWelcome();
              }}
            >
              <Sparkles className="size-3" strokeWidth={1.7} />
              欢迎向导
            </Button>
          </div>

          <div className="divide-y divide-[var(--border-subtle)] p-1.5">
            {CHECKLIST_TASKS.map((task) => {
              const done = Boolean(checklistCompleted[task.id]);
              return (
                <button
                  key={task.id}
                  type="button"
                  onClick={() => handleSelectTask(task)}
                  className="flex w-full items-start gap-2.5 rounded-md px-2.5 py-2 text-left transition-colors duration-[var(--dur-fast)] hover:bg-[var(--surface-elevated)]"
                >
                  {done ? (
                    <span className="mt-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded-full bg-[var(--ok-tint)] text-[var(--ok-ink)]">
                      <Check className="size-2.5" strokeWidth={2.4} />
                    </span>
                  ) : (
                    <Circle
                      className="mt-0.5 size-4 shrink-0 text-[var(--border-strong)]"
                      strokeWidth={1.6}
                    />
                  )}
                  <span className="min-w-0 flex-1">
                    <span
                      className={`block text-dense font-medium ${
                        done ? 'text-[var(--text-tertiary)] line-through' : 'text-[var(--text-primary)]'
                      }`}
                    >
                      {task.title}
                    </span>
                    <span className="mt-0.5 block text-meta leading-snug text-[var(--text-tertiary)]">
                      {task.description}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-end border-t border-[var(--border-subtle)] px-3 py-2">
            <Button variant="ghost" size="sm" onClick={dismissChecklist}>
              隐藏清单
            </Button>
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
};
