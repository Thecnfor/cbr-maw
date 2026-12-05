import {
  Alert,
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogHiddenTitle,
  Divider,
  Field,
  Kbd,
  Label,
} from '@cbr-maw/design-system';
import { ArrowRight, CircleDot, KeyRound, Play, Sparkles } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import type React from 'react';
import { useEffect, useState } from 'react';
import LetterGlitch from '../../components/LetterGlitch';
import { SituationSpecularButton } from '../../components/SituationSpecularButton';
import { WindowControls } from '../../components/WindowControls';
import { fetchInitStatus, verifyLlmKey } from '../../lib/api';
import { useSetSpace } from '../../lib/nav';
import { useUiStore } from '../../store/ui';

/**
 * 首次启动欢迎页 + 引导分叉。
 *
 * 产品决策：
 * - 全仿真教程只有第一次（独立 demo 库，结束即删）；之后教程降级为轻量指引。
 * - 真实数据优先：不导入任何历史情景，直接进入「今日监测」。
 * - 动效只做一次入场（motion），prefers-reduced-motion 下完全静态。
 */

type Phase = 'welcome' | 'key' | 'branch';

const EASE = [0.16, 1, 0.3, 1] as const;

const container = {
  hidden: {},
  show: { transition: { staggerChildren: 0.05, delayChildren: 0.06 } },
};

const item = {
  hidden: { opacity: 0, y: 8 },
  show: { opacity: 1, y: 0, transition: { duration: 0.42, ease: EASE } },
};

const BranchCard: React.FC<{
  icon: React.ReactNode;
  title: string;
  badge: React.ReactNode;
  description: string;
  onClick: () => void;
}> = ({ icon, title, badge, description, onClick }) => (
  <Button
    variant="secondary"
    onClick={onClick}
    className="h-auto flex-col items-stretch gap-1.5 rounded-lg p-4 text-left font-normal"
  >
    <span className="flex w-full items-center gap-2 text-dense font-medium text-[var(--text-primary)]">
      {icon}
      {title}
      <span className="ml-auto">{badge}</span>
    </span>
    <span className="text-dense leading-relaxed text-pretty text-[var(--text-tertiary)]">{description}</span>
  </Button>
);

