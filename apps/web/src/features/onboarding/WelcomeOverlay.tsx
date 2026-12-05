import type { MarketColorConvention } from '@cbr-maw/contracts';
import {
  Alert,
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogHiddenTitle,
  Field,
  IconButton,
  Label,
  Select,
} from '@cbr-maw/design-system';
import { ArrowRight, Check, CircleDot, KeyRound, Play, Sparkles, X } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import type React from 'react';
import { useEffect, useState } from 'react';
import { WindowControls } from '../../components/WindowControls';
import { fetchInitStatus, verifyLlmKey } from '../../lib/api';
import { useSetSpace } from '../../lib/nav';
import { type ThemePreference, useUiStore } from '../../store/ui';

/**
 * 首次启动多步骤向导。
 *
 * 1. welcome    —— 欢迎页
 * 2. appearance —— 主题与涨跌配色
 * 3. key        —— 模型密钥配置
 * 4. branch     —— 选择进入方式
 */

type StepId = 'welcome' | 'appearance' | 'key' | 'branch';
type StartMode = 'tutorial' | 'skip';

const STEPS: ReadonlyArray<{ id: StepId; label: string }> = [
  { id: 'welcome', label: '欢迎' },
  { id: 'appearance', label: '选择主题' },
  { id: 'key', label: '接入模型' },
  { id: 'branch', label: '开始使用' },
];

const THEME_OPTIONS: ReadonlyArray<{
  id: ThemePreference;
  label: string;
}> = [
  { id: 'dark', label: '暗色' },
  { id: 'light', label: '浅色' },
  { id: 'system', label: '跟随系统' },
];

const CONVENTION_OPTIONS: ReadonlyArray<{
  value: MarketColorConvention;
  label: string;
  hint: string;
}> = [
  { value: 'cn', label: '红涨绿跌', hint: '中国惯例' },
  { value: 'intl', label: '绿涨红跌', hint: '国际惯例' },
  { value: 'mono', label: '单色', hint: '无障碍' },
];

const EASE = [0.16, 1, 0.3, 1] as const;

const container = {
  hidden: {},
  show: { transition: { staggerChildren: 0.04, delayChildren: 0.03 } },
};

const item = {
  hidden: { opacity: 0, y: 6 },
  show: { opacity: 1, y: 0, transition: { duration: 0.26, ease: EASE } },
};

/** 主题缩略窗格：由 tokens.css 的 `[data-theme-preview]` 驱动。 */
const MiniWorkspaceWindow: React.FC<{ previewTheme: 'dark' | 'light' }> = ({ previewTheme }) => (
  <div
    data-theme-preview={previewTheme}
    className="flex h-full w-full overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--surface-sunken)] text-[var(--text-primary)]"
  >
    <div className="flex w-[28%] shrink-0 flex-col gap-1.5 border-r border-[var(--border-subtle)] bg-[var(--surface-base)] p-2">
      <div className="h-1.5 w-8 rounded-full bg-[var(--border-strong)]" />
      <div className="mt-1 h-1 w-9 rounded-full bg-[var(--border-default)]" />
      <div className="h-1 w-7 rounded-full bg-[var(--border-default)]" />
      <div className="h-1 w-8 rounded-full bg-[var(--border-subtle)]" />
    </div>

    <div className="flex min-w-0 flex-1 flex-col justify-between bg-[var(--surface-inset)] p-2">
      <div className="flex items-center justify-end gap-1">
        <span className="size-1.5 rounded-full bg-[var(--ok-solid)]" />
        <span className="size-1.5 rounded-full bg-[var(--info-solid)]" />
        <span className="size-1.5 rounded-full bg-[var(--border-strong)]" />
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center gap-1">
          <span className="h-1 w-6 rounded-full bg-[var(--info-solid)]" />
          <span className="h-1 w-9 rounded-full bg-[var(--border-strong)]" />
        </div>
        <div className="flex items-center gap-1 pl-2">
          <span className="h-1 w-7 rounded-full bg-[var(--role-investor-ink)]" />
          <span className="h-1 w-5 rounded-full bg-[var(--ok-solid)]" />
        </div>
        <div className="flex items-center gap-1 pl-2">
          <span className="h-1 w-10 rounded-full bg-[var(--warn-solid)]" />
          <span className="h-1 w-4 rounded-full bg-[var(--border-default)]" />
        </div>
        <div className="flex items-center gap-1">
          <span className="h-1 w-5 rounded-full bg-[var(--border-strong)]" />
          <span className="h-1 w-8 rounded-full bg-[var(--info-solid)]" />
        </div>
      </div>
    </div>
  </div>
);

