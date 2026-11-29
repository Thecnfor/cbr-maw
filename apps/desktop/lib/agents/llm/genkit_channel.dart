/// Genkit 运行时与能力槽位路由（ADR-003、ADR-011、docs/12 P1-1）。
///
/// 本目录（`lib/agents/`）是唯一允许 import `package:genkit/` 的位置。
/// 能力槽位默认全部回落至用户配置的单一默认 API 密钥（一键即用），
/// 高级配置可按槽位绑定不同模型，对照实验可一键锁死单模型。
library;

import 'package:genkit/genkit.dart' show Genkit;

import 'llm_channel.dart';

/// 模型能力槽位（ADR-011 §2）。
enum CapabilitySlot {
  longContextCausal('long_context_causal'),
  strictToolCall('strict_tool_call'),
  multimodalFast('multimodal_fast'),
  reflection('reflection'),
  judge('judge');

  const CapabilitySlot(this.wire);

  /// 配置键。
  final String wire;
}

/// 单槽位模型绑定。
final class SlotBinding {
  /// 创建绑定。
  const SlotBinding({
    required this.model,
    this.baseUrl = 'https://api.deepseek.com',
    this.secretKey = 'DEEPSEEK_API_KEY',
  });

  /// 模型名。
  final String model;

  /// 兼容端点。
  final String baseUrl;

  /// 密钥名。
  final String secretKey;
}

/// 异构模型能力槽位路由器（单密钥默认兜底 + 实验锁定）。
final class CapabilitySlotRouter {
  /// 创建路由器。
  const CapabilitySlotRouter({
    this.defaultBinding = const SlotBinding(model: 'deepseek-chat'),
    this.overrides = const {},
    this.lockToSingleModel = false,
  });

  /// 默认绑定（所有未覆盖槽位自动回落到此）。
  final SlotBinding defaultBinding;

  /// 按槽位覆盖。
  final Map<CapabilitySlot, SlotBinding> overrides;

  /// 实验锁定模式：true 时忽略生成槽位覆盖，消除模型异质性混杂变量。
  final bool lockToSingleModel;

  /// 解析指定槽位的模型绑定。
  SlotBinding resolve(CapabilitySlot slot) {
    if (lockToSingleModel && slot != CapabilitySlot.judge) {
      return defaultBinding;
    }
    return overrides[slot] ?? defaultBinding;
  }
}

/// 基于 `package:genkit` 的运行时门面（保持零 Mock 强失败红线）。
final class GenkitChannelAdapter {
  /// 创建适配器。
  GenkitChannelAdapter({
    required this.secrets,
    this.router = const CapabilitySlotRouter(),
    Genkit? genkit,
  }) : runtime = genkit ?? Genkit();

  /// 密钥源。
  final SecretProvider secrets;

  /// 能力槽位路由器。
  final CapabilitySlotRouter router;

  /// Genkit 运行时实例。
  final Genkit runtime;

  /// 按能力槽位构造生成器（复用 [DeepSeekGenerator] 零 Mock 失败与重试语义）。
  TextGenerator generatorFor(CapabilitySlot slot) {
    final binding = router.resolve(slot);
    return DeepSeekGenerator(
      secrets: secrets,
      baseUrl: binding.baseUrl,
      model: binding.model,
      secretKey: binding.secretKey,
    );
  }
}
