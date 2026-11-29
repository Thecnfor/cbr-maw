import 'dart:io';

import 'package:cbr_maw/agents/llm/genkit_channel.dart';
import 'package:cbr_maw/agents/llm/llm_channel.dart';
import 'package:cbr_maw/core/secret_store.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('P0-1 密钥存储与降级', () {
    test('无桌面密钥环时显式降级为 FileSecretStore 且 osEncrypted=false', () async {
      final dir = await Directory.systemTemp.createTemp('cbr_secret_test_');
      addTearDown(() => dir.delete(recursive: true));

      final store = await openSecretStore(
        dir.path,
        preferOsSecureStorage: false,
      );
      expect(store.osEncrypted, isFalse);

      await store.write('DEEPSEEK_API_KEY', 'sk-test-123456');
      expect(await store.read('DEEPSEEK_API_KEY'), 'sk-test-123456');
      await store.delete('DEEPSEEK_API_KEY');
      expect(await store.read('DEEPSEEK_API_KEY'), isNull);
    });
  });

  group('P1-1 Genkit 能力槽位路由', () {
    test('单密钥默认兜底、槽位覆盖与实验锁定', () {
      const router = CapabilitySlotRouter(
        defaultBinding: SlotBinding(model: 'deepseek-chat'),
        overrides: {
          CapabilitySlot.longContextCausal: SlotBinding(model: 'claude-opus'),
          CapabilitySlot.judge: SlotBinding(
            model: 'jev-1.14.0',
            secretKey: 'TYPESAFE_API_KEY',
          ),
        },
      );
      expect(
        router.resolve(CapabilitySlot.strictToolCall).model,
        'deepseek-chat',
      );
      expect(
        router.resolve(CapabilitySlot.longContextCausal).model,
        'claude-opus',
      );

      const locked = CapabilitySlotRouter(
        defaultBinding: SlotBinding(model: 'deepseek-chat'),
        overrides: {
          CapabilitySlot.longContextCausal: SlotBinding(model: 'claude-opus'),
          CapabilitySlot.judge: SlotBinding(model: 'jev-1.14.0'),
        },
        lockToSingleModel: true,
      );
      expect(
        locked.resolve(CapabilitySlot.longContextCausal).model,
        'deepseek-chat',
      );
      expect(locked.resolve(CapabilitySlot.judge).model, 'jev-1.14.0');

      final adapter = GenkitChannelAdapter(secrets: InMemorySecretProvider());
      expect(adapter.generatorFor(CapabilitySlot.reflection), isNotNull);
    });
  });
}