const ThemePreviewCard: React.FC<{
  id: ThemePreference;
  label: string;
  selected: boolean;
  onSelect: () => void;
}> = ({ id, label, selected, onSelect }) => (
  <button
    type="button"
    aria-pressed={selected}
    onClick={onSelect}
    className={`group flex flex-col overflow-hidden rounded-lg border text-left transition-[border-color,background-color] duration-[var(--dur-fast)] ease-[var(--ease-out)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
      selected
        ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] ring-1 ring-[var(--accent-primary)]'
        : 'border-[var(--border-default)] bg-[var(--surface-elevated)] hover:border-[var(--border-strong)]'
    }`}
  >
    <div className="aspect-[16/10] w-full p-2 pb-1.5">
      {id === 'system' ? (
        <div className="relative h-full w-full overflow-hidden rounded-md border border-[var(--border-subtle)]">
          <div className="absolute inset-0 [clip-path:inset(0_50%_0_0)]">
            <MiniWorkspaceWindow previewTheme="dark" />
          </div>
          <div className="absolute inset-0 [clip-path:inset(0_0_0_50%)]">
            <MiniWorkspaceWindow previewTheme="light" />
          </div>
          <div
            aria-hidden
            className="pointer-events-none absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-[var(--border-strong)]"
          />
        </div>
      ) : (
        <MiniWorkspaceWindow previewTheme={id} />
      )}
    </div>

    <div
      className={`flex items-center justify-between px-3 py-2 text-dense font-medium transition-colors duration-[var(--dur-fast)] ${
        selected
          ? 'text-[var(--accent-ink)]'
          : 'text-[var(--text-secondary)] group-hover:text-[var(--text-primary)]'
      }`}
    >
      <span>{label}</span>
      {selected ? <Check className="size-3.5 shrink-0" strokeWidth={2.2} aria-hidden /> : null}
    </div>
  </button>
);

const BranchOptionCard: React.FC<{
  icon: React.ReactNode;
  title: string;
  badge?: React.ReactNode;
  description: string;
  selected: boolean;
  onSelect: () => void;
}> = ({ icon, title, badge, description, selected, onSelect }) => (
  <button
    type="button"
    aria-pressed={selected}
    onClick={onSelect}
    className={`flex flex-col items-stretch gap-2 rounded-lg border p-4 text-left transition-[border-color,background-color] duration-[var(--dur-fast)] ease-[var(--ease-out)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
      selected
        ? 'border-[var(--accent-primary)] bg-[var(--surface-base)] ring-1 ring-[var(--accent-primary)]'
        : 'border-[var(--border-default)] bg-[var(--surface-inset)] hover:border-[var(--border-strong)] hover:bg-[var(--surface-base)]'
    }`}
  >
    <div className="flex w-full items-center gap-2 text-dense font-medium text-[var(--text-primary)]">
      {icon}
      <span>{title}</span>
      <span className="ml-auto flex items-center gap-1.5">
        {badge}
        {selected ? (
          <Check className="size-3.5 text-[var(--text-primary)]" strokeWidth={2.2} aria-hidden />
        ) : null}
      </span>
    </div>
    <p className="text-dense leading-relaxed text-pretty text-[var(--text-tertiary)]">{description}</p>
  </button>
);

