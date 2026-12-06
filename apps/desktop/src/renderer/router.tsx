import {
  createHashHistory,
  createRootRoute,
  createRoute,
  createRouter,
  redirect,
} from '@tanstack/react-router';
import { z } from 'zod';
import { AppShell } from './components/AppShell';
import { AgentStage } from './features/ai/AgentStage';
import { BrainstormView } from './features/brainstorm/BrainstormView';
import { DoctorView } from './features/doctor/DoctorView';
import { ExperimentsView } from './features/experiments/ExperimentsView';
import { InvestigationView } from './features/investigation/InvestigationView';
import { LibraryView } from './features/library/LibraryView';
import { SettingsView } from './features/settings/SettingsView';
import { SituationView } from './features/situation/SituationView';
import { uiRuntimeFlags } from './lib/desktop';
import { isSpace } from './lib/spaces';

/**
 * Hash 路由：Electron 的 cbr-app:// 协议与 Vite dev 都不需要额外的 SPA 回退，
 * 刷新与深链接行为一致。
 */
export const searchSchema = z.object({
  run: z.string().optional(),
  campaign: z.string().optional(),
  panel: z.enum(['card', 'data', 'history']).optional(),
  asof: z.string().optional(),
  mode: z.enum(['collaborative', 'independent', 'single']).optional(),
  section: z.enum(['preferences', 'model', 'data', 'arena', 'advanced']).optional(),
});

export type Search = z.infer<typeof searchSchema>;

/**
 * 桌面端所有资源都在本地，代码分包只会把一次磁盘读取变成一次异步等待，
 * 切换空间时闪一下「加载中…」。这里全部静态导入：首屏一次性解析完，
 * 之后切页零等待。Electron 的启动动画只出现一次，可以接受。
 */
const SPACE_VIEWS = {
  ai: AgentStage,
  situation: SituationView,
  investigation: InvestigationView,
  library: LibraryView,
  brainstorm: BrainstormView,
  experiments: ExperimentsView,
  doctor: DoctorView,
  settings: SettingsView,
} as const;

function SpaceView() {
  const { space } = spaceRoute.useParams();
  const Component = isSpace(space) ? SPACE_VIEWS[space] : SPACE_VIEWS.situation;
  return <Component />;
}

const rootRoute = createRootRoute({
  component: () => <AppShell />,
  notFoundComponent: () => (
    <div className="flex h-full items-center justify-center text-body text-[var(--text-secondary)]">
      页面不存在。
    </div>
  ),
});

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  beforeLoad: () => {
    const targetSpace = uiRuntimeFlags()?.space;
    throw redirect({ to: '/$space', params: { space: isSpace(targetSpace) ? targetSpace : 'ai' } });
  },
});

const spaceRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/$space',
  validateSearch: searchSchema,
  beforeLoad: ({ params }) => {
    if (!isSpace(params.space)) {
      throw redirect({ to: '/$space', params: { space: 'situation' } });
    }
  },
  component: SpaceView,
});

const routeTree = rootRoute.addChildren([indexRoute, spaceRoute]);

export const router = createRouter({
  routeTree,
  history: createHashHistory(),
  scrollRestoration: false,
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
