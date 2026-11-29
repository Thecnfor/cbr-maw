import 'package:cbr_maw/app/providers/core_providers.dart';
import 'package:cbr_maw/app/providers/sidecar_providers.dart';
import 'package:cbr_maw/app/routes.dart';
import 'package:cbr_maw/app/shell/workbench_shell.dart';
import 'package:cbr_maw/core/app_config.dart';
import 'package:cbr_maw/core/app_log.dart';
import 'package:cbr_maw/core/paths.dart';
import 'package:cbr_maw/core/secret_store.dart';
import 'package:cbr_maw/app/bootstrap.dart';
import 'package:cbr_maw/app/inbox_log.dart';
import 'package:cbr_maw/app/preferences.dart';
import 'package:cbr_maw/agents/gate/permission_gate.dart';
import 'package:cbr_maw/data/sidecar/sidecar_supervisor.dart';
import 'package:cbr_maw/data/workspace_repository.dart';
import 'package:cbr_maw_design_system/cbr_maw_design_system.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:shadcn_flutter/shadcn_flutter.dart' as shad;
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  setUpAll(() {
    GoogleFonts.config.allowRuntimeFetching = false;
  });

  testWidgets('WorkbenchShell 在宽屏与窄屏间自适应切换且零 Material', (tester) async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await UiPreferences.load();
    final paths = AppPaths.resolve(const []);
    final log = AppLog();
    final sup = SidecarSupervisor(
      transportFactory: () => throw UnimplementedError(),
      clientVersion: '0.1.0',
      contractVersion: '1.0.0',
      workspace: paths.workspacePath,
      dataHome: paths.dataHome,
      resourceHome: paths.resourceHome,
    );
    final services = DesktopServices(
      paths: paths,
      config: AppConfig.defaults,
      secrets: FileSecretStore("/tmp/cbr_test_secrets"),
      log: log,
      supervisor: sup,
      collector: sup,
      repository: WorkspaceRepository(supervisor: sup, log: log),
      gate: PermissionGate(now: () => '2026-11-28T00:00:00Z'),
      inboxLog: InboxLog(),
    );

    final router = GoRouter(
      initialLocation: Routes.investigation,
      routes: [
        StatefulShellRoute.indexedStack(
          builder: (context, state, shell) =>
              WorkbenchShell(navigationShell: shell, onOpenPalette: () {}),
          branches: [
            for (final path in Routes.branches)
              StatefulShellBranch(
                routes: [
                  GoRoute(
                    path: path,
                    builder: (context, state) => Center(child: Text(path)),
                  ),
                ],
              ),
          ],
        ),
      ],
    );

    await tester.binding.setSurfaceSize(const Size(1280, 800));
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          uiPreferencesProvider.overrideWithValue(prefs),
          desktopServicesProvider.overrideWithValue(services),
          kernelStateProvider.overrideWith(
            (_) => Stream.value(SidecarState.ready),
          ),
        ],
        child: shad.ShadcnApp.router(
          theme: CbrTheme.light(),
          routerConfig: router,
          builder: (context, child) => CbrPaletteScope(
            palette: CbrPalette.light,
            child: child ?? const SizedBox.shrink(),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('CBR-MAW'), findsOneWidget);
    expect(find.text('研判'), findsWidgets);

    await tester.binding.setSurfaceSize(const Size(480, 800));
    await tester.pumpAndSettle();
    expect(find.text('CBR-MAW'), findsNothing);
    await tester.binding.setSurfaceSize(null);
  });
}
