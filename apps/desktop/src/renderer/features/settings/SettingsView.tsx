import { Badge, Button, SegmentedControl, Select, StatusDot } from '@cbr-maw/design-system';
import { useQuery } from '@tanstack/react-query';
import { useSearch } from '@tanstack/react-router';
import { gsap } from 'gsap';
import {
  ChevronRight,
  Compass,
  Database,
  KeyRound,
  Palette,
  Settings2,
  Sparkles,
  Stethoscope,
} from 'lucide-react';
import type React from 'react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { embeddingModeLabel } from '../../lib/labels';
import { useSetSpace } from '../../lib/nav';
import { orpcClient } from '../../lib/orpc';
import { useUiStore } from '../../store/ui';
import { ModelRegistryWorkbench } from '../models/ModelRegistryWorkbench';
import { AuthSettings } from './AuthSettings';
import { MonitorSettings } from './MonitorSettings';
import { UpdateSettings } from './UpdateSettings';

type Section = 'preferences' | 'model' | 'data' | 'arena' | 'advanced';

const SECTIONS: Array<{ id: Section; label: string; icon: React.ReactNode }> = [
  { id: 'preferences', label: '偏好', icon: <Palette className="size-3.5" strokeWidth={1.6} /> },
  { id: 'model', label: '模型与密钥', icon: <KeyRound className="size-3.5" strokeWidth={1.6} /> },
  { id: 'data', label: '数据与采集', icon: <Database className="size-3.5" strokeWidth={1.6} /> },
  { id: 'arena', label: '演练场', icon: <Compass className="size-3.5" strokeWidth={1.6} /> },
  { id: 'advanced', label: '高级', icon: <Settings2 className="size-3.5" strokeWidth={1.6} /> },
];

const SettingRow: React.FC<{ label: string; hint?: React.ReactNode; children: React.ReactNode }> = ({
  label,
  hint,
  children,
}) => (
  <div className="flex flex-col gap-2.5 px-4 py-3.5 @md:flex-row @md:items-center @md:justify-between @md:gap-6">
    <div className="min-w-0">
      <div className="text-dense font-medium text-[var(--text-primary)]">{label}</div>
      {hint ? (
        <div className="mt-0.5 text-meta leading-relaxed text-pretty text-[var(--text-tertiary)]">{hint}</div>
      ) : null}
    </div>
    <div className="shrink-0">{children}</div>
  </div>
);

const SectionHeader: React.FC<{ title: string; description?: string; action?: React.ReactNode }> = ({
  title,
  description,
  action,
}) => (
  <header className="mb-5 flex flex-col gap-3 @md:flex-row @md:items-center @md:justify-between">
    <div className="min-w-0">
      <h2 className="text-subtitle font-semibold tracking-[-0.01em] text-[var(--text-primary)]">{title}</h2>
      {description ? (
        <p className="mt-0.5 max-w-[62ch] text-dense leading-relaxed text-pretty text-[var(--text-tertiary)]">
          {description}
        </p>
      ) : null}
    </div>
    {action ? <div className="shrink-0">{action}</div> : null}
  </header>
);

