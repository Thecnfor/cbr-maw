import { IconButton, Kbd, Toaster, Tooltip, TooltipProvider } from '@cbr-maw/design-system';
import { useGSAP } from '@gsap/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Outlet, useNavigate, useRouterState, useSearch } from '@tanstack/react-router';
import { Command } from 'cmdk';
import { gsap } from 'gsap';
import {
  Activity,
  Database,
  FlaskConical,
  MessageSquarePlus,
  MessagesSquare,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRight,
  RefreshCw,
  Search,
  Settings,
  Stethoscope,
  Sun,
  Users,
} from 'lucide-react';
import type React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AiDock } from '../features/ai/AiDock';
import { SessionList } from '../features/ai/SessionList';
import { WelcomeOverlay } from '../features/onboarding/WelcomeOverlay';
import { TutorialSpotlight } from '../features/tutorial/TutorialSpotlight';
import {
  fetchDataCards,
  fetchInitStatus,
  fetchInvestigations,
  fetchLibrarySources,
  fetchResearchUnit,
  fetchSeriesCatalog,
  fetchSituationOverview,
} from '../lib/api';
import { buildCommandTable, requiresApproval } from '../lib/commands';
import { desktopBridge } from '../lib/desktop';
import { useSetSpace } from '../lib/nav';
import { isSpace, SPACE_GROUPS, SPACE_META, type SpaceId } from '../lib/spaces';
import type { Search as SearchParams } from '../router';
import { useAgentSessionStore } from '../store/agentSession';
import { useCaseStore } from '../store/case';
import { usePageContextStore } from '../store/pageContext';
import { useRunStore } from '../store/run';
import { useUiStore } from '../store/ui';
import { AgentPill } from './AgentPill';
import { PersonalSpace } from './PersonalSpace';
import { WindowControls } from './WindowControls';

gsap.registerPlugin(useGSAP);

const NAV_ICONS: Record<SpaceId, React.FC<{ className?: string; strokeWidth?: number }>> = {
  ai: MessagesSquare,
  situation: Activity,
  investigation: MessageSquarePlus,
  experiments: FlaskConical,
  library: Database,
  brainstorm: Users,
  doctor: Stethoscope,
  settings: Settings,
};

/** 命令表动作 ID → 图标；未登记的动作回退到通用图标。 */
const ACTION_ICONS: Record<string, React.FC<{ className?: string; strokeWidth?: number }>> = {
  'ui.new_investigation': MessageSquarePlus,
  'ui.open_ai': MessagesSquare,
  'ui.go_now': RefreshCw,
  'ui.run_doctor': Stethoscope,
};

interface NavItemProps {
  id: SpaceId;
  active: boolean;
  collapsed: boolean;
  onClick: () => void;
}

const NavItem: React.FC<NavItemProps> = ({ id, active, collapsed, onClick }) => {
  const meta = SPACE_META[id];
  const Icon = NAV_ICONS[id];

  const button = (
    <button
      type="button"
      data-space={id}
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      aria-label={meta.label}
      title={collapsed ? `${meta.label} · ${meta.hint}` : undefined}
      className={`group relative flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-dense font-medium transition-colors duration-[var(--dur-fast)] ease-[var(--ease-out)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
        active
          ? 'bg-[var(--surface-elevated)] text-[var(--text-primary)]'
          : 'text-[var(--text-secondary)] hover:bg-[var(--surface-inset)] hover:text-[var(--text-primary)]'
      }`}
    >
      <Icon className="size-[17px] shrink-0" strokeWidth={active ? 1.9 : 1.6} />
      <span
        aria-hidden={collapsed || undefined}
        className={`grid min-w-0 flex-1 overflow-hidden transition-[grid-template-columns] duration-[var(--dur-slow)] ease-[var(--ease-out)] ${
          collapsed ? 'grid-cols-[0fr]' : 'grid-cols-[1fr]'
        }`}
      >
        <span data-nav-fade className="min-w-0 overflow-hidden whitespace-nowrap text-left">
          {meta.label}
        </span>
      </span>
    </button>
  );

  return button;
};

