import { cn, Toaster, TooltipProvider } from '@cbr-maw/design-system';
import { useGSAP } from '@gsap/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Outlet, useNavigate, useRouterState, useSearch } from '@tanstack/react-router';
import { gsap } from 'gsap';
import { MessagesSquare } from 'lucide-react';
import type React from 'react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Group, Panel, Separator, usePanelRef } from 'react-resizable-panels';
import { AiDock } from '../features/ai/AiDock';
import { WelcomeOverlay } from '../features/onboarding/WelcomeOverlay';
import { OnboardingChecklistCard } from '../features/tutorial/OnboardingChecklistCard';
import { TutorialSpotlight } from '../features/tutorial/TutorialSpotlight';
import { useAppCommand } from '../lib/appCommands';
import { buildCommandTable } from '../lib/commands';
import { desktopBridge } from '../lib/desktop';
import { useSetSpace } from '../lib/nav';
import { orpcClient } from '../lib/orpc';
import { AI_DOCK_MIN_WIDTH_PX, MAIN_MIN_WIDTH_PX, resolveShellLayout } from '../lib/shellLayout';
import { isSpace, SPACE_META, type SpaceId } from '../lib/spaces';
import type { ResearchUnit, SituationOverview } from '../lib/types';
import { useAgentUiSync } from '../lib/useAgentUiSync';
import type { Search as SearchParams } from '../router';
import { useAgentSessionStore } from '../store/agentSession';
import { useCaseStore } from '../store/case';
import { usePageContextStore } from '../store/pageContext';
import { useRunStore } from '../store/run';
import { isAiDockVisible, isWelcomeVisible, useUiStore } from '../store/ui';
import {
  AppShellHeader,
  deriveSystemStatus,
  ShellOverlayBackdrop,
  SidebarNav,
  useViewportWidth,
} from './AppShellChrome';
import { CommandPalette } from './CommandPalette';

gsap.registerPlugin(useGSAP);

