import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart' show immutable;

enum LlmProtocol { openai, anthropic }

@immutable
final class LlmPreset {
  const LlmPreset({
    required this.id,
    required this.label,
    required this.protocol,
    required this.baseUrl,
    required this.defaultModel,
    required this.curatedModels,
  });

  final String id;
  final String label;
  final LlmProtocol protocol;
  final String baseUrl;
  final String defaultModel;
  final List<String> curatedModels;

  bool get isCustom => id == 'custom_openai' || id == 'custom_anthropic';
}

const List<LlmPreset> kLlmPresets = [
  LlmPreset(
    id: 'deepseek',
    label: 'DeepSeek',
    protocol: LlmProtocol.openai,
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    curatedModels: ['deepseek-chat', 'deepseek-reasoner'],
  ),
  LlmPreset(
    id: 'openai',
    label: 'OpenAI',
    protocol: LlmProtocol.openai,
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o',
    curatedModels: ['gpt-4o', 'gpt-4.1', 'o3-mini'],
  ),
  LlmPreset(
    id: 'qwen',
    label: '通义千问',
    protocol: LlmProtocol.openai,
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen-plus',
    curatedModels: ['qwen-plus', 'qwen-max', 'qwq-plus'],
  ),
  LlmPreset(
    id: 'kimi',
    label: 'Kimi',
    protocol: LlmProtocol.openai,
    baseUrl: 'https://api.moonshot.cn/v1',
    defaultModel: 'moonshot-v1-8k',
    curatedModels: ['moonshot-v1-8k', 'kimi-k2-0711-preview'],
  ),
  LlmPreset(
    id: 'siliconflow',
    label: '硅基流动',
    protocol: LlmProtocol.openai,
    baseUrl: 'https://api.siliconflow.cn/v1',
    defaultModel: 'deepseek-ai/DeepSeek-V3',
    curatedModels: [
      'deepseek-ai/DeepSeek-V3',
      'deepseek-ai/DeepSeek-R1',
      'Qwen/Qwen2.5-72B-Instruct',
    ],
  ),
  LlmPreset(
    id: 'custom_openai',
    label: '自定义接口',
    protocol: LlmProtocol.openai,
    baseUrl: '',
    defaultModel: '',
    curatedModels: [],
  ),
  LlmPreset(
    id: 'anthropic',
    label: 'Anthropic Claude',
    protocol: LlmProtocol.anthropic,
    baseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-sonnet-4-20250514',
    curatedModels: [
      'claude-sonnet-4-20250514',
      'claude-3-7-sonnet-latest',
      'claude-3-5-sonnet-latest',
    ],
  ),
  LlmPreset(
    id: 'custom_anthropic',
    label: '自定义接口',
    protocol: LlmProtocol.anthropic,
    baseUrl: '',
    defaultModel: '',
    curatedModels: [],
  ),
];

@immutable
final class LlmRuntimeConfig {
  const LlmRuntimeConfig({
    this.protocol = LlmProtocol.openai,
    this.baseUrl = 'https://api.deepseek.com/v1',
    this.model = 'deepseek-chat',
    this.roleModels = const {},
    this.timeoutSeconds = 120,
  });

  final LlmProtocol protocol;
  final String baseUrl;
  final String model;
  final Map<String, String> roleModels;
  final int timeoutSeconds;

  String modelForRole(String? role) {
    if (role == null || role.isEmpty) return model;
    final assigned = roleModels[role];
    if (assigned != null && assigned.trim().isNotEmpty) {
      return assigned.trim();
    }
    return model;
  }

  LlmRuntimeConfig copyWith({
    LlmProtocol? protocol,
    String? baseUrl,
    String? model,
    Map<String, String>? roleModels,
    int? timeoutSeconds,
  }) => LlmRuntimeConfig(
    protocol: protocol ?? this.protocol,
    baseUrl: baseUrl ?? this.baseUrl,
    model: model ?? this.model,
    roleModels: roleModels ?? this.roleModels,
    timeoutSeconds: timeoutSeconds ?? this.timeoutSeconds,
  );
}

abstract final class LlmModelFetcher {
  static Future<List<String>> fetchModels({
    required LlmProtocol protocol,
    required String baseUrl,
    required String apiKey,
  }) async {
    final cleanBase = baseUrl.trim().replaceAll(RegExp(r'/+$'), '');
    if (cleanBase.isEmpty) {
      throw ArgumentError('请先填写接口地址（Base URL）');
    }
    final key = apiKey.trim();
    if (key.isEmpty) {
      throw ArgumentError('请先填写 API 密钥');
    }

    final dio = Dio(
      BaseOptions(
        connectTimeout: const Duration(seconds: 10),
        receiveTimeout: const Duration(seconds: 15),
      ),
    );
    final headers = protocol == LlmProtocol.anthropic
        ? <String, String>{
            'x-api-key': key,
            'anthropic-version': '2023-06-01',
          }
        : <String, String>{'Authorization': 'Bearer $key'};

    final res = await dio.get<Map<String, Object?>>(
      '$cleanBase/models',
      options: Options(headers: headers),
    );
    final data = res.data?['data'];
    if (data is! List) return const [];
    final ids = <String>[];
    for (final item in data) {
      if (item is Map && item['id'] is String) {
        ids.add(item['id'] as String);
      }
    }
    ids.sort();
    return ids;
  }
}