export const AppShell: React.FC = () => {
  const setSpace = useSetSpace();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const rawSpace = pathname.replace(/^\//, '');
  const space: SpaceId = isSpace(rawSpace) ? rawSpace : 'situation';
  const search = useSearch({ strict: false }) as Partial<SearchParams>;

  const {
    theme,
    toggleTheme,
    sidebarCollapsed,
    setSidebarCollapsed,
    cmdkOpen,
    setCmdkOpen,
    aiDockOpen,
    setAiDockOpen,
  } = useUiStore();

  const { asOf, setAsOf, setCurrentCard } = useCaseStore();

  // 会话即研究单元：切换会话后从后端拉取该会话的研究时钟，灌回 as_of，
  // 使态势/研判/检索都按会话自己的时点工作，而不是沿用上一个会话的时点。
  const activeSessionId = useAgentSessionStore((s) => s.activeSessionId);
  useEffect(() => {
    if (!activeSessionId) return;
    let cancelled = false;
    void fetchResearchUnit(activeSessionId)
      .then((unit) => {
        if (cancelled) return;
        if (unit.asOf && unit.asOf !== asOf) setAsOf(unit.asOf);
      })
      .catch(() => {
        /* 研究单元暂不可用时保持当前时点，不阻断界面。 */
      });
    return () => {
      cancelled = true;
    };
    // asOf 刻意不进依赖：只在会话切换时拉取一次，避免与时点自身写入形成回环。
  }, [activeSessionId]);

  // 没有登记上下文的页面（研究、诊断、设置）至少让侧舱知道「现在在哪」；
  // /ai 本身保留离开前一页的事实，供全屏工作台继续使用。
  useEffect(() => {
    if (space === 'ai') return;
    const store = usePageContextStore.getState();
    if (store.space === space) return;
    store.setPageContext({
      space,
      title: SPACE_META[space].label,
      facts: [
        {
          label: '时点',
          value: new Date(asOf).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' }),
        },
      ],
    });
    // 全空间 ViewContext 兜底（§10.2）：页面自身没登记结构化视图时，
    // 至少让 Copilot 知道当前在哪个空间；页面已登记 resources 则不覆盖。
    const current = store.view;
    if (!current.resources || current.resources.length === 0) {
      store.setViewContext({ resources: [`space://${space}`], selection: null });
    }
  }, [space, asOf]);

  const clearChat = useRunStore((s) => s.clearChat);
  const clearRunEvents = useRunStore((s) => s.clearRunEvents);

  const bridge = desktopBridge();
  const showWindowControls = Boolean(bridge) && bridge?.platform !== 'darwin';

  // 业务中心（utilityProcess）状态：启动中 / 重启中时给出显式提示，
  // 请求会在 `lib/bridge.ts` 内等待握手完成，不会偷偷回退 HTTP。
  const [bridgeStatus, setBridgeStatus] = useState<'ready' | 'starting' | 'restarting' | null>(() => {
    if (!desktopBridge()) return null;
    return window.cbrBridge?.ready() ? 'ready' : 'starting';
  });

  useEffect(() => {
    if (!desktopBridge()) return;
    const onStatus = (event: Event) => {
      const status = (event as CustomEvent<string>).detail;
      if (status === 'ready' || status === 'restarting') setBridgeStatus(status);
    };
    window.addEventListener('cbr:bridge:status', onStatus);
    return () => window.removeEventListener('cbr:bridge:status', onStatus);
  }, []);
  const modKey = typeof navigator !== 'undefined' && navigator.platform.includes('Mac') ? '⌘' : 'Ctrl';
  const queryClient = useQueryClient();
  const mainRef = useRef<HTMLElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const indicatorRef = useRef<HTMLSpanElement>(null);
  const indicatorPlaced = useRef(false);

  const { data: status, isError: statusError } = useQuery({
    queryKey: ['init-status'],
    queryFn: fetchInitStatus,
    refetchInterval: 15000,
  });

  // 桌面端空间切换必须零等待：首屏空闲时把各视图的首屏数据预取进 Query 缓存，
  // 用户点导航时直接命中缓存，不再出现骨架屏或「加载中」。
  useEffect(() => {
    const prefetch = () => {
      void queryClient.prefetchQuery({
        queryKey: ['situation-overview', asOf],
        queryFn: () => fetchSituationOverview(asOf),
      });
      void queryClient.prefetchQuery({ queryKey: ['investigations'], queryFn: fetchInvestigations });
      void queryClient.prefetchQuery({ queryKey: ['library-sources'], queryFn: fetchLibrarySources });
      void queryClient.prefetchQuery({ queryKey: ['data-cards', asOf], queryFn: () => fetchDataCards(asOf) });
      void queryClient.prefetchQuery({ queryKey: ['series-catalog'], queryFn: fetchSeriesCatalog });
    };
    const idleId =
      typeof window.requestIdleCallback === 'function'
        ? window.requestIdleCallback(prefetch, { timeout: 1200 })
        : undefined;
    const timer = idleId === undefined ? window.setTimeout(prefetch, 400) : undefined;
    return () => {
      if (idleId !== undefined) window.cancelIdleCallback(idleId);
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [queryClient, asOf]);

  // 单页切换：只做极短的透明度淡入，去掉任何位移，
  // 桌面应用应是内容就位、仅一次轻微显影。
  useEffect(() => {
    if (!mainRef.current) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const ctx = gsap.context(() => {
      gsap.fromTo(
        mainRef.current,
        { opacity: 0.82 },
        { opacity: 1, duration: 0.12, ease: 'power1.out', clearProps: 'opacity' },
      );
    });
    return () => ctx.revert();
  }, [space]);

  // 深链接 ?run=xxx 只对研判页有意义。其他空间带着它时只去掉这个参数，
  // 不再强制跳回研判页——否则用户切到任何页面都会被立刻弹回来。
  useEffect(() => {
    if (search.run && space !== 'investigation') {
      void navigate({
        to: '/$space',
        params: { space },
        search: (prev: Partial<SearchParams>) => {
          const { run: _run, ...rest } = prev;
          return rest;
        },
        replace: true,
      });
    }
  }, [search.run, space, navigate]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdkOpen(!cmdkOpen);
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        if (space !== 'ai') setAiDockOpen(!aiDockOpen);
      }
      if ((e.metaKey || e.ctrlKey) && e.key === '\\') {
        e.preventDefault();
        const ui = useUiStore.getState();
        ui.setSidebarCollapsed(!ui.sidebarCollapsed);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [cmdkOpen, setCmdkOpen, aiDockOpen, setAiDockOpen, space]);

  const newInvestigation = useCallback(() => {
    clearChat();
    clearRunEvents();
    setCurrentCard(null);
    void navigate({ to: '/$space', params: { space: 'investigation' }, search: {} });
  }, [clearChat, clearRunEvents, navigate, setCurrentCard]);

  const goNow = useCallback(() => {
    setAsOf(new Date().toISOString());
    setSpace('situation');
  }, [setAsOf, setSpace]);

  const openDoctor = useCallback(() => setSpace('doctor'), [setSpace]);

  // 统一命令表（§10.2）：Cmd+K 与 Copilot 共用同一张带风险等级的表。
  const commandTable = buildCommandTable({
    spaces: (Object.keys(SPACE_META) as SpaceId[]).map((id) => ({
      id,
      label: SPACE_META[id].label,
      hint: SPACE_META[id].hint,
    })),
  });

  const runCommand = useCallback(
    (id: string) => {
      setCmdkOpen(false);
      if (id.startsWith('ui.navigate.')) {
        const next = id.slice('ui.navigate.'.length);
        if (isSpace(next)) setSpace(next);
        return;
      }
      switch (id) {
        case 'ui.new_investigation':
          newInvestigation();
          return;
        case 'ui.open_ai':
          setSpace('ai');
          return;
        case 'ui.go_now':
          goNow();
          return;
        case 'ui.run_doctor':
          openDoctor();
          return;
        default:
          // L2（如触发采集）需审批，命令面板不直接执行；留待 Copilot ask_human。
          return;
      }
    },
    [setCmdkOpen, setSpace, newInvestigation, goNow, openDoctor],
  );

  // 原生菜单（Electron Menu）通过 preload 转发成 DOM 事件，渲染层只负责响应。
  useEffect(() => {
    const onMenu = (event: Event) => {
      const action = (event as CustomEvent<string>).detail;
      if (action === 'command-palette') {
        setCmdkOpen(true);
        return;
      }
      if (action === 'new-investigation') {
        newInvestigation();
        return;
      }
      if (action === 'toggle-ai') {
        if (space !== 'ai') setAiDockOpen(!useUiStore.getState().aiDockOpen);
        return;
      }
      if (action.startsWith('space:')) {
        const next = action.slice('space:'.length);
        if (isSpace(next)) setSpace(next);
      }
    };
    window.addEventListener('cbr:menu', onMenu);
    return () => window.removeEventListener('cbr:menu', onMenu);
  }, [newInvestigation, setCmdkOpen, setSpace, space]);

  const healthy = Boolean(status?.kernel_ready);
  const configured = Boolean(status?.llm_configured);
  const statusTone: 'neutral' | 'ok' | 'warn' | 'danger' = statusError
    ? 'danger'
    : status === undefined
      ? 'neutral'
      : !healthy
        ? 'danger'
        : !configured
          ? 'warn'
          : 'ok';
  const statusText = statusError
    ? '服务未响应'
    : status === undefined
      ? '正在连接'
      : !healthy
        ? '引擎未连接'
        : !configured
          ? '模型未配置'
          : '运行正常';

  // 活跃指示条是一条连续的线，在导航项之间滑动，而不是每项各自闪一下。
  // 系统入口独立贴在底部，所以位置统一按 nav 的坐标换算，跨容器也能对准。
  useGSAP(
    () => {
      const indicator = indicatorRef.current;
      const nav = navRef.current;
      if (!indicator || !nav) return;
      const target = nav.querySelector<HTMLElement>(`[data-space="${space}"]`);
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (!target) {
        gsap.to(indicator, { autoAlpha: 0, duration: reduce ? 0 : 0.15 });
        return;
      }
      const navRect = nav.getBoundingClientRect();
      const rect = target.getBoundingClientRect();
      const height = 16;
      const x = rect.left - navRect.left;
      const y = rect.top - navRect.top + (rect.height - height) / 2;
      if (!indicatorPlaced.current || reduce) {
        gsap.set(indicator, { x, y, height, autoAlpha: 1 });
        indicatorPlaced.current = true;
        return;
      }
      gsap.to(indicator, {
        x,
        y,
        height,
        autoAlpha: 1,
        duration: 0.34,
        ease: 'power3.out',
        overwrite: 'auto',
      });
    },
    { dependencies: [space, sidebarCollapsed], scope: navRef },
  );

  // 展开时文字依次归位；收起时不拖泥带水。
  useGSAP(
    () => {
      if (sidebarCollapsed) {
        gsap.set('[data-nav-fade]', { clearProps: 'all' });
        return;
      }
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      gsap.from('[data-nav-fade]', {
        autoAlpha: 0,
        x: -3,
        duration: 0.2,
        stagger: 0.012,
        ease: 'power2.out',
        clearProps: 'all',
      });
    },
    { dependencies: [sidebarCollapsed], scope: navRef },
  );

  const aiActive = space === 'ai';
  const shortcut = modKey === '⌘' ? '⌘J' : 'Ctrl J';

  const aiButton = (
    <button
      type="button"
      data-space="ai"
      onClick={() => setSpace('ai')}
      aria-current={aiActive ? 'page' : undefined}
      aria-label="AI 工作台"
      title={sidebarCollapsed ? 'AI 工作台' : undefined}
      className={`group relative flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-dense font-medium transition-colors duration-[var(--dur-fast)] ease-[var(--ease-out)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
        aiActive
          ? 'bg-[var(--surface-elevated)] text-[var(--text-primary)]'
          : 'text-[var(--text-secondary)] hover:bg-[var(--surface-inset)] hover:text-[var(--text-primary)]'
      }`}
    >
      <MessagesSquare className="size-[17px] shrink-0" strokeWidth={aiActive ? 1.9 : 1.6} />
      <span
        aria-hidden={sidebarCollapsed || undefined}
        className={`grid min-w-0 flex-1 overflow-hidden transition-[grid-template-columns] duration-[var(--dur-slow)] ease-[var(--ease-out)] ${
          sidebarCollapsed ? 'grid-cols-[0fr]' : 'grid-cols-[1fr]'
        }`}
      >
        <span data-nav-fade className="min-w-0 overflow-hidden whitespace-nowrap text-left">
          AI 工作台
        </span>
      </span>
    </button>
  );

  return (
    <TooltipProvider>
      <div className="flex h-dvh w-screen flex-col overflow-hidden bg-[var(--surface-sunken)] text-body text-[var(--text-primary)]">
        {/* biome-ignore lint/a11y/noStaticElementInteractions: 标题栏双击最大化是桌面惯例，键盘用户走窗口菜单 */}
        <header
          onDoubleClick={(e) => {
            // 双击空白处切换最大化；任何交互控件都不参与。
            if (
              (e.target as HTMLElement).closest(
                'button, a, input, kbd, select, textarea, [role="button"], [role="menuitem"]',
              )
            ) {
              return;
            }
            bridge?.maximize();
          }}
          className={`flex h-12 shrink-0 items-center justify-between gap-4 border-b border-[var(--border-subtle)] bg-[var(--surface-base)] [-webkit-app-region:drag] ${
            showWindowControls ? 'pr-0' : 'pr-2'
          }`}
        >
          <div
            className={`flex min-w-0 items-center gap-2 ${bridge?.platform === 'darwin' ? 'pl-20' : 'pl-2'}`}
          >
            <Tooltip content={`${sidebarCollapsed ? '展开侧栏' : '收起侧栏'} · ${modKey}\\`} side="bottom">
              <IconButton
                label={sidebarCollapsed ? '展开侧栏' : '收起侧栏'}
                onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
                className="[-webkit-app-region:no-drag]"
              >
                {sidebarCollapsed ? (
                  <PanelLeftOpen className="size-4" strokeWidth={1.6} />
                ) : (
                  <PanelLeftClose className="size-4" strokeWidth={1.6} />
                )}
              </IconButton>
            </Tooltip>

            <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-[5px] bg-[var(--accent-primary)] text-[var(--accent-ink)]">
              <Activity className="size-3" strokeWidth={2.2} />
            </span>
            <span className="shrink-0 text-body font-semibold tracking-[-0.01em]">CBR-MAW</span>
            <span className="mx-0.5 h-3 w-px shrink-0 bg-[var(--border-default)]" aria-hidden />
            <span className="truncate text-dense text-[var(--text-secondary)]">
              {SPACE_META[space].label}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 [-webkit-app-region:no-drag]">
            <button
              type="button"
              onClick={() => setCmdkOpen(true)}
              aria-label="搜索与跳转"
              className="hidden h-7 w-[180px] items-center gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-inset)] px-2 text-[var(--text-tertiary)] transition-colors duration-[var(--dur-fast)] ease-[var(--ease-out)] hover:border-[var(--border-default)] hover:text-[var(--text-secondary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] sm:inline-flex xl:w-[220px]"
            >
              <Search className="size-3.5 shrink-0" strokeWidth={1.6} />
              <span className="min-w-0 flex-1 truncate text-left text-dense">搜索</span>
              <Kbd className="shrink-0">{modKey === '⌘' ? '⌘K' : 'Ctrl K'}</Kbd>
            </button>
            <IconButton label="搜索与跳转" onClick={() => setCmdkOpen(true)} className="sm:hidden">
              <Search className="size-4" strokeWidth={1.6} />
            </IconButton>

            <AgentPill
              onOpenRun={() => setSpace('investigation')}
              onNewRun={newInvestigation}
              onOpenAi={() => setSpace('ai')}
            />

            {space === 'ai' ? null : (
              <Tooltip content={`${aiDockOpen ? '收起' : '打开'}侧舱 · ${shortcut}`} side="bottom">
                <IconButton
                  label={aiDockOpen ? '收起侧舱' : '打开侧舱'}
                  aria-pressed={aiDockOpen}
                  onClick={() => setAiDockOpen(!aiDockOpen)}
                  className={aiDockOpen ? 'bg-[var(--surface-elevated)] text-[var(--text-primary)]' : ''}
                >
                  <PanelRight className="size-4" strokeWidth={1.6} />
                </IconButton>
              </Tooltip>
            )}

            <Tooltip content={theme === 'dark' ? '切换到浅色' : '切换到深色'} side="bottom">
              <IconButton label={theme === 'dark' ? '切换到浅色' : '切换到深色'} onClick={toggleTheme}>
                {theme === 'dark' ? (
                  <Sun className="size-4" strokeWidth={1.6} />
                ) : (
                  <Moon className="size-4" strokeWidth={1.6} />
                )}
              </IconButton>
            </Tooltip>

            <WindowControls className="ml-0.5" />
          </div>
        </header>

        {bridgeStatus && bridgeStatus !== 'ready' ? (
          <div
            role="status"
            aria-live="polite"
            className="flex h-7 shrink-0 items-center justify-center border-b border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 text-dense text-[var(--text-secondary)]"
          >
            业务中心{bridgeStatus === 'restarting' ? '重启中' : '启动中'}
            ，操作会在就绪后自动继续…
          </div>
        ) : null}

        <div className="flex min-h-0 flex-1 overflow-hidden">
          <nav
            ref={navRef}
            aria-label="主导航"
            className={`relative flex shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--surface-base)] transition-[width] duration-[var(--dur-slow)] ease-[var(--ease-out)] ${
              sidebarCollapsed ? 'w-14' : 'w-[248px]'
            }`}
          >
            <span
              ref={indicatorRef}
              aria-hidden
              className="pointer-events-none absolute left-0 top-0 z-10 w-0.5 rounded-full bg-[var(--accent-primary)] opacity-0"
            />
            <div className="shrink-0 p-2 pb-1">{aiButton}</div>

            <div className="shrink-0 overflow-x-hidden px-2 pb-1">
              {SPACE_GROUPS.filter((group) => group.id === 'analysis').map((group) => {
                // AI 工作台固定在侧栏顶部，不重复出现在分组里。
                const items = (Object.keys(SPACE_META) as SpaceId[]).filter(
                  (id) => id !== 'ai' && SPACE_META[id].group === group.id,
                );
                if (items.length === 0) return null;
                return (
                  <section key={group.id} className="pt-3 first:pt-1">
                    {/* 标题槽在两种宽度下同高：收起时只换了内容，列表不会纵向跳动。 */}
                    <div data-nav-fade className="relative h-[22px]">
                      <h2
                        className={`absolute bottom-1 left-2 right-2 text-meta font-normal text-[var(--text-tertiary)] transition-opacity duration-[var(--dur-base)] ease-[var(--ease-out)] ${
                          sidebarCollapsed ? 'opacity-0' : 'opacity-100'
                        }`}
                      >
                        {group.label}
                      </h2>
                    </div>
                    <div className="flex flex-col gap-1">
                      {items.map((id) => (
                        <NavItem
                          key={id}
                          id={id}
                          active={space === id}
                          collapsed={sidebarCollapsed}
                          onClick={() => setSpace(id)}
                        />
                      ))}
                    </div>
                  </section>
                );
              })}
            </div>

            {/* 会话列表：始终占据剩余高度，保证「知识」与个人空间贴底。
                收起侧栏时整段内容淡出、只做占位，分隔线同步隐形，窄轨里不留孤线。 */}
            <div
              className={`min-h-0 flex-1 overflow-hidden border-t transition-[border-color] duration-[var(--dur-base)] ease-[var(--ease-out)] ${
                sidebarCollapsed ? 'border-transparent' : 'border-[var(--border-subtle)]'
              }`}
            >
              <section
                aria-hidden={sidebarCollapsed || undefined}
                className={`flex h-full min-h-0 flex-col px-2 pb-1 pt-3 transition-opacity duration-[var(--dur-base)] ease-[var(--ease-out)] ${
                  sidebarCollapsed ? 'pointer-events-none opacity-0' : 'opacity-100'
                }`}
              >
                <SessionList variant="sidebar" fill withSearch />
              </section>
            </div>

            {/* 知识分组下移到会话之后，和系统入口一起收在底部。
                分区线放在外层容器上，展开时是一条贯通整栏的发丝线；
                收起时隐形，窄栏里不再出现居中的短横，也就没有「两条短线」的冗余。 */}
            <div
              className={`shrink-0 overflow-x-hidden border-t px-2 transition-[border-color] duration-[var(--dur-base)] ease-[var(--ease-out)] ${
                sidebarCollapsed ? 'border-transparent' : 'border-[var(--border-subtle)]'
              }`}
            >
              {SPACE_GROUPS.filter((group) => group.id === 'knowledge').map((group) => {
                const items = (Object.keys(SPACE_META) as SpaceId[]).filter(
                  (id) => id !== 'ai' && SPACE_META[id].group === group.id,
                );
                return (
                  <section key={group.id} className="pt-1.5">
                    <div data-nav-fade className="relative h-[22px]">
                      <h2
                        className={`absolute bottom-1 left-2 right-2 text-meta font-normal text-[var(--text-tertiary)] transition-opacity duration-[var(--dur-base)] ease-[var(--ease-out)] ${
                          sidebarCollapsed ? 'opacity-0' : 'opacity-100'
                        }`}
                      >
                        {group.label}
                      </h2>
                    </div>
                    <div className="flex flex-col gap-0.5 pb-1.5">
                      {items.map((id) => (
                        <NavItem
                          key={id}
                          id={id}
                          active={space === id}
                          collapsed={sidebarCollapsed}
                          onClick={() => setSpace(id)}
                        />
                      ))}
                    </div>
                  </section>
                );
              })}
            </div>

            {/* 底部固定区：个人空间面板里已有设置与诊断，这里不再重复系统入口。 */}
            <div className="shrink-0 border-t border-[var(--border-subtle)] p-2">
              <PersonalSpace
                collapsed={sidebarCollapsed}
                navRef={navRef}
                statusTone={statusTone}
                statusText={statusText}
                model={status?.llm_model ?? null}
                observations={status?.workspace_obs_count ?? 0}
                series={status?.workspace_series_count ?? 0}
                onOpenSettings={() => setSpace('settings')}
                onOpenDoctor={openDoctor}
              />
            </div>
          </nav>

          <main id="main" ref={mainRef} className="min-w-0 flex-1 overflow-hidden">
            <Outlet />
          </main>

          <AiDock />
        </div>

        <Command.Dialog
          open={cmdkOpen}
          onOpenChange={setCmdkOpen}
          label="命令面板"
          loop
          overlayClassName="fixed inset-0 z-[var(--z-overlay)] bg-[var(--surface-scrim)] cmdk-overlay-enter"
          contentClassName="cmdk-content-enter fixed inset-x-0 top-[12vh] z-[var(--z-modal)] mx-auto w-[calc(100vw-2rem)] max-w-xl overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--surface-overlay)] shadow-[var(--shadow-e3)]"
        >
          <div className="flex items-center gap-2.5 border-b border-[var(--border-subtle)] px-4">
            <Search className="size-4 shrink-0 text-[var(--text-tertiary)]" strokeWidth={1.6} />
            <Command.Input
              placeholder="输入指令、切换空间或执行动作…"
              className="h-12 w-full bg-transparent text-body text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)]"
            />
            <Kbd className="shrink-0">Esc</Kbd>
          </div>
          <Command.List className="max-h-[min(60vh,26rem)] overflow-y-auto overscroll-contain p-1.5">
            <Command.Empty className="py-10 text-center text-dense text-[var(--text-tertiary)]">
              没有匹配项。
            </Command.Empty>
            <Command.Group
              heading="工作空间"
              className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:text-meta [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-[var(--text-tertiary)]"
            >
              {commandTable
                .filter((c) => c.group === '工作空间')
                .map((cmd) => {
                  const spaceId = cmd.id.slice('ui.navigate.'.length);
                  if (!isSpace(spaceId)) return null;
                  const Icon = NAV_ICONS[spaceId];
                  const meta = SPACE_META[spaceId];
                  return (
                    <Command.Item
                      key={cmd.id}
                      value={`${cmd.label} ${(cmd.keywords ?? []).join(' ')}`}
                      onSelect={() => runCommand(cmd.id)}
                      className="cmdk-item group flex h-9 items-center gap-2.5 rounded-md px-2.5 text-body text-[var(--text-secondary)]"
                    >
                      <Icon
                        className="size-4 shrink-0 text-[var(--text-tertiary)] transition-colors duration-[var(--dur-fast)] group-aria-selected:text-[var(--text-primary)]"
                        strokeWidth={1.6}
                      />
                      <span>前往 {meta.label}</span>
                      <span className="ml-auto text-meta text-[var(--text-tertiary)] transition-opacity duration-[var(--dur-fast)] opacity-70 group-aria-selected:opacity-100">
                        {meta.hint}
                      </span>
                    </Command.Item>
                  );
                })}
            </Command.Group>
            <Command.Group
              heading="动作"
              className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:text-meta [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-[var(--text-tertiary)]"
            >
              {commandTable
                .filter((c) => c.group === '动作' && !requiresApproval(c))
                .map((cmd) => {
                  const Icon = ACTION_ICONS[cmd.id] ?? MessageSquarePlus;
                  return (
                    <Command.Item
                      key={cmd.id}
                      value={`${cmd.label} ${(cmd.keywords ?? []).join(' ')}`}
                      onSelect={() => runCommand(cmd.id)}
                      className="cmdk-item group flex h-9 items-center gap-2.5 rounded-md px-2.5 text-body text-[var(--text-secondary)]"
                    >
                      <Icon
                        className="size-4 shrink-0 text-[var(--text-tertiary)] transition-colors duration-[var(--dur-fast)] group-aria-selected:text-[var(--text-primary)]"
                        strokeWidth={1.6}
                      />
                      <span>{cmd.label}</span>
                    </Command.Item>
                  );
                })}
            </Command.Group>
          </Command.List>
        </Command.Dialog>
        <TutorialSpotlight />
        <WelcomeOverlay />
        <Toaster />
      </div>
    </TooltipProvider>
  );
};