export const AppShell: React.FC = () => {
  const setSpace = useSetSpace();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const rawSpace = pathname.replace(/^\//, '');
  const space: SpaceId = isSpace(rawSpace) ? rawSpace : 'situation';
  const search = useSearch({ strict: false }) as Partial<SearchParams>;

  const { theme, toggleTheme, sidebarCollapsed, setSidebarCollapsed, cmdkOpen, setCmdkOpen, setAiDockOpen } =
    useUiStore();
  const aiDockOpen = useUiStore(isAiDockVisible);
  const welcomeOpen = useUiStore(isWelcomeVisible);
  const dockLayout = useUiStore((s) => s.dockLayout);
  const setDockLayout = useUiStore((s) => s.setDockLayout);

  const { asOf, setAsOf, setCurrentCard } = useCaseStore();

  // 会话即研究单元：切换会话后拉取该会话的研究时钟灌回 as_of，避免沿用上一会话的时点。
  const activeSessionId = useAgentSessionStore((s) => s.activeSessionId);
  useEffect(() => {
    if (!activeSessionId) return;
    let cancelled = false;
    void orpcClient.agent
      .researchUnitGet({ id: activeSessionId })
      .then(({ unit }) => {
        if (cancelled) return;
        const u = unit as ResearchUnit;
        if (u.asOf && u.asOf !== asOf) setAsOf(u.asOf);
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
    // 全空间 ViewContext 兜底：页面自身没登记结构化视图时，
    // 至少让 Copilot 知道当前在哪个空间；页面已登记 resources 则不覆盖。
    const current = store.view;
    if (!current.resources || current.resources.length === 0) {
      store.setViewContext({ resources: [`space://${space}`], selection: null });
    }
  }, [space, asOf]);

  const clearRunEvents = useRunStore((s) => s.clearRunEvents);
  useAgentUiSync(space);

  const bridge = desktopBridge();
  const showWindowControls = Boolean(bridge) && bridge?.platform !== 'darwin';

  // 业务中心（utilityProcess）状态：启动中 / 重启中时给出显式提示，
  // 请求会在 `lib/bridge.ts` 内等待握手完成，不会偷偷回退 HTTP。
  const [bridgeStatus, setBridgeStatus] = useState<'ready' | 'starting' | 'restarting' | null>(() => {
    if (!desktopBridge()) return null;
    return 'ready';
  });
  const viewportWidth = useViewportWidth();
  const [compactSidebarOpen, setCompactSidebarOpen] = useState(false);

  useEffect(() => {
    if (viewportWidth >= 1280) setCompactSidebarOpen(false);
  }, [viewportWidth]);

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
  // AI 侧栏展开/收起：Panel 常驻，用 collapse/expand 触发宽度过渡，而不是整块挂载卸载。
  const dockPanelRef = usePanelRef();
  const dockReady = useRef(false);
  const [dockAnimating, setDockAnimating] = useState(false);

  const { data: status, isError: statusError } = useQuery({
    queryKey: ['init-status'],
    queryFn: () => orpcClient.system.initStatus(),
    refetchInterval: 15000,
  });

  // 桌面端空间切换必须零等待：首屏空闲时把各视图的首屏数据预取进 Query 缓存，
  // 用户点导航时直接命中缓存，不再出现骨架屏或「加载中」。
  useEffect(() => {
    const prefetch = () => {
      void queryClient.prefetchQuery({
        queryKey: ['situation-overview', asOf],
        queryFn: () => orpcClient.situation.overview({ asOf }) as Promise<SituationOverview>,
      });
      void queryClient.prefetchQuery({
        queryKey: ['investigations'],
        queryFn: () => orpcClient.investigations.list(),
      });
      void queryClient.prefetchQuery({
        queryKey: ['library-sources'],
        queryFn: () => orpcClient.knowledge.sources(),
      });
      void queryClient.prefetchQuery({
        queryKey: ['data-cards', asOf],
        queryFn: () => orpcClient.knowledge.dataCards({ asOf }),
      });
      void queryClient.prefetchQuery({
        queryKey: ['series-catalog'],
        queryFn: async () => {
          const res = await orpcClient.situation.seriesCatalog();
          return (res as { series?: unknown[] })?.series ?? [];
        },
      });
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
  // 用 layout 阶段写入初始透明度，避免新视图先以全不透明画出一帧再回退，产生闪跳。
  useLayoutEffect(() => {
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

  const layout = resolveShellLayout({
    viewportWidth,
    sidebarPrefCollapsed: sidebarCollapsed,
    compactSidebarOpen,
    aiDockOpen,
    onAiStage: space === 'ai',
  });
  const sidebarDisplayedCollapsed = layout.railCollapsed;
  // 宽屏且不在 AI 全屏舞台时，侧栏用内联分栏承载；窄屏仍走覆盖层。
  const wideDock = space !== 'ai' && !layout.aiDockAsOverlay;
  // 打开/收起 AI 侧栏时让 Panel 宽度过渡；首次挂载直接按持久化状态就位，不播放动画。
  useLayoutEffect(() => {
    if (!wideDock) {
      dockReady.current = false;
      setDockAnimating(false);
      return;
    }
    const panel = dockPanelRef.current;
    if (!panel) return;
    if (!dockReady.current) {
      dockReady.current = true;
      if (!aiDockOpen) panel.collapse();
      return;
    }
    setDockAnimating(true);
    // 等过渡类落进 DOM 后再改 flex-grow，否则尺寸变化会抢在过渡前完成、看起来是瞬切。
    const frame = requestAnimationFrame(() => {
      if (aiDockOpen) panel.expand();
      else panel.collapse();
    });
    const timer = window.setTimeout(() => setDockAnimating(false), 360);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [aiDockOpen, wideDock, dockPanelRef]);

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
        if (layout.autoCompactSidebar) {
          setCompactSidebarOpen((v) => !v);
        } else {
          const ui = useUiStore.getState();
          ui.setSidebarCollapsed(!ui.sidebarCollapsed);
        }
      }
      if (e.key === 'Escape') {
        if (layout.sidebarOverlayOpen) setCompactSidebarOpen(false);
        else if (layout.aiDockOverlayOpen && !cmdkOpen) setAiDockOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    cmdkOpen,
    setCmdkOpen,
    aiDockOpen,
    setAiDockOpen,
    space,
    layout.autoCompactSidebar,
    layout.sidebarOverlayOpen,
    layout.aiDockOverlayOpen,
  ]);

  const newInvestigation = useCallback(() => {
    clearRunEvents();
    setCurrentCard(null);
    void navigate({ to: '/$space', params: { space: 'investigation' }, search: {} });
  }, [clearRunEvents, navigate, setCurrentCard]);

  const openDoctor = useCallback(() => setSpace('doctor'), [setSpace]);

  const runAppCommand = useAppCommand();

  // 统一命令表：Cmd+K 与 Copilot 共用同一张带风险等级的表。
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
      runAppCommand(id, 'human');
    },
    [runAppCommand, setCmdkOpen],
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

  const { statusTone, statusText } = deriveSystemStatus(status, statusError);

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
    { dependencies: [space, sidebarDisplayedCollapsed], scope: navRef },
  );

  // 展开时文字依次归位；收起时不拖泥带水。
  useGSAP(
    () => {
      if (sidebarDisplayedCollapsed) {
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
    { dependencies: [sidebarDisplayedCollapsed], scope: navRef },
  );

  const aiActive = space === 'ai';
  const shortcut = modKey === '⌘' ? '⌘J' : 'Ctrl J';

  const makeAiButton = (collapsed: boolean) => (
    <button
      type="button"
      data-space="ai"
      onClick={() => {
        setSpace('ai');
        setCompactSidebarOpen(false);
      }}
      aria-current={aiActive ? 'page' : undefined}
      aria-label="AI 工作台"
      title={collapsed ? 'AI 工作台' : undefined}
      className={`group relative flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-dense font-medium transition-colors duration-[var(--dur-fast)] ease-[var(--ease-out)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
        aiActive
          ? 'bg-[var(--surface-elevated)] text-[var(--text-primary)]'
          : 'text-[var(--text-secondary)] hover:bg-[var(--surface-inset)] hover:text-[var(--text-primary)]'
      }`}
    >
      <MessagesSquare className="size-[17px] shrink-0" strokeWidth={aiActive ? 1.9 : 1.6} />
      <span
        aria-hidden={collapsed || undefined}
        className={`grid min-w-0 flex-1 overflow-hidden transition-[grid-template-columns] duration-[var(--dur-slow)] ease-[var(--ease-out)] ${
          collapsed ? 'grid-cols-[0fr]' : 'grid-cols-[1fr]'
        }`}
      >
        <span data-nav-fade className="min-w-0 overflow-hidden whitespace-nowrap text-left">
          AI 工作台
        </span>
      </span>
    </button>
  );

  if (welcomeOpen) {
    return (
      <TooltipProvider>
        <div className="h-dvh w-screen overflow-hidden bg-[var(--surface-base)] text-body text-[var(--text-primary)]">
          <WelcomeOverlay />
          <Toaster />
        </div>
      </TooltipProvider>
    );
  }

  return (
    <TooltipProvider>
      <div className="flex h-dvh w-screen flex-col overflow-hidden bg-[var(--surface-sunken)] text-body text-[var(--text-primary)]">
        <AppShellHeader
          platform={bridge?.platform}
          showWindowControls={showWindowControls}
          onMaximize={() => bridge?.maximize()}
          autoCompactSidebar={layout.autoCompactSidebar}
          sidebarOverlayOpen={layout.sidebarOverlayOpen}
          sidebarCollapsed={sidebarDisplayedCollapsed}
          onToggleSidebar={() => {
            if (layout.autoCompactSidebar) {
              setCompactSidebarOpen((v) => !v);
            } else {
              setSidebarCollapsed(!sidebarCollapsed);
            }
          }}
          modKey={modKey}
          space={space}
          onOpenCmdk={() => setCmdkOpen(true)}
          asOf={asOf}
          onOpenRun={() => setSpace('investigation')}
          onNewRun={newInvestigation}
          onOpenAi={() => setSpace('ai')}
          aiDockOpen={aiDockOpen}
          onToggleAiDock={() => setAiDockOpen(!aiDockOpen)}
          aiDockShortcut={shortcut}
          theme={theme}
          onToggleTheme={toggleTheme}
        />

        {bridgeStatus && bridgeStatus !== 'ready' ? (
          <div
            role="status"
            aria-live="polite"
            className="flex h-7 shrink-0 items-center justify-center border-b border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 text-dense text-[var(--text-secondary)]"
          >
            后台服务{bridgeStatus === 'restarting' ? '重启中' : '启动中'}
            ，就绪后会自动继续。
          </div>
        ) : null}

        <div className="relative flex min-h-0 flex-1 overflow-hidden">
          <SidebarNav
            navRef={navRef}
            indicatorRef={indicatorRef}
            sidebarCollapsed={sidebarDisplayedCollapsed}
            space={space}
            setSpace={setSpace}
            aiButton={makeAiButton(sidebarDisplayedCollapsed)}
            statusTone={statusTone}
            statusText={statusText}
            model={status?.llm_model ?? null}
            observations={status?.workspace_obs_count ?? 0}
            series={status?.workspace_series_count ?? 0}
            onOpenDoctor={openDoctor}
          />

          {layout.sidebarOverlayOpen ? (
            <>
              <ShellOverlayBackdrop label="关闭导航抽屉" onClose={() => setCompactSidebarOpen(false)} />
              <div className="absolute inset-y-0 left-0 z-[var(--z-overlay)] shadow-[var(--shadow-e3)]">
                <SidebarNav
                  sidebarCollapsed={false}
                  space={space}
                  setSpace={(id) => {
                    setSpace(id);
                    setCompactSidebarOpen(false);
                  }}
                  aiButton={makeAiButton(false)}
                  statusTone={statusTone}
                  statusText={statusText}
                  model={status?.llm_model ?? null}
                  observations={status?.workspace_obs_count ?? 0}
                  series={status?.workspace_series_count ?? 0}
                  onOpenDoctor={() => {
                    setCompactSidebarOpen(false);
                    openDoctor();
                  }}
                />
              </div>
            </>
          ) : null}

          {wideDock ? (
            <Group
              orientation="horizontal"
              defaultLayout={dockLayout ?? undefined}
              onLayoutChanged={(layout, meta) =>
                meta.isUserInteraction && aiDockOpen && setDockLayout(layout)
              }
              className={cn('min-w-0 flex-1 overflow-hidden', dockAnimating && 'shell-panel-animating')}
            >
              <Panel id="main-panel" minSize={MAIN_MIN_WIDTH_PX} className="min-w-0">
                <main id="main" ref={mainRef} className="@container h-full min-w-0 overflow-hidden">
                  <Outlet />
                </main>
              </Panel>
              <Separator
                className={cn(
                  'w-1 shrink-0 cursor-col-resize bg-[var(--border-subtle)] transition-[opacity,background-color] duration-[var(--dur-base)] hover:bg-[var(--border-strong)]',
                  !aiDockOpen && 'pointer-events-none opacity-0',
                )}
              />
              <Panel
                id="ai-dock"
                panelRef={dockPanelRef}
                collapsible
                collapsedSize={0}
                defaultSize="28%"
                minSize={AI_DOCK_MIN_WIDTH_PX}
                maxSize="45%"
                className="min-w-0"
              >
                <div
                  className={cn(
                    'h-full min-w-0 transition-opacity duration-[var(--dur-slow)] ease-[var(--ease-out)]',
                    aiDockOpen ? 'opacity-100' : 'opacity-0',
                  )}
                >
                  <AiDock />
                </div>
              </Panel>
            </Group>
          ) : (
            <main id="main" ref={mainRef} className="@container min-w-0 flex-1 overflow-hidden">
              <Outlet />
            </main>
          )}

          {layout.aiDockOverlayOpen ? (
            <>
              <ShellOverlayBackdrop label="收起 AI 侧栏" onClose={() => setAiDockOpen(false)} />
              <div className="absolute inset-y-0 right-0 z-[var(--z-overlay)] w-[min(24rem,calc(100%-3.5rem))] animate-in border-l border-[var(--border-strong)] bg-[var(--surface-base)] shadow-[var(--shadow-e3)] duration-200 slide-in-from-right">
                <AiDock />
              </div>
            </>
          ) : null}
        </div>

        <CommandPalette
          open={cmdkOpen}
          onOpenChange={setCmdkOpen}
          commandTable={commandTable}
          onRunCommand={runCommand}
        />
        <OnboardingChecklistCard />
        <TutorialSpotlight />
        <Toaster />
      </div>
    </TooltipProvider>
  );
};