export const WelcomeOverlay: React.FC = () => {
  const reduce = useReducedMotion();
  const {
    welcomeOpen,
    onboardingOpen,
    setWelcomeOpen,
    setOnboardingOpen,
    themePreference,
    setThemePreference,
    colorConvention,
    setColorConvention,
    completeOnboarding,
    startTutorial: startSpotlightTutorial,
  } = useUiStore();
  const setSpace = useSetSpace();

  const isOpen = welcomeOpen || onboardingOpen;
  const isReopened = onboardingOpen && !welcomeOpen;

  const [step, setStep] = useState<StepId>('welcome');
  const [startMode, setStartMode] = useState<StartMode>('tutorial');
  const [apiKey, setApiKey] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [verifyMsg, setVerifyMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setStep('welcome');
      setVerifyMsg(null);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const closeOverlay = () => {
    setWelcomeOpen(false);
    setOnboardingOpen(false);
  };

  const hasKeyFromEnv = async () => {
    try {
      const s = await fetchInitStatus();
      return Boolean(s.llm_configured);
    } catch {
      return false;
    }
  };

  const handleVerify = async () => {
    setVerifying(true);
    setVerifyMsg(null);
    try {
      if (apiKey.trim()) {
        const res = await verifyLlmKey({ apiKey: apiKey.trim() });
        if (res.ok) {
          setVerifyMsg({ ok: true, text: `已连通 · ${res.model} (${res.latencyMs}ms)` });
          setTimeout(() => setStep('branch'), 380);
        } else {
          setVerifyMsg({ ok: false, text: res.error ?? '密钥校验失败' });
        }
      } else if (await hasKeyFromEnv()) {
        setVerifyMsg({ ok: true, text: '已检测到本地密钥' });
        setTimeout(() => setStep('branch'), 280);
      } else {
        setVerifyMsg({ ok: false, text: '请输入 API 密钥，或在 .env 中配置 DEEPSEEK_API_KEY' });
      }
    } catch (err) {
      setVerifyMsg({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setVerifying(false);
    }
  };

  const finishOnboarding = () => {
    completeOnboarding({ mode: startMode });
    setSpace('situation');
    if (startMode === 'tutorial') {
      startSpotlightTutorial();
    }
  };

  const motionProps = reduce ? {} : { variants: container, initial: 'hidden', animate: 'show' };

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open && isReopened) closeOverlay();
      }}
    >
      <DialogContent
        variant="fullscreen"
        dismissible={isReopened}
        ariaLabel="首次启动引导"
        className="bg-[var(--surface-base)]"
      >
        <DialogHiddenTitle>首次启动引导</DialogHiddenTitle>

        {isReopened ? (
          <div className="fixed left-4 top-3 z-50 [-webkit-app-region:no-drag]">
            <IconButton label="关闭引导" onClick={closeOverlay}>
              <X className="size-4" strokeWidth={1.7} />
            </IconButton>
          </div>
        ) : null}

        <div className="flex min-h-full flex-col items-center justify-center px-6 py-12">
          <motion.div
            key={step}
            {...motionProps}
            className="relative flex w-full max-w-[580px] flex-col items-center text-center"
          >
            {/* 品牌微标 */}
            <motion.div variants={item} className="flex items-center gap-2">
              <span className="inline-flex size-5 items-center justify-center rounded-[5px] bg-[var(--accent-primary)]">
                <CircleDot className="size-3 text-[var(--accent-ink)]" strokeWidth={2.2} />
              </span>
              <span className="text-body font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
                CBR-MAW
              </span>
            </motion.div>

            {/* ── 第 1 步：欢迎页 ─────────────────────────────────────────── */}
            {step === 'welcome' ? (
              <>
                <motion.h1
                  variants={item}
                  className="mt-8 text-display font-semibold leading-[1.18] tracking-[-0.025em] text-balance text-[var(--text-primary)]"
                >
                  跨境金融风险
                  <br />
                  <span className="text-[var(--text-tertiary)]">盯住每天的变化</span>
                </motion.h1>

                <motion.div variants={item} className="mt-10 flex w-full flex-col items-center">
                  <Button
                    variant="primary"
                    size="lg"
                    className="w-full max-w-[260px]"
                    onClick={() => setStep('appearance')}
                  >
                    开始配置
                    <ArrowRight className="size-3.5" strokeWidth={1.8} />
                  </Button>
                </motion.div>
              </>
            ) : null}

            {/* ── 第 2 步：选择主题与配色 ───────────────────────────────────── */}
            {step === 'appearance' ? (
              <>
                <motion.h1
                  variants={item}
                  className="mt-7 text-display font-semibold tracking-[-0.02em] text-balance text-[var(--text-primary)]"
                >
                  选择主题
                </motion.h1>

                <motion.p
                  variants={item}
                  className="mt-1.5 text-dense text-pretty text-[var(--text-tertiary)]"
                >
                  可随时在设置中更改
                </motion.p>

                <motion.div
                  variants={item}
                  role="group"
                  aria-label="主题预览选项"
                  className="mt-7 grid w-full grid-cols-3 gap-3.5"
                >
                  {THEME_OPTIONS.map((opt) => (
                    <ThemePreviewCard
                      key={opt.id}
                      id={opt.id}
                      label={opt.label}
                      selected={themePreference === opt.id}
                      onSelect={() => setThemePreference(opt.id)}
                    />
                  ))}
                </motion.div>

                <motion.div variants={item} className="mt-6 w-full">
                  <div className="flex items-center gap-3">
                    <div className="h-px flex-1 bg-[var(--border-subtle)]" />
                    <span className="text-meta text-[var(--text-tertiary)]">涨跌配色</span>
                    <div className="h-px flex-1 bg-[var(--border-subtle)]" />
                  </div>

                  <div className="mt-3 text-left">
                    <Select
                      value={colorConvention}
                      onValueChange={(v) => setColorConvention(v as MarketColorConvention)}
                      ariaLabel="选择涨跌配色"
                      className="h-10 w-full justify-between"
                      options={CONVENTION_OPTIONS}
                    />
                  </div>
                </motion.div>

                <motion.div variants={item} className="mt-7 flex w-full flex-col items-center">
                  <Button
                    variant="primary"
                    size="lg"
                    className="w-full max-w-[260px]"
                    onClick={() => setStep('key')}
                  >
                    继续
                  </Button>
                </motion.div>
              </>
            ) : null}

            {/* ── 第 3 步：接入模型 ─────────────────────────────────────────── */}
            {step === 'key' ? (
              <>
                <motion.h1
                  variants={item}
                  className="mt-7 text-display font-semibold tracking-[-0.02em] text-balance text-[var(--text-primary)]"
                >
                  接入模型
                </motion.h1>

                <motion.form
                  variants={item}
                  className="mt-8 w-full max-w-[440px] text-left"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleVerify();
                  }}
                >
                  <Label htmlFor="welcome-key" className="mb-1.5 flex items-center gap-1.5">
                    <KeyRound className="size-3" strokeWidth={1.8} />
                    API 密钥
                  </Label>
                  <Field
                    id="welcome-key"
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder="sk-…"
                    autoFocus
                    className="h-10 font-mono-code"
                  />

                  {verifyMsg ? (
                    <Alert tone={verifyMsg.ok ? 'ok' : 'danger'} className="mt-2.5">
                      {verifyMsg.text}
                    </Alert>
                  ) : null}

                  <div className="mt-7 flex flex-col items-center gap-2">
                    <Button
                      type="submit"
                      variant="primary"
                      size="lg"
                      loading={verifying}
                      className="w-full max-w-[260px]"
                    >
                      验证并继续
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setStep('branch')}>
                      暂不配置
                    </Button>
                  </div>
                </motion.form>
              </>
            ) : null}

            {/* ── 第 4 步：选择进入方式 ─────────────────────────────────────── */}
            {step === 'branch' ? (
              <>
                <motion.h1
                  variants={item}
                  className="mt-7 text-display font-semibold tracking-[-0.02em] text-balance text-[var(--text-primary)]"
                >
                  准备就绪
                </motion.h1>

                <motion.div
                  variants={item}
                  role="group"
                  aria-label="进入方式"
                  className="mt-7 grid w-full gap-3 sm:grid-cols-2"
                >
                  <BranchOptionCard
                    icon={<Sparkles className="size-3.5" strokeWidth={1.8} />}
                    title="新手引导"
                    badge={<Badge tone="info">推荐</Badge>}
                    description="按步骤带你走完一次风险研判。"
                    selected={startMode === 'tutorial'}
                    onSelect={() => setStartMode('tutorial')}
                  />
                  <BranchOptionCard
                    icon={<Play className="size-3.5" strokeWidth={1.8} />}
                    title="直接进入"
                    description="跳过引导，直接打开工作台。"
                    selected={startMode === 'skip'}
                    onSelect={() => setStartMode('skip')}
                  />
                </motion.div>

                <motion.div variants={item} className="mt-7 flex w-full flex-col items-center">
                  <Button
                    variant="primary"
                    size="lg"
                    className="w-full max-w-[260px]"
                    onClick={finishOnboarding}
                  >
                    进入工作台
                  </Button>
                </motion.div>
              </>
            ) : null}

            {/* ── 底部步骤圆点指示器 ───────────────────────────────────────── */}
            <nav aria-label="引导步骤" className="mt-9 flex items-center justify-center gap-1">
              {STEPS.map((s, idx) => {
                const active = s.id === step;
                return (
                  <button
                    key={s.id}
                    type="button"
                    aria-label={`第 ${idx + 1} 步：${s.label}`}
                    aria-current={active ? 'step' : undefined}
                    onClick={() => setStep(s.id)}
                    className="inline-flex items-center justify-center rounded-full p-1.5 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--focus-ring)]"
                  >
                    <span
                      aria-hidden
                      className={`block h-1.5 rounded-full transition-[width,background-color] duration-[var(--dur-base)] ease-[var(--ease-out)] ${
                        active
                          ? 'w-7 bg-[var(--accent-primary)]'
                          : 'w-1.5 bg-[var(--border-strong)] hover:bg-[var(--text-tertiary)]'
                      }`}
                    />
                  </button>
                );
              })}
            </nav>
          </motion.div>
        </div>

        {/* 全屏引导会盖住主标题栏，这里补一条可拖动区域和窗口按钮。
            放在内容之后，避免 Dialog 自动聚焦到窗口按钮上。 */}
        <div aria-hidden className="fixed inset-x-0 top-0 h-12 [-webkit-app-region:drag]" />
        <WindowControls className="fixed right-0 top-0 z-50" />
      </DialogContent>
    </Dialog>
  );
};
