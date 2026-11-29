import 'dart:async';

import 'package:cbr_maw_design_system/cbr_maw_design_system.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../agents/gate/permission_gate.dart';
import '../../agents/llm/llm_channel.dart';
import '../../core/app_config.dart';
import '../../core/app_log.dart';
import '../../core/llm_presets.dart';
import '../../core/paths.dart';
import '../../core/secret_store.dart';
import '../bootstrap.dart';
import '../data_mode.dart';
import '../preferences.dart';

/// 启动参数与基础设施注入（由 main() override）。
final appPathsProvider = Provider<AppPaths>(
  (_) => throw UnimplementedError('appPathsProvider must be overridden'),
);

final appConfigProvider = Provider<AppConfig>((ref) => AppConfig.defaults);

final llmConfigNotifierProvider =
    NotifierProvider<LlmConfigNotifier, LlmRuntimeConfig>(
      LlmConfigNotifier.new,
    );

final class LlmConfigNotifier extends Notifier<LlmRuntimeConfig> {
  @override
  LlmRuntimeConfig build() => ref.watch(appConfigProvider).toLlmRuntimeConfig();

  Future<void> updateAndSave(LlmRuntimeConfig next) async {
    state = next;
    final paths = ref.read(appPathsProvider);
    await AppConfig.saveUserLlmConfig(paths.userConfigDir, next);
  }
}

final llmThoughtStreamControllerProvider =
    Provider<StreamController<LlmStreamChunk>>((ref) {
      final ctrl = StreamController<LlmStreamChunk>.broadcast();
      ref.onDispose(ctrl.close);
      return ctrl;
    });

final llmThoughtStreamProvider = StreamProvider<LlmStreamChunk>(
  (ref) => ref.watch(llmThoughtStreamControllerProvider).stream,
);

final appLogProvider = Provider<AppLog>((_) => AppLog());

final secretStoreProvider = Provider<SecretStore>(
  (_) => throw UnimplementedError('secretStoreProvider must be overridden'),
);

final uiPreferencesProvider = Provider<UiPreferences>(
  (_) => throw UnimplementedError('uiPreferencesProvider must be overridden'),
);

/// 不可变界面偏好快照（Riverpod 3 Notifier）。
@immutable
final class UiPrefsSnapshot {
  const UiPrefsSnapshot({
    required this.navCollapsed,
    required this.themeModeName,
    required this.onboardingComplete,
    required this.readOnly,
    required this.dataMode,
    this.marketConvention = CbrMarketConvention.cn,
    this.permissionMode = PermissionMode.smartAuto,
    this.customPermissionGroups = const {
      ToolPermissionGroup.marketRead,
      ToolPermissionGroup.riskMeasure,
      ToolPermissionGroup.scenarioForecast,
      ToolPermissionGroup.knowledgeMemory,
    },
    this.watchedDomains = const {'rates', 'fx', 'equity', 'capital', 'news'},
  });

  final bool navCollapsed;
  final String themeModeName; // 'system' | 'light' | 'dark'
  final bool onboardingComplete;
  final bool readOnly;
  final DataMode? dataMode;
  final CbrMarketConvention marketConvention;
  final PermissionMode permissionMode;
  final Set<ToolPermissionGroup> customPermissionGroups;
  final Set<String> watchedDomains;

  Brightness? get forcedBrightness => switch (themeModeName) {
    'light' => Brightness.light,
    'dark' => Brightness.dark,
    _ => null,
  };
}

final uiPrefsNotifierProvider =
    NotifierProvider<UiPrefsNotifier, UiPrefsSnapshot>(UiPrefsNotifier.new);

final class UiPrefsNotifier extends Notifier<UiPrefsSnapshot> {
  @override
  UiPrefsSnapshot build() {
    final prefs = ref.watch(uiPreferencesProvider);
    return UiPrefsSnapshot(
      navCollapsed: prefs.nav.collapsed,
      themeModeName: prefs.themeMode.name,
      onboardingComplete: prefs.onboardingComplete,
      readOnly: prefs.readOnly,
      dataMode: prefs.dataMode,
      marketConvention: prefs.marketColorConvention,
      permissionMode: prefs.permissionMode,
      customPermissionGroups: prefs.customPermissionGroups,
      watchedDomains: prefs.watchedDomains,
    );
  }

  Future<void> setPermissionMode(PermissionMode mode) async {
    final prefs = ref.read(uiPreferencesProvider);
    await prefs.setPermissionMode(mode);
    state = build();
  }

  Future<void> setCustomPermissionGroups(Set<ToolPermissionGroup> groups) async {
    final prefs = ref.read(uiPreferencesProvider);
    await prefs.setCustomPermissionGroups(groups);
    state = build();
  }

  Future<void> setWatchedDomains(Set<String> domains) async {
    final prefs = ref.read(uiPreferencesProvider);
    await prefs.setWatchedDomains(domains);
    state = build();
  }

  Future<void> toggleNavCollapsed() async {
    final prefs = ref.read(uiPreferencesProvider);
    await prefs.setNavCollapsed(!state.navCollapsed);
    state = build();
  }

  Future<void> toggleDarkTheme(Brightness current) async {
    final prefs = ref.read(uiPreferencesProvider);
    await prefs.setThemeMode(
      current == Brightness.dark ? ThemeMode.light : ThemeMode.dark,
    );
    state = build();
  }

  Future<void> setThemeMode(ThemeMode mode) async {
    final prefs = ref.read(uiPreferencesProvider);
    await prefs.setThemeMode(mode);
    state = build();
  }

  Future<void> setMarketColorConvention(CbrMarketConvention conv) async {
    final prefs = ref.read(uiPreferencesProvider);
    await prefs.setMarketColorConvention(conv);
    state = build();
  }

  Future<void> setDataMode(DataMode mode) async {
    final prefs = ref.read(uiPreferencesProvider);
    await prefs.setDataMode(mode);
    state = build();
  }

  Future<void> completeOnboarding() async {
    final prefs = ref.read(uiPreferencesProvider);
    await prefs.completeOnboarding();
    state = build();
  }

  Future<void> enterReadOnly() async {
    final prefs = ref.read(uiPreferencesProvider);
    await prefs.enterReadOnly();
    state = build();
  }

  Future<void> exitReadOnly() async {
    final prefs = ref.read(uiPreferencesProvider);
    await prefs.exitReadOnly();
    state = build();
  }
}

/// 主模型密钥状态（异步读取，不阻塞首屏）。
final hasApiKeyProvider = FutureProvider<bool>((ref) async {
  final secrets = ref.watch(secretStoreProvider);
  final key = await secrets.read(SecretSlot.deepseek.key);
  return key != null && key.trim().isNotEmpty;
});
