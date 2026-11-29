import 'package:flutter/foundation.dart' show immutable;
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../agents/gate/permission_gate.dart';
import '../../../app/bootstrap.dart';
import '../../../app/data_mode.dart';
import '../../../app/providers/core_providers.dart';
import '../../../core/llm_presets.dart';

@immutable
final class WelcomeState {
  const WelcomeState({
    this.step = 0,
    this.watchedDomains = const {'rates', 'fx', 'equity', 'capital', 'news'},
    this.permissionMode = PermissionMode.smartAuto,
    this.customGroups = const {
      ToolPermissionGroup.marketRead,
      ToolPermissionGroup.riskMeasure,
      ToolPermissionGroup.scenarioForecast,
      ToolPermissionGroup.knowledgeMemory,
    },
    this.llmConfig = const LlmRuntimeConfig(),
    this.saving = false,
    this.error,
  });

  final int step;
  final Set<String> watchedDomains;
  final PermissionMode permissionMode;
  final Set<ToolPermissionGroup> customGroups;
  final LlmRuntimeConfig llmConfig;
  final bool saving;
  final String? error;

  WelcomeState copyWith({
    int? step,
    Set<String>? watchedDomains,
    PermissionMode? permissionMode,
    Set<ToolPermissionGroup>? customGroups,
    LlmRuntimeConfig? llmConfig,
    bool? saving,
    String? error,
  }) => WelcomeState(
    step: step ?? this.step,
    watchedDomains: watchedDomains ?? this.watchedDomains,
    permissionMode: permissionMode ?? this.permissionMode,
    customGroups: customGroups ?? this.customGroups,
    llmConfig: llmConfig ?? this.llmConfig,
    saving: saving ?? this.saving,
    error: error,
  );
}

final welcomeViewModelProvider =
    NotifierProvider<WelcomeViewModel, WelcomeState>(WelcomeViewModel.new);

final class WelcomeViewModel extends Notifier<WelcomeState> {
  @override
  WelcomeState build() {
    final cfg = ref.read(llmConfigNotifierProvider);
    final prefs = ref.read(uiPrefsNotifierProvider);
    return WelcomeState(
      watchedDomains: prefs.watchedDomains,
      permissionMode: prefs.permissionMode,
      customGroups: prefs.customPermissionGroups,
      llmConfig: cfg,
    );
  }

  void nextStep() {
    if (state.step < 2) {
      state = state.copyWith(step: state.step + 1, error: null);
    }
  }

  void prevStep() {
    if (state.step > 0) {
      state = state.copyWith(step: state.step - 1, error: null);
    }
  }

  void toggleDomain(String id) {
    final next = Set<String>.from(state.watchedDomains);
    if (next.contains(id)) {
      if (next.length > 1) next.remove(id);
    } else {
      next.add(id);
    }
    state = state.copyWith(watchedDomains: next);
  }

  void setPermissionMode(PermissionMode mode) =>
      state = state.copyWith(permissionMode: mode);

  void setCustomGroups(Set<ToolPermissionGroup> groups) =>
      state = state.copyWith(customGroups: groups);

  void setLlmConfig(LlmRuntimeConfig cfg) =>
      state = state.copyWith(llmConfig: cfg, error: null);

  Future<bool> saveAndEnter(String rawKey) async {
    final key = rawKey.trim();
    if (key.isEmpty) {
      state = state.copyWith(error: '请输入 API 密钥，或点击「稍后配置」。');
      return false;
    }
    if (state.llmConfig.baseUrl.trim().isEmpty ||
        state.llmConfig.model.trim().isEmpty) {
      state = state.copyWith(error: '请填写完整的接口地址与模型名称。');
      return false;
    }

    state = state.copyWith(saving: true, error: null);
    try {
      final secrets = ref.read(secretStoreProvider);
      await secrets.write(SecretSlot.deepseek.key, key);
      await ref
          .read(llmConfigNotifierProvider.notifier)
          .updateAndSave(state.llmConfig);
      final prefs = ref.read(uiPrefsNotifierProvider.notifier);
      await prefs.setWatchedDomains(state.watchedDomains);
      await prefs.setPermissionMode(state.permissionMode);
      await prefs.setCustomPermissionGroups(state.customGroups);
      await prefs.setDataMode(DataMode.myData);
      await prefs.exitReadOnly();
      await prefs.completeOnboarding();
      ref.invalidate(hasApiKeyProvider);
      state = state.copyWith(saving: false);
      return true;
    } catch (e) {
      state = state.copyWith(saving: false, error: '保存失败：$e');
      return false;
    }
  }

  Future<void> skipReadOnly() async {
    final prefs = ref.read(uiPrefsNotifierProvider.notifier);
    await prefs.setWatchedDomains(state.watchedDomains);
    await prefs.setPermissionMode(state.permissionMode);
    await prefs.setCustomPermissionGroups(state.customGroups);
    await prefs.setDataMode(DataMode.myData);
    await prefs.enterReadOnly();
    await prefs.completeOnboarding();
  }
}