export const SettingsView: React.FC = () => {
  const { theme, toggleTheme, colorConvention, setColorConvention, resetChecklist, openWelcome } =
    useUiStore();
  const setSpace = useSetSpace();
  const searchSection = useSearch({ strict: false }).section as Section | undefined;
  const [section, setSection] = useState<Section>(searchSection ?? 'preferences');

  useEffect(() => {
    if (searchSection) setSection(searchSection);
  }, [searchSection]);

  const { data: status } = useQuery({
    queryKey: ['init-status'],
    queryFn: () => orpcClient.system.initStatus(),
  });
  const { data: campaigns = [] } = useQuery({
    queryKey: ['campaigns'],
    queryFn: () => orpcClient.campaigns.list(),
    enabled: section === 'arena',
  });

  const startChapter = () => {
    setSpace('situation');
    resetChecklist();
  };

  const navRef = useRef<HTMLElement>(null);
  const indicatorRef = useRef<HTMLSpanElement>(null);
  const tabRefs = useRef<Partial<Record<Section, HTMLButtonElement | null>>>({});
  const sectionRef = useRef(section);
  sectionRef.current = section;
  const hasPositionedRef = useRef(false);

  useLayoutEffect(() => {
    const indicator = indicatorRef.current;
    const btn = tabRefs.current[section];
    if (!indicator || !btn) return;
    const x = btn.offsetLeft;
    const width = btn.offsetWidth;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce || !hasPositionedRef.current) {
      gsap.killTweensOf(indicator);
      gsap.set(indicator, { x, width, autoAlpha: 1 });
      hasPositionedRef.current = true;
      return;
    }
    gsap.to(indicator, {
      x,
      width,
      autoAlpha: 1,
      duration: 0.24,
      ease: 'power3.out',
      overwrite: 'auto',
    });
  }, [section]);

  useEffect(() => {
    const nav = navRef.current;
    if (!nav || typeof ResizeObserver === 'undefined') return;
    let lastWidth = nav.clientWidth;
    const ro = new ResizeObserver(() => {
      if (nav.clientWidth === lastWidth) return;
      lastWidth = nav.clientWidth;
      const indicator = indicatorRef.current;
      const btn = tabRefs.current[sectionRef.current];
      if (!indicator || !btn) return;
      gsap.killTweensOf(indicator);
      gsap.set(indicator, { x: btn.offsetLeft, width: btn.offsetWidth, autoAlpha: 1 });
    });
    ro.observe(nav);
    return () => ro.disconnect();
  }, []);

  return (
    <div className="@container flex h-full flex-col overflow-hidden">
      <header className="shrink-0 border-b border-[var(--border-subtle)] bg-[var(--surface-base)] px-4 pt-4 @2xl:px-8 @2xl:pt-5">
        <div className="mx-auto w-full max-w-[960px]">
          <div className="flex items-center justify-between gap-3">
            <h1 className="text-title font-semibold tracking-[-0.015em] text-[var(--text-primary)]">设置</h1>
            <Button variant="secondary" size="sm" onClick={() => setSpace('doctor')}>
              <Stethoscope className="size-3.5" strokeWidth={1.6} />
              系统诊断
            </Button>
          </div>

          <nav
            ref={navRef}
            aria-label="设置分区"
            className="relative -mb-px mt-3 flex items-center gap-1 overflow-x-auto"
          >
            {SECTIONS.map((s) => {
              const active = section === s.id;
              return (
                <button
                  key={s.id}
                  ref={(el) => {
                    tabRefs.current[s.id] = el;
                  }}
                  type="button"
                  onClick={() => setSection(s.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`inline-flex shrink-0 items-center gap-1.5 px-3 py-2 text-dense font-medium whitespace-nowrap transition-colors duration-[var(--dur-fast)] ${
                    active
                      ? 'text-[var(--text-primary)]'
                      : 'text-[var(--text-tertiary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {s.icon}
                  <span>{s.label}</span>
                </button>
              );
            })}
            <span
              ref={indicatorRef}
              aria-hidden
              className="pointer-events-none absolute bottom-0 left-0 h-0.5 rounded-full bg-[var(--text-primary)] opacity-0"
            />
          </nav>
        </div>
      </header>

      {section === 'model' ? (
        <div className="min-h-0 flex-1 overflow-hidden px-4 py-5 @2xl:px-8 @2xl:py-6">
          <div className="mx-auto flex h-full min-h-0 w-full max-w-[960px] flex-col">
            <div className="shrink-0">
              <SectionHeader
                title="模型与密钥"
                description="密钥仅加密存储在本地，可按研判环节分别指定模型。"
                action={
                  <StatusDot
                    tone={status?.llm_configured ? 'ok' : 'warn'}
                    label={status?.llm_configured ? '已配置' : '待配置'}
                  />
                }
              />
            </div>
            <div data-tutorial="settings-model-workbench" className="min-h-0 flex-1">
              <ModelRegistryWorkbench />
            </div>
          </div>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 @2xl:px-8 @2xl:py-6">
          <div className="mx-auto w-full max-w-[960px]">
            {section === 'preferences' ? (
              <>
                <SectionHeader title="偏好" description="外观主题、金融涨跌配色与新手引导。" />
                <div className="space-y-6">
                  <section className="space-y-2">
                    <h3 className="px-1 text-meta font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">
                      外观与显示
                    </h3>
                    <div className="divide-y divide-[var(--border-subtle)] overflow-hidden rounded-lg border border-[var(--border-default)] bg-[var(--surface-base)]">
                      <SettingRow label="外观主题" hint="切换工作台浅色或深色界面">
                        <SegmentedControl
                          ariaLabel="外观主题"
                          value={theme}
                          onChange={(next) => {
                            if (next !== theme) toggleTheme();
                          }}
                          options={[
                            { value: 'light', label: '浅色' },
                            { value: 'dark', label: '深色' },
                          ]}
                        />
                      </SettingRow>
                      <SettingRow label="涨跌配色" hint="色觉障碍或黑白打印时建议选单色">
                        <Select
                          value={colorConvention}
                          onValueChange={(v) => setColorConvention(v as typeof colorConvention)}
                          ariaLabel="涨跌配色约定"
                          size="sm"
                          options={[
                            { value: 'cn', label: '红涨绿跌', hint: '中国惯例' },
                            { value: 'intl', label: '绿涨红跌', hint: '国际惯例' },
                            { value: 'mono', label: '单色', hint: '色觉无障碍' },
                          ]}
                        />
                      </SettingRow>
                    </div>
                  </section>

                  <section className="space-y-2">
                    <h3 className="px-1 text-meta font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">
                      引导与重置
                    </h3>
                    <div className="divide-y divide-[var(--border-subtle)] overflow-hidden rounded-lg border border-[var(--border-default)] bg-[var(--surface-base)]">
                      <SettingRow label="上手清单" hint="在侧栏重新显示 5 步上手清单">
                        <Button variant="secondary" size="sm" onClick={resetChecklist}>
                          <Compass className="size-3.5" strokeWidth={1.6} />
                          重置清单
                        </Button>
                      </SettingRow>
                      <SettingRow label="欢迎向导" hint="重新运行首次启动配置">
                        <Button variant="secondary" size="sm" onClick={openWelcome}>
                          <Sparkles className="size-3.5" strokeWidth={1.6} />
                          重新打开
                        </Button>
                      </SettingRow>
                    </div>
                  </section>
                </div>
              </>
            ) : null}

            {section === 'data' ? (
              <>
                <SectionHeader
                  title="数据与采集"
                  description="巡检节奏、预算上限与告警触达通道。"
                  action={
                    <Button variant="secondary" size="sm" onClick={() => setSpace('library')}>
                      打开资料库
                    </Button>
                  }
                />
                <MonitorSettings />
              </>
            ) : null}

            {section === 'arena' ? (
              <>
                <SectionHeader
                  title="演练场"
                  description="基于历史危机场景的沙盘推演，不影响正式研判记录。"
                  action={
                    <Button variant="primary" size="sm" onClick={startChapter}>
                      <Sparkles className="size-3.5" strokeWidth={1.8} />
                      从第一章开始
                    </Button>
                  }
                />
                {campaigns.length === 0 ? (
                  <div className="py-6 text-dense text-[var(--text-tertiary)]">
                    历史危机情景将由服务端提供，当前数据源尚未接入。
                  </div>
                ) : (
                  <div className="divide-y divide-[var(--border-subtle)] overflow-hidden rounded-lg border border-[var(--border-default)] bg-[var(--surface-base)]">
                    {campaigns.map((c, index) => (
                      <div
                        key={c.id}
                        className="flex flex-col gap-3 px-4 py-3.5 transition-colors hover:bg-[var(--surface-elevated)]/40 @md:flex-row @md:items-start @md:justify-between"
                      >
                        <div className="flex min-w-0 flex-1 items-start gap-3">
                          <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--surface-inset)] font-mono-code text-dense text-[var(--text-secondary)]">
                            {String(index + 1).padStart(2, '0')}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-dense font-medium text-[var(--text-primary)]">
                                {c.title}
                              </span>
                              <Badge tone="neutral">{c.difficulty}</Badge>
                              <span className="text-meta tabular-nums text-[var(--text-tertiary)]">
                                {c.date}
                              </span>
                            </div>
                            <p className="mt-1 text-dense leading-relaxed text-pretty text-[var(--text-tertiary)]">
                              {c.subtitle || c.narrative}
                            </p>
                          </div>
                        </div>
                        <Button
                          variant="secondary"
                          size="sm"
                          className="shrink-0 self-start"
                          onClick={startChapter}
                        >
                          开始
                          <ChevronRight className="size-3.5" strokeWidth={1.8} />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </>
            ) : null}

            {section === 'advanced' ? (
              <>
                <SectionHeader
                  title="高级"
                  description="本地引擎状态、数据目录与安全边界。"
                  action={
                    <Button variant="primary" size="sm" onClick={() => setSpace('doctor')}>
                      <Stethoscope className="size-3.5" strokeWidth={1.8} />
                      打开诊断
                    </Button>
                  }
                />
                <div className="space-y-6">
                  <AuthSettings />
                  <section className="space-y-2">
                    <h3 className="px-1 text-meta font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">
                      运行时摘要
                    </h3>
                    <div className="divide-y divide-[var(--border-subtle)] overflow-hidden rounded-lg border border-[var(--border-default)] bg-[var(--surface-base)]">
                      <SettingRow label="量化内核">
                        <StatusDot
                          tone={status?.kernel_ready ? 'ok' : 'danger'}
                          label={status?.kernel_ready ? '就绪' : '未响应'}
                        />
                      </SettingRow>
                      <SettingRow label="采集服务">
                        <StatusDot
                          tone={status?.collector_ready ? 'ok' : 'warn'}
                          label={status?.collector_ready ? '在线' : '未启动'}
                        />
                      </SettingRow>
                      <SettingRow label="向量检索模式">
                        <span className="text-dense text-[var(--text-secondary)]">
                          {embeddingModeLabel(status?.embedding_mode)}
                        </span>
                      </SettingRow>
                      <SettingRow label="工作区观测数">
                        <span className="font-mono-code text-dense tabular-nums text-[var(--text-secondary)]">
                          {status?.workspace_obs_count ?? 0}
                        </span>
                      </SettingRow>
                      <SettingRow label="工作区序列数">
                        <span className="font-mono-code text-dense tabular-nums text-[var(--text-secondary)]">
                          {status?.workspace_series_count ?? 0}
                        </span>
                      </SettingRow>
                    </div>
                  </section>

                  <UpdateSettings />

                  <section className="space-y-2">
                    <h3 className="px-1 text-meta font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">
                      安全与存储边界
                    </h3>
                    <div className="divide-y divide-[var(--border-subtle)] overflow-hidden rounded-lg border border-[var(--border-default)] bg-[var(--surface-base)]">
                      <SettingRow label="数据目录">
                        <span className="font-mono-code text-dense text-[var(--text-secondary)]">~/.cbr</span>
                      </SettingRow>
                      <SettingRow label="密钥存储">
                        <span className="text-dense text-[var(--text-secondary)]">本地加密保存</span>
                      </SettingRow>
                      <SettingRow label="进程隔离">
                        <span className="text-dense text-[var(--text-secondary)]">渲染进程无 Node 权限</span>
                      </SettingRow>
                    </div>
                  </section>
                </div>
              </>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
};
