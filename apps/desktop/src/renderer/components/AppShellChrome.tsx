import { Badge, IconButton, Kbd, Tooltip } from '@cbr-maw/design-system';
import { useQuery } from '@tanstack/react-query';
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
  ShieldAlert,
  Stethoscope,
  Sun,
  Users,
} from 'lucide-react';
import type React from 'react';
import { useEffect, useState } from 'react';
import { SessionList } from '../features/ai/SessionList';
import { orpcClient } from '../lib/orpc';
import { SPACE_GROUPS, SPACE_META, type SpaceId } from '../lib/spaces';
import type { SituationOverview } from '../lib/types';
import { AgentPill } from './AgentPill';
import { PersonalSpace } from './PersonalSpace';
import { WindowControls } from './WindowControls';

export const NAV_ICONS: Record<SpaceId, React.FC<{ className?: string; strokeWidth?: number }>> = {
  ai: MessagesSquare,
  situation: Activity,
  investigation: ShieldAlert,
  experiments: FlaskConical,
  library: Database,
  brainstorm: Users,
  doctor: Stethoscope,
  settings: Settings,
};

export const ACTION_ICONS: Record<string, React.FC<{ className?: string; strokeWidth?: number }>> = {
  'ui.new_investigation': MessageSquarePlus,
  'ui.open_ai': MessagesSquare,
  'ui.restart_tutorial': RefreshCw,
  'ui.open_welcome': RefreshCw,
  'ui.go_now': RefreshCw,
  'ui.run_doctor': Stethoscope,
};

interface NavItemProps {
  id: SpaceId;
  active: boolean;
  collapsed: boolean;
  onClick: () => void;
}

