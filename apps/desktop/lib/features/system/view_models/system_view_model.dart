import 'package:flutter/foundation.dart' show immutable;
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../app/bootstrap.dart';
import '../../../app/key_verifier.dart';
import '../../../app/providers/core_providers.dart';
import '../../../core/secret_store.dart';

@immutable
final class SystemSnapshot {
  const SystemSnapshot({
    this.maskedDeepSeek = '未配置',
    this.maskedJev = '未配置',
    this.probeResult,
    this.probing = false,
    this.message,
  });

  final String maskedDeepSeek;
  final String maskedJev;
  final KeyProbeResult? probeResult;
  final bool probing;
  final String? message;

  SystemSnapshot copyWith({
    String? maskedDeepSeek,
    String? maskedJev,
    KeyProbeResult? probeResult,
    bool? probing,
    String? message,
  }) => SystemSnapshot(
    maskedDeepSeek: maskedDeepSeek ?? this.maskedDeepSeek,
    maskedJev: maskedJev ?? this.maskedJev,
    probeResult: probeResult ?? this.probeResult,
    probing: probing ?? this.probing,
    message: message,
  );
}

final systemViewModelProvider =
    NotifierProvider<SystemViewModel, SystemSnapshot>(SystemViewModel.new);

final class SystemViewModel extends Notifier<SystemSnapshot> {
  @override
  SystemSnapshot build() {
    Future.microtask(_loadMasked);
    return const SystemSnapshot();
  }

  Future<void> _loadMasked() async {
    final secrets = ref.read(secretStoreProvider);
    final ds = await secrets.read(SecretSlot.deepseek.key);
    final jev = await secrets.read(SecretSlot.jev.key);
    state = state.copyWith(
      maskedDeepSeek: ds != null && ds.isNotEmpty ? maskSecret(ds) : '未配置',
      maskedJev: jev != null && jev.isNotEmpty ? maskSecret(jev) : '未配置',
    );
  }

  Future<void> saveAndProbeDeepSeek(String rawKey) async {
    final secrets = ref.read(secretStoreProvider);
    var key = rawKey.trim();
    if (key.isEmpty) {
      key = (await secrets.read(SecretSlot.deepseek.key))?.trim() ?? '';
    } else {
      await secrets.write(SecretSlot.deepseek.key, key);
      ref.invalidate(hasApiKeyProvider);
    }
    if (key.isEmpty) {
      state = state.copyWith(message: '请先输入 API 密钥');
      return;
    }
    state = state.copyWith(probing: true, message: null);

    final cfg = ref.read(llmConfigNotifierProvider);
    final prober = DeepSeekKeyProber(
      baseUrl: cfg.baseUrl,
      model: cfg.model,
    );
    final res = await prober.verify(key);
    state = state.copyWith(
      probing: false,
      maskedDeepSeek: maskSecret(key),
      probeResult: res,
      message: '${res.what}（${res.how}）',
    );
  }

  Future<void> saveJev(String rawKey) async {
    final key = rawKey.trim();
    if (key.isEmpty) return;
    final secrets = ref.read(secretStoreProvider);
    await secrets.write(SecretSlot.jev.key, key);
    state = state.copyWith(
      maskedJev: maskSecret(key),
      message: '裁判密钥已保存（${maskSecret(key)}）',
    );
  }
}
