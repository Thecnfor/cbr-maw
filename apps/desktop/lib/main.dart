import 'dart:async';
import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'agents/gate/permission_gate.dart';
import 'app/agent_bootstrap.dart';
import 'app/app.dart';
import 'app/bootstrap.dart';
import 'app/preferences.dart';
import 'app/providers/agent_providers.dart';
import 'app/providers/core_providers.dart';
import 'app/providers/sidecar_providers.dart';
import 'app/window_bootstrap.dart';

/// 启动入口（Riverpod 3 ProviderScope + 纯 ShadcnApp，无 AppState）。
Future<void> main(List<String> args) async {
  WidgetsFlutterBinding.ensureInitialized();
  await SystemChannels.platform
      .invokeMethod<void>('SystemChrome.setApplicationSwitcherDescription', {
        'label': 'CBR-MAW',
        'primaryColor': 0xFF1F2937,
      })
      .catchError((Object _) {});
  final window = _isDesktop
      ? await WindowBootstrap.init(title: 'CBR-MAW')
      : null;
  final services = await DesktopServices.bootstrap(args);
  final preferences = await UiPreferences.load();
  services.gate.policyResolver = () => PermissionPolicy(
    mode: preferences.permissionMode,
    allowedGroups: preferences.customPermissionGroups,
  );
  if (_isDesktop) {
    await WindowBootstrap.restoreGeometry(preferences, window);
    if (window != null) {
      WindowBootstrap.handleCloseRequest(window);
    }
  }

  // 控制器在创建时要往同一个容器里写审计/证据，所以容器先声明、后赋值；
  // 所有 override（含 investigationControllerProvider）必须挂在**同一个**
  // 容器上。此前把控制器 override 放进 runApp 里的嵌套 ProviderScope，
  // 而页面读到的是外层容器 → `investigationControllerProvider must be
  // overridden`（点「发起研判」即抛异常，研判链路整条不可用）。
  late final ProviderContainer container;
  final controller = await AgentBootstrapFactory.create(
    services,
    onAudit: (e) => container.read(auditEventsProvider.notifier).record(e),
    onEvidence: (ev) =>
        container.read(toolEvidenceProvider.notifier).record(ev),
    llmConfigResolver: () => container.read(llmConfigNotifierProvider),
    onStreamChunk: (chunk) =>
        container.read(llmThoughtStreamControllerProvider).add(chunk),
  );
  container = ProviderContainer(
    overrides: [
      appPathsProvider.overrideWithValue(services.paths),
      appConfigProvider.overrideWithValue(services.config),
      appLogProvider.overrideWithValue(services.log),
      secretStoreProvider.overrideWithValue(services.secrets),
      uiPreferencesProvider.overrideWithValue(preferences),
      desktopServicesProvider.overrideWithValue(services),
      investigationControllerProvider.overrideWithValue(controller),
    ],
  );

  runApp(
    UncontrolledProviderScope(
      container: container,
      child: const CbrMawApp(),
    ),
  );
}

bool get _isDesktop =>
    Platform.isWindows || Platform.isLinux || Platform.isMacOS;