export const NavItem: React.FC<NavItemProps> = ({ id, active, collapsed, onClick }) => {
  const meta = SPACE_META[id];
  const Icon = NAV_ICONS[id];

  return (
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
};

export const SnapshotBadge: React.FC<{ asOf: string }> = ({ asOf }) => {
  const { data } = useQuery({
    queryKey: ['situation-overview', asOf],
    queryFn: () => orpcClient.situation.overview({ asOf }) as Promise<SituationOverview>,
    staleTime: 60_000,
  });
  const coverage = data?.coverage;
  const tier = coverage?.tier;
  const tone = tier === 'official' ? 'ok' : tier === 'reference' ? 'warn' : 'danger';
  const label = tier === 'official' ? '正式口径' : tier === 'reference' ? '参考级' : '数据不足';
  const day = new Date(asOf).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' });
  return (
    <Tooltip
      content={`数据截止 ${new Date(asOf).toLocaleString('zh-CN')}${
        coverage ? `，覆盖 ${coverage.dimsCovered}/${coverage.dimsTotal} 个维度` : ''
      }`}
      side="bottom"
    >
      <span className="hidden h-7 items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-inset)] px-2 text-meta text-[var(--text-secondary)] lg:inline-flex">
        <Database className="size-3 shrink-0" strokeWidth={1.6} />
        <span className="shrink-0">数据截止 {day}</span>
        {coverage ? (
          <Badge tone={tone} pill={false}>
            {label}
          </Badge>
        ) : null}
      </span>
    </Tooltip>
  );
};

interface SidebarNavProps {
  navRef?: React.RefObject<HTMLElement | null>;
  indicatorRef?: React.RefObject<HTMLSpanElement | null>;
  sidebarCollapsed: boolean;
  space: SpaceId;
  setSpace: (id: SpaceId) => void;
  aiButton: React.ReactNode;
  statusTone: 'ok' | 'warn' | 'danger' | 'neutral';
  statusText: string;
  model: string | null;
  observations: number;
  series: number;
  onOpenDoctor: () => void;
}

export const SidebarNav: React.FC<SidebarNavProps> = ({
  navRef,
  indicatorRef,
  sidebarCollapsed,
  space,
  setSpace,
  aiButton,
  statusTone,
  statusText,
  model,
  observations,
  series,
  onOpenDoctor,
}) => (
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
      className="pointer-events-none absolute left-0 top-0 z-[var(--z-sticky)] w-0.5 rounded-full bg-[var(--accent-primary)] opacity-0"
    />
    <div className="shrink-0 p-2 pb-1">{aiButton}</div>

    <div className="shrink-0 overflow-x-hidden px-2 pb-1">
      {SPACE_GROUPS.filter((group) => group.id === 'analysis').map((group) => {
        const items = (Object.keys(SPACE_META) as SpaceId[]).filter(
          (id) => id !== 'ai' && SPACE_META[id].group === group.id,
        );
        if (items.length === 0) return null;
        return (
          <section key={group.id} className="pt-3 first:pt-1">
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

    <div className="shrink-0 border-t border-[var(--border-subtle)] p-2">
      <PersonalSpace
        collapsed={sidebarCollapsed}
        navRef={navRef}
        statusTone={statusTone}
        statusText={statusText}
        model={model}
        observations={observations}
        series={series}
        onOpenSettings={() => setSpace('settings')}
        onOpenDoctor={onOpenDoctor}
      />
    </div>
  </nav>
);

export const ShellOverlayBackdrop: React.FC<{
  label: string;
  onClose: () => void;
}> = ({ label, onClose }) => (
  <button
    type="button"
    aria-label={label}
    onClick={onClose}
    className="absolute inset-0 z-[calc(var(--z-overlay)-1)] bg-[var(--surface-scrim)]"
  />
);

export function useViewportWidth(): number {
  const [width, setWidth] = useState(() => (typeof window === 'undefined' ? 1600 : window.innerWidth));
  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth);
    window.addEventListener('resize', onResize, { passive: true });
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return width;
}

export function deriveSystemStatus(
  status: { kernel_ready?: boolean; llm_configured?: boolean } | undefined,
  statusError: boolean,
): { statusTone: 'neutral' | 'ok' | 'warn' | 'danger'; statusText: string } {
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
  return { statusTone, statusText };
}

interface AppShellHeaderProps {
  platform?: string;
  showWindowControls: boolean;
  onMaximize: () => void;
  autoCompactSidebar: boolean;
  sidebarOverlayOpen: boolean;
  sidebarCollapsed: boolean;
  onToggleSidebar: () => void;
  modKey: string;
  space: SpaceId;
  onOpenCmdk: () => void;
  asOf: string;
  onOpenRun: () => void;
  onNewRun: () => void;
  onOpenAi: () => void;
  aiDockOpen: boolean;
  onToggleAiDock: () => void;
  aiDockShortcut: string;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
}

export const AppShellHeader: React.FC<AppShellHeaderProps> = ({
  platform,
  showWindowControls,
  onMaximize,
  autoCompactSidebar,
  sidebarOverlayOpen,
  sidebarCollapsed,
  onToggleSidebar,
  modKey,
  space,
  onOpenCmdk,
  asOf,
  onOpenRun,
  onNewRun,
  onOpenAi,
  aiDockOpen,
  onToggleAiDock,
  aiDockShortcut,
  theme,
  onToggleTheme,
}) => {
  const sidebarLabel = autoCompactSidebar
    ? sidebarOverlayOpen
      ? '收起导航抽屉'
      : '展开导航抽屉'
    : sidebarCollapsed
      ? '展开侧栏'
      : '收起侧栏';

  return (
    /* biome-ignore lint/a11y/noStaticElementInteractions: 标题栏双击最大化是桌面惯例，键盘用户走窗口菜单 */
    <header
      onDoubleClick={(e) => {
        if (
          (e.target as HTMLElement).closest(
            'button, a, input, kbd, select, textarea, [role="button"], [role="menuitem"]',
          )
        ) {
          return;
        }
        onMaximize();
      }}
      className={`flex h-12 shrink-0 items-center justify-between gap-4 border-b border-[var(--border-subtle)] bg-[var(--surface-base)] [-webkit-app-region:drag] ${
        showWindowControls ? 'pr-0' : 'pr-2'
      }`}
    >
      <div className={`flex min-w-0 items-center gap-2 ${platform === 'darwin' ? 'pl-20' : 'pl-2'}`}>
        <Tooltip content={`${sidebarLabel}（${modKey}\\）`} side="bottom">
          <IconButton label={sidebarLabel} onClick={onToggleSidebar} className="[-webkit-app-region:no-drag]">
            {sidebarCollapsed && !sidebarOverlayOpen ? (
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
        <span className="truncate text-dense text-[var(--text-secondary)]">{SPACE_META[space].label}</span>
      </div>

      <div className="flex shrink-0 items-center gap-1.5 [-webkit-app-region:no-drag]">
        <button
          type="button"
          data-tutorial="quick-search"
          onClick={onOpenCmdk}
          aria-label="搜索与跳转"
          className="hidden h-7 w-[180px] items-center gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-inset)] px-2 text-[var(--text-tertiary)] transition-colors duration-[var(--dur-fast)] ease-[var(--ease-out)] hover:border-[var(--border-default)] hover:text-[var(--text-secondary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] sm:inline-flex xl:w-[220px]"
        >
          <Search className="size-3.5 shrink-0" strokeWidth={1.6} />
          <span className="min-w-0 flex-1 truncate text-left text-dense">搜索</span>
          <Kbd className="shrink-0">{modKey === '⌘' ? '⌘K' : 'Ctrl K'}</Kbd>
        </button>
        <IconButton label="搜索与跳转" onClick={onOpenCmdk} className="sm:hidden">
          <Search className="size-4" strokeWidth={1.6} />
        </IconButton>

        <SnapshotBadge asOf={asOf} />

        <AgentPill onOpenRun={onOpenRun} onNewRun={onNewRun} onOpenAi={onOpenAi} />

        <Tooltip content={theme === 'dark' ? '切换到浅色' : '切换到深色'} side="bottom">
          <IconButton label={theme === 'dark' ? '切换到浅色' : '切换到深色'} onClick={onToggleTheme}>
            {theme === 'dark' ? (
              <Sun className="size-4" strokeWidth={1.6} />
            ) : (
              <Moon className="size-4" strokeWidth={1.6} />
            )}
          </IconButton>
        </Tooltip>

        {space === 'ai' ? null : (
          <Tooltip content={`${aiDockOpen ? '收起' : '打开'} AI 侧栏（${aiDockShortcut}）`} side="bottom">
            <IconButton
              label={aiDockOpen ? '收起 AI 侧栏' : '打开 AI 侧栏'}
              aria-pressed={aiDockOpen}
              onClick={onToggleAiDock}
              className={aiDockOpen ? 'bg-[var(--surface-elevated)] text-[var(--text-primary)]' : ''}
            >
              <PanelRight className="size-4" strokeWidth={1.6} />
            </IconButton>
          </Tooltip>
        )}

        <WindowControls className="ml-0.5" />
      </div>
    </header>
  );
};
