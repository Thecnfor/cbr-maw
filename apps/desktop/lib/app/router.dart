import 'package:cbr_maw_design_system/cbr_maw_design_system.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:shadcn_flutter/shadcn_flutter.dart' as shad;

import '../features/data/views/data_space_view.dart';
import '../features/investigation/views/investigation_view.dart';
import '../features/onboarding/views/welcome_view.dart';
import '../features/overview/views/overview_space_view.dart';
import '../features/risks/views/risks_space_view.dart';
import '../features/system/views/system_space_view.dart';
import 'providers/core_providers.dart';
import 'routes.dart';
import 'shell/command_palette.dart';
import 'shell/workbench_shell.dart';

/// 五空间工作台路由装配（ADR-012：GoRouter + StatefulShellRoute）。
final appRouterProvider = Provider<GoRouter>((ref) {
  final rootKey = GlobalKey<NavigatorState>(debugLabel: 'root');
  late final GoRouter router;
  router = GoRouter(
    navigatorKey: rootKey,
    initialLocation: Routes.investigation,
    redirect: (context, state) {
      final prefs = ref.read(uiPrefsNotifierProvider);
      final location = state.uri.path;
      final onWelcome = location == Routes.welcome;
      if (!prefs.onboardingComplete && !onWelcome) {
        return Routes.welcome;
      }
      return null;
    },
    errorBuilder: (context, state) => _NotFoundView(
      location: state.uri.toString(),
      onBack: () => router.go(Routes.investigation),
    ),
    routes: [
      GoRoute(
        path: Routes.welcome,
        builder: (context, state) => const WelcomeView(),
      ),
      StatefulShellRoute.indexedStack(
        builder: (context, state, navigationShell) => WorkbenchShell(
          navigationShell: navigationShell,
          onOpenPalette: () =>
              CommandPalette.show(context, onSelect: (path) => router.go(path)),
        ),
        branches: [
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: Routes.investigation,
                builder: (context, state) => const InvestigationView(),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: Routes.overview,
                builder: (context, state) => const OverviewSpaceView(),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: Routes.risks,
                builder: (context, state) => const RisksSpaceView(),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: Routes.data,
                builder: (context, state) => const DataSpaceView(),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: Routes.system,
                builder: (context, state) => const SystemSpaceView(),
              ),
            ],
          ),
        ],
      ),
      // ── 旧路由 redirect 兼容 ─────────────────────────────────────────────
      GoRoute(path: Routes.riskCards, redirect: (_, _) => Routes.risks),
      GoRoute(path: Routes.timeline, redirect: (_, _) => Routes.risks),
      GoRoute(path: Routes.sources, redirect: (_, _) => Routes.data),
      GoRoute(path: Routes.dataCards, redirect: (_, _) => Routes.data),
      GoRoute(path: Routes.inbox, redirect: (_, _) => Routes.data),
      GoRoute(path: Routes.memory, redirect: (_, _) => Routes.data),
      GoRoute(path: Routes.scenarios, redirect: (_, _) => Routes.overview),
      GoRoute(path: Routes.spatial, redirect: (_, _) => Routes.overview),
      GoRoute(path: Routes.diagnostics, redirect: (_, _) => Routes.system),
      GoRoute(path: Routes.settings, redirect: (_, _) => Routes.system),
      GoRoute(path: Routes.settingsFirstRun, redirect: (_, _) => Routes.system),
      GoRoute(path: Routes.onboarding, redirect: (_, _) => Routes.system),
    ],
  );
  return router;
});

final class _NotFoundView extends StatelessWidget {
  const _NotFoundView({required this.location, required this.onBack});

  final String location;
  final VoidCallback onBack;

  @override
  Widget build(BuildContext context) {
    final p = CbrPalette.of(context);
    return Center(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(
            '页面不存在',
            style: CbrType.headline2.copyWith(color: p.textPrimary),
          ),
          const SizedBox(height: CbrSpace.s2),
          Text(
            '无法找到 $location，可返回研判工作台。',
            style: CbrType.body.copyWith(color: p.textSecondary),
          ),
          const SizedBox(height: CbrSpace.s4),
          shad.PrimaryButton(onPressed: onBack, child: const Text('返回研判')),
        ],
      ),
    );
  }
}
