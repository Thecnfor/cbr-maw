import { Button } from '@cbr-maw/design-system';
import { CircleDot } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import type React from 'react';
import { useEffect, useState } from 'react';
import { WindowControls } from '../../components/WindowControls';
import { uiRuntimeFlags } from '../../lib/desktop';
import { useSetSpace } from '../../lib/nav';
import { isWelcomeVisible, shouldReplayTutorial, useUiStore } from '../../store/ui';
import { WelcomeAppearanceStep } from './WelcomeAppearanceStep';
import { WelcomeModelStep } from './WelcomeModelStep';

type StepId = 'welcome' | 'appearance' | 'model';

const STEPS: ReadonlyArray<{ id: StepId; label: string }> = [
  { id: 'welcome', label: '欢迎' },
  { id: 'appearance', label: '外观' },
  { id: 'model', label: '接入模型' },
];

const EASE = [0.16, 1, 0.3, 1] as const;

export const WelcomeOverlay: React.FC = () => {
  const reduce = useReducedMotion();
  const { themePreference, setThemePreference, colorConvention, setColorConvention, completeOnboarding } =
    useUiStore();
  const welcomeOpen = useUiStore(isWelcomeVisible);
  const setSpace = useSetSpace();
  const initialStep: StepId = uiRuntimeFlags()?.welcomeStep ?? 'welcome';

  const [step, setStep] = useState<StepId>(initialStep);
  const [direction, setDirection] = useState<1 | -1>(1);
  const [verifying, setVerifying] = useState(false);

  useEffect(() => {
    if (!welcomeOpen) {
      setStep(uiRuntimeFlags()?.welcomeStep ?? 'welcome');
      setDirection(1);
      setVerifying(false);
    }
  }, [welcomeOpen]);

  const goTo = (next: StepId) => {
    const curIdx = STEPS.findIndex((s) => s.id === step);
    const nextIdx = STEPS.findIndex((s) => s.id === next);
    setDirection(nextIdx >= curIdx ? 1 : -1);
    setStep(next);
  };

  const goPrev = () => {
    if (step === 'appearance') goTo('welcome');
    else if (step === 'model') goTo('appearance');
  };

  const finishOnboarding = () => {
    const replay = shouldReplayTutorial(useUiStore.getState());
    completeOnboarding({ mode: replay ? 'tutorial' : 'checklist' });
    setSpace(replay ? 'situation' : 'ai');
  };

  useEffect(() => {
    if (!welcomeOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, select')) return;

      if (step === 'appearance') {
        if (e.key === '1') setThemePreference('dark');
        else if (e.key === '2') setThemePreference('light');
        else if (e.key === '3') setThemePreference('system');
      }

      if (e.key === 'Enter' && !target?.closest('button')) {
        if (step === 'welcome') {
          e.preventDefault();
          goTo('appearance');
        } else if (step === 'appearance') {
          e.preventDefault();
          goTo('model');
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  if (!welcomeOpen) return null;

  return (
    <section
      aria-label="首次启动配置"
      className="relative h-dvh w-screen overflow-hidden bg-[var(--surface-base)]"
    >
      {/* 全窗口居中舞台：内容以窗口为基准居中，不受底部锚点影响 */}
      <div className="absolute inset-0 flex items-center justify-center overflow-y-auto px-8 py-10">
        <div className="w-full max-w-[680px] text-center">
          <AnimatePresence mode="wait" custom={direction}>
            <motion.div
              key={step}
              custom={direction}
              initial={false}
              exit={
                reduce
                  ? { opacity: 0 }
                  : { opacity: 0, x: direction * -18, transition: { duration: 0.35, ease: EASE } }
              }
              className="flex w-full flex-col items-center"
            >
              {/* 入场动画交给随步骤重挂载的 CSS 关键帧，保证每次切换都能触发。 */}
              <div
                className="welcome-step-in flex w-full flex-col items-center"
                style={{ '--enter-x': `${reduce ? 0 : direction * 28}px` } as React.CSSProperties}
              >
                {step === 'welcome' ? (
                  <>
                    <div className="flex items-center gap-2.5">
                      <span className="inline-flex size-6 items-center justify-center rounded-md bg-[var(--accent-primary)]">
                        <CircleDot className="size-3.5 text-[var(--accent-ink)]" strokeWidth={2.2} />
                      </span>
                      <span className="text-subtitle font-semibold tracking-[-0.015em] text-[var(--text-primary)]">
                        CBR-MAW
                      </span>
                    </div>
                    <h1 className="mt-7 text-display font-semibold leading-[1.18] tracking-[-0.025em] text-[var(--text-primary)]">
                      跨境金融风险<span className="text-[var(--text-tertiary)]">，看清每天的变化</span>
                    </h1>
                    <p className="mt-4 max-w-[44ch] text-body leading-relaxed text-[var(--text-tertiary)]">
                      本地量化内核与三主体协同研判，结论附原始证据。
                    </p>
                  </>
                ) : null}

                {step === 'appearance' ? (
                  <>
                    <h1 className="text-title font-semibold tracking-[-0.015em] text-[var(--text-primary)]">
                      选择外观
                    </h1>
                    <div className="mt-7 w-full">
                      <WelcomeAppearanceStep
                        themePreference={themePreference}
                        onSelectTheme={setThemePreference}
                        colorConvention={colorConvention}
                        onSelectConvention={setColorConvention}
                      />
                    </div>
                  </>
                ) : null}

                {step === 'model' ? (
                  <>
                    <h1 className="text-title font-semibold tracking-[-0.015em] text-[var(--text-primary)]">
                      接入模型
                    </h1>
                    <div className="mt-6 w-full">
                      <WelcomeModelStep
                        formId="welcome-model-form"
                        onVerifyingChange={setVerifying}
                        onComplete={finishOnboarding}
                      />
                    </div>
                  </>
                ) : null}
              </div>
            </motion.div>
          </AnimatePresence>
        </div>
      </div>

      {/* 底部操作锚点：悬浮固定，不参与居中计算，主按钮位置在三步间完全锁定 */}
      <footer className="absolute inset-x-0 bottom-16 z-10 flex flex-col items-center px-8">
        <div className="grid w-full max-w-[680px] grid-cols-[1fr_auto_1fr] items-center gap-2">
          <div className="justify-self-end pr-2">
            {step !== 'welcome' ? (
              <Button variant="ghost" size="md" onClick={goPrev}>
                上一步
              </Button>
            ) : null}
          </div>

          <div className="w-[220px]">
            {step === 'welcome' ? (
              <Button variant="primary" size="lg" className="w-full" onClick={() => goTo('appearance')}>
                开始配置
              </Button>
            ) : null}
            {step === 'appearance' ? (
              <Button variant="primary" size="lg" className="w-full" onClick={() => goTo('model')}>
                继续
              </Button>
            ) : null}
            {step === 'model' ? (
              <Button
                type="submit"
                form="welcome-model-form"
                variant="primary"
                size="lg"
                loading={verifying}
                className="w-full"
              >
                验证并进入
              </Button>
            ) : null}
          </div>

          <div className="justify-self-start pl-4">
            {step === 'model' ? (
              <Button variant="ghost" size="md" onClick={finishOnboarding}>
                稍后配置
              </Button>
            ) : null}
          </div>
        </div>

        <nav aria-label="引导步骤" className="mt-6 flex items-center justify-center gap-1.5">
          {STEPS.map((s, idx) => {
            const active = s.id === step;
            return (
              <button
                key={s.id}
                type="button"
                aria-label={`第 ${idx + 1} 步：${s.label}`}
                aria-current={active ? 'step' : undefined}
                onClick={() => goTo(s.id)}
                className="inline-flex items-center justify-center rounded-full p-1.5 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--focus-ring)]"
              >
                <span
                  aria-hidden
                  className={`block h-1.5 rounded-full transition-[width,background-color] duration-[600ms] ease-[var(--ease-out)] ${
                    active
                      ? 'w-6 bg-[var(--accent-primary)]'
                      : 'w-1.5 bg-[var(--border-strong)] hover:bg-[var(--text-tertiary)]'
                  }`}
                />
              </button>
            );
          })}
        </nav>
      </footer>

      <div aria-hidden className="fixed inset-x-0 top-0 h-12 [-webkit-app-region:drag]" />
      <WindowControls className="fixed right-0 top-0 z-50" />
    </section>
  );
};