export const WelcomeOverlay: React.FC = () => {
  const reduce = useReducedMotion();
  const {
    theme,
    welcomeOpen,
    setWelcomeOpen,
    completeOnboarding,
    startTutorial: startSpotlightTutorial,
  } = useUiStore();
  const setSpace = useSetSpace();

  const [phase, setPhase] = useState<Phase>('welcome');
  const [apiKey, setApiKey] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [verifyMsg, setVerifyMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!welcomeOpen) setPhase('welcome');
  }, [welcomeOpen]);

  if (!welcomeOpen) return null;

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
          setVerifyMsg({ ok: true, text: `连通成功 · ${res.model} · ${res.latencyMs}ms` });
          setTimeout(() => setPhase('branch'), 420);
        } else {
          setVerifyMsg({ ok: false, text: res.error ?? '密钥校验失败' });
        }
      } else if (await hasKeyFromEnv()) {
        setVerifyMsg({ ok: true, text: '已检测到环境中的密钥，可直接继续' });
        setTimeout(() => setPhase('branch'), 300);
      } else {
        setVerifyMsg({ ok: false, text: '请填入模型密钥，或在 .env 中配置 DEEPSEEK_API_KEY' });
      }
    } catch (err) {
      setVerifyMsg({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setVerifying(false);
    }
  };

  const startTutorial = () => {
    // 教程始终在真实数据上运行，不装载演示库。
    completeOnboarding({ mode: 'tutorial' });
    setWelcomeOpen(false);
    setSpace('situation');
    startSpotlightTutorial();
  };

  const skipToReal = () => {
    completeOnboarding({ mode: 'skip' });
    setWelcomeOpen(false);
    setSpace('situation');
  };

  const motionProps = reduce ? {} : { variants: container, initial: 'hidden', animate: 'show' };

  return (
    <Dialog open={welcomeOpen}>
      <DialogContent variant="fullscreen" dismissible={false} ariaLabel="首次启动引导">
        <DialogHiddenTitle>首次启动引导</DialogHiddenTitle>

        <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0">
          <LetterGlitch
            lightMode={theme === 'light'}
            baseOpacity={0.22}
            centerFade={0.38}
            edgeFade={0.08}
            cursorRadius={220}
            glitchAmount={0.68}
            clickEffect="tear"
            speed={reduce ? 0 : 1}
            intro={!reduce}
          />
        </div>

        <div className="relative z-10 flex min-h-full items-center justify-center px-6 py-10">
          <motion.div {...motionProps} className="relative w-full max-w-[640px]">
            <motion.div variants={item} className="flex items-center gap-2">
              <span className="inline-flex size-5 items-center justify-center rounded-[5px] bg-[var(--accent-primary)]">
                <CircleDot className="size-3 text-[var(--accent-ink)]" strokeWidth={2.2} />
              </span>
              <span className="text-body font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
                CBR-MAW
              </span>
              <span className="meta">跨境金融风险协同预警工作台</span>
            </motion.div>

            {phase === 'welcome' ? (
              <>
                <motion.h1
                  variants={item}
                  className="mt-9 text-display font-semibold leading-[1.16] tracking-[-0.025em] text-balance text-[var(--text-primary)]"
                >
                  跨境金融风险
                  <br />
                  <span className="text-[var(--text-tertiary)]">每天盯住变化。</span>
                </motion.h1>

                <motion.p
                  variants={item}
                  className="mt-3.5 max-w-[46ch] text-body leading-relaxed text-pretty text-[var(--text-secondary)]"
                >
                  三主体协同研判与确定性量化内核，所有数据与计算留在本地，仅在出现
                  <strong className="font-medium text-[var(--text-primary)]">实质变化</strong>时推送告警。
                </motion.p>

                <motion.div variants={item} className="mt-6 flex flex-wrap items-center gap-2.5">
                  <SituationSpecularButton variant="primary" size="lg" onClick={() => setPhase('key')}>
                    开始配置
                    <ArrowRight className="size-3.5" strokeWidth={1.8} />
                  </SituationSpecularButton>
                  <span className="meta">本地目录 ~/.cbr</span>
                </motion.div>

                <motion.div variants={item} className="mt-9">
                  <Divider />
                  <dl className="mt-3 grid grid-cols-3 gap-3">
                    {[
                      { k: '内核', v: 'DuckDB + 9 个确定性工具' },
                      { k: '协同', v: '监管 / 机构 / 投资者' },
                      { k: '机制', v: '跨档时触发完整协同' },
                    ].map((x) => (
                      <div key={x.k}>
                        <dt className="text-meta font-medium text-[var(--text-tertiary)]">{x.k}</dt>
                        <dd className="mt-0.5 text-dense leading-snug text-pretty text-[var(--text-secondary)]">
                          {x.v}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </motion.div>
              </>
            ) : null}

            {phase === 'key' ? (
              <>
                <motion.h2
                  variants={item}
                  className="mt-8 text-display font-semibold tracking-[-0.02em] text-[var(--text-primary)]"
                >
                  接入模型
                </motion.h2>
                <motion.p
                  variants={item}
                  className="mt-1.5 max-w-[48ch] text-body leading-relaxed text-pretty text-[var(--text-secondary)]"
                >
                  密钥经系统钥匙串加密，仅存本地。
                </motion.p>

                <motion.form
                  variants={item}
                  className="mt-5"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleVerify();
                  }}
                >
                  <Label htmlFor="welcome-key" className="mb-1.5 flex items-center gap-1.5">
                    <KeyRound className="size-3" strokeWidth={1.8} />
                    API 密钥
                  </Label>
                  <div className="flex items-center gap-1.5">
                    <Field
                      id="welcome-key"
                      type="password"
                      autoComplete="off"
                      spellCheck={false}
                      value={apiKey}
                      onChange={(e) => setApiKey(e.target.value)}
                      placeholder="sk-…"
                      autoFocus
                      className="font-mono-code"
                    />
                    <SituationSpecularButton
                      type="submit"
                      variant="primary"
                      size="md"
                      loading={verifying}
                      className="shrink-0"
                    >
                      验证
                    </SituationSpecularButton>
                  </div>
                  {verifyMsg ? (
                    <Alert tone={verifyMsg.ok ? 'ok' : 'danger'} className="mt-2">
                      {verifyMsg.text}
                    </Alert>
                  ) : null}
                </motion.form>

                <motion.div variants={item} className="mt-6 flex items-center justify-between gap-2">
                  <SituationSpecularButton variant="ghost" size="sm" onClick={() => setPhase('welcome')}>
                    返回
                  </SituationSpecularButton>
                  <SituationSpecularButton variant="ghost" size="sm" onClick={() => setPhase('branch')}>
                    跳过配置
                  </SituationSpecularButton>
                </motion.div>
              </>
            ) : null}

            {phase === 'branch' ? (
              <>
                <motion.h2
                  variants={item}
                  className="mt-8 text-display font-semibold tracking-[-0.02em] text-[var(--text-primary)]"
                >
                  选择进入方式
                </motion.h2>
                <motion.p variants={item} className="mt-1.5 text-body text-[var(--text-secondary)]">
                  可从引导熟悉流程，或直接查看实时态势。
                </motion.p>

                <motion.div variants={item} className="mt-4 grid gap-2.5 sm:grid-cols-2">
                  <BranchCard
                    icon={<Sparkles className="size-3.5" strokeWidth={1.8} />}
                    title="任务引导"
                    badge={<Badge tone="info">推荐</Badge>}
                    description="按步骤走完六维分析、研判与证据核验"
                    onClick={startTutorial}
                  />
                  <BranchCard
                    icon={<Play className="size-3.5" strokeWidth={1.8} />}
                    title="直接开始"
                    badge={<Badge tone="neutral">真实数据</Badge>}
                    description="直接进入市场态势面板"
                    onClick={skipToReal}
                  />
                </motion.div>

                <motion.p variants={item} className="mt-5 text-meta text-[var(--text-tertiary)]">
                  之后可在顶部指南针按钮重看引导 <Kbd className="ml-1">Esc</Kbd>
                </motion.p>
              </>
            ) : null}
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
