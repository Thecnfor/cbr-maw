/// LLM 通道（docs/03 §2.5 / §9.1）：DeepSeek 生成 + JEV 裁判。
///
/// 零 Mock 严格模式：模型不可用 → 显式失败并引导到设置页，**绝不用规则模板或
/// 占位数值冒充模型结论**。所有调用记 token 与成本。
library;

import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:dio/dio.dart';

import '../../core/llm_presets.dart';

/// 密钥来源（由 core 的密钥管理注入；本层不读 .env 明文）。
abstract interface class SecretProvider {
  /// 取密钥；未配置返回 null。
  Future<String?> read(String key);
}

/// 内存密钥（仅测试与设置页注入用）。
final class InMemorySecretProvider implements SecretProvider {
  /// 创建内存密钥源。
  InMemorySecretProvider([Map<String, String>? values])
    : _values = {...?values};

  final Map<String, String> _values;

  /// 写入。
  void write(String key, String? value) {
    if (value == null) {
      _values.remove(key);
    } else {
      _values[key] = value;
    }
  }

  @override
  Future<String?> read(String key) async => _values[key];
}

/// LLM 失败码。
enum LlmFailureCode {
  missingKey('missingKey'),
  unauthorized('unauthorized'),
  timeout('timeout'),
  rateLimited('rateLimited'),
  invalidOutput('invalidOutput'),
  truncated('truncated'),
  unavailable('unavailable');

  const LlmFailureCode(this.wire);

  /// JSON 字面量。
  final String wire;
}

/// LLM 显式失败（零 Mock：调用方必须上抛，不得降级为模板）。
final class LlmFailure implements Exception {
  /// 创建失败。
  const LlmFailure({
    required this.code,
    required this.message,
    this.retryable = false,
    this.attempt = 1,
  });

  /// 失败码。
  final LlmFailureCode code;

  /// 中文说明（引导到设置页）。
  final String message;

  /// 是否可重试。
  final bool retryable;

  /// 尝试次数。
  final int attempt;

  @override
  String toString() => 'LlmFailure(${code.wire}): $message';
}

/// LLM 调用用量。
final class LlmUsage {
  /// 创建用量。
  const LlmUsage({this.prompt = 0, this.completion = 0});

  /// prompt token。
  final int prompt;

  /// completion token。
  final int completion;

  /// 合计。
  int get total => prompt + completion;
}

/// 一次生成的返回。
final class LlmResponse {
  /// 创建返回。
  const LlmResponse({
    required this.json,
    required this.usage,
    required this.latencyMs,
    required this.attempts,
  });

  /// 解析后的 JSON 对象。
  final Map<String, Object?> json;

  /// 用量。
  final LlmUsage usage;

  /// 延迟。
  final int latencyMs;

  /// 实际尝试次数。
  final int attempts;
}

/// 流式思考/正文片段。
final class LlmStreamChunk {
  const LlmStreamChunk({
    required this.purpose,
    required this.role,
    required this.delta,
    required this.isReasoning,
  });

  final String purpose;
  final String role;
  final String delta;
  final bool isReasoning;
}

/// 生成器接口（角色分析与合成共用）。
abstract interface class TextGenerator {
  /// 按 system/user 提示生成一个 JSON 对象。
  Future<LlmResponse> generateJson({
    required String system,
    required String user,
    required String purpose,
  });
}

/// DeepSeek（OpenAI 兼容）生成器。
final class DeepSeekGenerator implements TextGenerator {
  /// 创建生成器。
  DeepSeekGenerator({
    required SecretProvider secrets,
    Dio? dio,
    this.baseUrl = 'https://api.deepseek.com',
    this.model = 'deepseek-chat',
    this.temperature = 0.0,
    this.maxTokens = 2000,
    this.timeout = const Duration(seconds: 60),
    this.maxRetries = 2,
    this.secretKey = 'DEEPSEEK_API_KEY',
    this.extraBody = const {},
    this.configResolver,
    this.onStreamChunk,
  }) : _secrets = secrets, // ignore: prefer_initializing_formals
       _dio =
           dio ??
           Dio(
             BaseOptions(
               connectTimeout: const Duration(seconds: 15),
               receiveTimeout: const Duration(seconds: 60),
             ),
           );

  final SecretProvider _secrets;
  final Dio _dio;

  /// 端点。
  final String baseUrl;

  /// 模型名。
  final String model;

  /// 温度。
  final double temperature;

  /// 最大生成 token。
  final int maxTokens;

  /// 单次超时。
  final Duration timeout;

  /// 重试次数。
  final int maxRetries;

  /// 密钥名。
  final String secretKey;

  /// 厂商特有的附加请求字段（原样并入请求体）。
  ///
  /// 例如推理型模型的 `{'reasoning_effort': 'low'}`：思维链会挤占
  /// `max_tokens`，在出结论前就耗尽预算。字段各家不同，故做成可注入的
  /// 映射而不是硬编码（docs/09 §3：不猜厂商行为）。
  final Map<String, Object?> extraBody;

  /// 运行时动态读取最新模型配置（支持热更新与按角色分配模型）。
  final LlmRuntimeConfig Function()? configResolver;

  /// 流式思维链与正文回调。
  final void Function(LlmStreamChunk chunk)? onStreamChunk;

  String _extractRole(String purpose) {
    if (purpose.startsWith('role:')) return purpose.substring(5);
    if (purpose.startsWith('cross_validation:')) return 'cross_validator';
    return 'coordinator';
  }

  @override
  Future<LlmResponse> generateJson({
    required String system,
    required String user,
    required String purpose,
  }) async {
    final key = await _secrets.read(secretKey);
    if (key == null || key.isEmpty) {
      throw const LlmFailure(
        code: LlmFailureCode.missingKey,
        message: '未配置模型 API 密钥。请到「系统 → 设置与密钥」填写密钥后重试。',
      );
    }

    final cfg = configResolver?.call();
    final role = _extractRole(purpose);
    final effectiveProtocol = cfg?.protocol ?? LlmProtocol.openai;
    final effectiveBaseUrl = (cfg?.baseUrl ?? baseUrl).trim().replaceAll(
      RegExp(r'/+$'),
      '',
    );
    final effectiveModel = cfg?.modelForRole(role) ?? model;
    final effectiveTimeout = cfg != null
        ? Duration(seconds: cfg.timeoutSeconds)
        : timeout;

    final started = DateTime.now();
    LlmFailure? last;
    for (var attempt = 1; attempt <= maxRetries + 1; attempt++) {
      try {
        if (effectiveProtocol == LlmProtocol.anthropic) {
          return await _callAnthropicStream(
            key: key,
            baseUrl: effectiveBaseUrl,
            model: effectiveModel,
            timeout: effectiveTimeout,
            system: system,
            user: user,
            purpose: purpose,
            role: role,
            started: started,
            attempt: attempt,
          );
        }
        return await _callOpenAiStream(
          key: key,
          baseUrl: effectiveBaseUrl,
          model: effectiveModel,
          timeout: effectiveTimeout,
          system: system,
          user: user,
          purpose: purpose,
          role: role,
          started: started,
          attempt: attempt,
        );
      } on LlmFailure catch (failure) {
        last = failure;
        if (!failure.retryable || attempt > maxRetries) {
          throw LlmFailure(
            code: failure.code,
            message: failure.message,
            retryable: false,
            attempt: attempt,
          );
        }
        await _backoff(attempt);
      } on TimeoutException {
        last = const LlmFailure(
          code: LlmFailureCode.timeout,
          message: '模型响应超时。请检查网络或稍后重试。',
          retryable: true,
        );
        if (attempt > maxRetries) {
          throw LlmFailure(
            code: last.code,
            message: last.message,
            attempt: attempt,
          );
        }
        await _backoff(attempt);
      } on DioException catch (error) {
        final status = error.response?.statusCode;
        final code = switch (status) {
          401 || 403 => LlmFailureCode.unauthorized,
          429 => LlmFailureCode.rateLimited,
          _ => LlmFailureCode.unavailable,
        };
        final message = switch (code) {
          LlmFailureCode.unauthorized => 'DeepSeek 密钥无效或已过期。请到「设置 → 连接」重新填写。',
          LlmFailureCode.rateLimited => '模型服务限流，请稍后重试。',
          _ => '模型服务不可达（${error.message ?? '网络错误'}）。请检查网络或在设置页测试连接。',
        };
        last = LlmFailure(
          code: code,
          message: message,
          retryable: code != LlmFailureCode.unauthorized,
        );
        if (!last.retryable || attempt > maxRetries) {
          throw LlmFailure(
            code: last.code,
            message: last.message,
            attempt: attempt,
          );
        }
        await _backoff(attempt);
      }
    }
    throw LlmFailure(
      code: last?.code ?? LlmFailureCode.unavailable,
      message: last?.message ?? '模型调用失败。',
      attempt: maxRetries + 1,
    );
  }

  Future<LlmResponse> _callOpenAiStream({
    required String key,
    required String baseUrl,
    required String model,
    required Duration timeout,
    required String system,
    required String user,
    required String purpose,
    required String role,
    required DateTime started,
    required int attempt,
  }) async {
    final response = await _dio
        .post<ResponseBody>(
          '$baseUrl/chat/completions',
          options: Options(
            receiveTimeout: timeout,
            responseType: ResponseType.stream,
            headers: {
              'Authorization': 'Bearer $key',
              'Content-Type': 'application/json',
              'Accept': 'text/event-stream, application/json',
            },
          ),
          data: {
            'model': model,
            'temperature': temperature,
            'max_tokens': maxTokens,
            'stream': true,
            'response_format': {'type': 'json_object'},
            ...extraBody,
            'messages': [
              {'role': 'system', 'content': system},
              {'role': 'user', 'content': user},
            ],
          },
        )
        .timeout(timeout);

    final body = response.data;
    if (body == null) {
      throw const LlmFailure(
        code: LlmFailureCode.invalidOutput,
        message: '模型返回空响应体。',
      );
    }

    final contentBuf = StringBuffer();
    final nonSseBuf = StringBuffer();
    var sawSse = false;
    int promptTokens = 0;
    int completionTokens = 0;
    String? finishReason;

    await for (final line in body.stream
        .cast<List<int>>()
        .transform(utf8.decoder)
        .transform(const LineSplitter())
        .timeout(timeout)) {
      final trimmed = line.trim();
      if (!trimmed.startsWith('data:')) {
        if (!sawSse && trimmed.isNotEmpty) {
          nonSseBuf.writeln(trimmed);
        }
        continue;
      }
      sawSse = true;
      final payload = trimmed.substring(5).trim();
      if (payload == '[DONE]' || payload.isEmpty) continue;
      final Object? decoded;
      try {
        decoded = jsonDecode(payload);
      } catch (_) {
        continue;
      }
      if (decoded is! Map<String, Object?>) continue;
      final usage = decoded['usage'];
      if (usage is Map<String, Object?>) {
        promptTokens = (usage['prompt_tokens'] as num?)?.toInt() ?? promptTokens;
        completionTokens =
            (usage['completion_tokens'] as num?)?.toInt() ?? completionTokens;
      }
      final choices = decoded['choices'];
      if (choices is! List || choices.isEmpty) continue;
      final choice = choices.first;
      if (choice is! Map<String, Object?>) continue;
      finishReason = choice['finish_reason'] as String? ?? finishReason;
      final delta = choice['delta'];
      if (delta is! Map<String, Object?>) continue;
      final reasoning =
          (delta['reasoning_content'] as String?) ??
          (delta['reasoning'] as String?);
      if (reasoning != null && reasoning.isNotEmpty) {
        onStreamChunk?.call(
          LlmStreamChunk(
            purpose: purpose,
            role: role,
            delta: reasoning,
            isReasoning: true,
          ),
        );
      }
      final content = delta['content'] as String?;
      if (content != null && content.isNotEmpty) {
        contentBuf.write(content);
        onStreamChunk?.call(
          LlmStreamChunk(
            purpose: purpose,
            role: role,
            delta: content,
            isReasoning: false,
          ),
        );
      }
    }

    if (!sawSse && nonSseBuf.isNotEmpty) {
      final decoded = jsonDecode(nonSseBuf.toString().trim()) as Map<String, Object?>;
      return _parse(decoded, purpose: purpose, started: started, attempt: attempt);
    }

    final fullContent = contentBuf.toString();
    if (finishReason == 'length' && fullContent.trim().isEmpty) {
      throw LlmFailure(
        code: LlmFailureCode.truncated,
        message: '模型在输出结论前耗尽 $completionTokens token 预算，请在系统设置提高生成上限。',
      );
    }
    return LlmResponse(
      json: _extractJsonObject(fullContent, purpose: purpose),
      usage: LlmUsage(prompt: promptTokens, completion: completionTokens),
      latencyMs: DateTime.now().difference(started).inMilliseconds,
      attempts: attempt,
    );
  }

  Future<LlmResponse> _callAnthropicStream({
    required String key,
    required String baseUrl,
    required String model,
    required Duration timeout,
    required String system,
    required String user,
    required String purpose,
    required String role,
    required DateTime started,
    required int attempt,
  }) async {
    final response = await _dio
        .post<ResponseBody>(
          '$baseUrl/messages',
          options: Options(
            receiveTimeout: timeout,
            responseType: ResponseType.stream,
            headers: {
              'x-api-key': key,
              'anthropic-version': '2023-06-01',
              'Content-Type': 'application/json',
            },
          ),
          data: {
            'model': model,
            'max_tokens': maxTokens,
            'temperature': temperature,
            'stream': true,
            'system': system,
            'messages': [
              {'role': 'user', 'content': user},
            ],
          },
        )
        .timeout(timeout);

    final body = response.data;
    if (body == null) {
      throw const LlmFailure(
        code: LlmFailureCode.invalidOutput,
        message: 'Anthropic 接口返回空响应体。',
      );
    }

    final contentBuf = StringBuffer();
    int inputTokens = 0;
    int outputTokens = 0;

    await for (final line in body.stream
        .cast<List<int>>()
        .transform(utf8.decoder)
        .transform(const LineSplitter())
        .timeout(timeout)) {
      final trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      final payload = trimmed.substring(5).trim();
      if (payload.isEmpty || payload == '[DONE]') continue;
      final Object? decoded;
      try {
        decoded = jsonDecode(payload);
      } catch (_) {
        continue;
      }
      if (decoded is! Map<String, Object?>) continue;
      final type = decoded['type'] as String?;
      if (type == 'message_start') {
        final msg = decoded['message'] as Map<String, Object?>?;
        final usage = msg?['usage'] as Map<String, Object?>?;
        inputTokens = (usage?['input_tokens'] as num?)?.toInt() ?? inputTokens;
      } else if (type == 'message_delta') {
        final usage = decoded['usage'] as Map<String, Object?>?;
        outputTokens =
            (usage?['output_tokens'] as num?)?.toInt() ?? outputTokens;
      } else if (type == 'content_block_delta') {
        final delta = decoded['delta'] as Map<String, Object?>?;
        final deltaType = delta?['type'] as String?;
        if (deltaType == 'thinking_delta') {
          final thinking = delta?['thinking'] as String?;
          if (thinking != null && thinking.isNotEmpty) {
            onStreamChunk?.call(
              LlmStreamChunk(
                purpose: purpose,
                role: role,
                delta: thinking,
                isReasoning: true,
              ),
            );
          }
        } else if (deltaType == 'text_delta') {
          final text = delta?['text'] as String?;
          if (text != null && text.isNotEmpty) {
            contentBuf.write(text);
            onStreamChunk?.call(
              LlmStreamChunk(
                purpose: purpose,
                role: role,
                delta: text,
                isReasoning: false,
              ),
            );
          }
        }
      }
    }

    return LlmResponse(
      json: _extractJsonObject(contentBuf.toString(), purpose: purpose),
      usage: LlmUsage(prompt: inputTokens, completion: outputTokens),
      latencyMs: DateTime.now().difference(started).inMilliseconds,
      attempts: attempt,
    );
  }

  Map<String, Object?> _extractJsonObject(
    String raw, {
    required String purpose,
  }) {
    var cleaned = raw.trim();
    if (cleaned.startsWith('```')) {
      cleaned = cleaned
          .replaceFirst(RegExp(r'^```(?:json)?\s*'), '')
          .replaceFirst(RegExp(r'\s*```$'), '')
          .trim();
    }
    final start = cleaned.indexOf('{');
    final end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      cleaned = cleaned.substring(start, end + 1);
    }
    try {
      final decoded = jsonDecode(cleaned);
      if (decoded is Map<String, Object?>) {
        return decoded;
      }
    } catch (_) {}
    throw LlmFailure(
      code: LlmFailureCode.invalidOutput,
      message: '$purpose 未返回合法 JSON 对象。',
    );
  }

  LlmResponse _parse(
    Map<String, Object?>? data, {
    required String purpose,
    required DateTime started,
    required int attempt,
  }) {
    final choices = data?['choices'] as List<Object?>? ?? const [];
    if (choices.isEmpty) {
      throw const LlmFailure(
        code: LlmFailureCode.invalidOutput,
        message: '模型返回空结果。',
      );
    }
    final choice = choices.first as Map<String, Object?>;
    final message = choice['message'] as Map<String, Object?>?;
    final content = message?['content'] as String? ?? '';
    // 推理型模型会先烧 reasoning tokens；撞 max_tokens 时 content 可能为空。
    // 这不是「输出格式错」，重试也没用——必须显式报截断，让调用方提高预算。
    if (choice['finish_reason'] == 'length' && content.trim().isEmpty) {
      final completion =
          ((data?['usage'] as Map<String, Object?>?)?['completion_tokens']
                  as num?)
              ?.toInt() ??
          0;
      throw LlmFailure(
        code: LlmFailureCode.truncated,
        message:
            '模型在输出结论前耗尽 $completion token 预算（推理过程占满 max_tokens）。'
            '请在设置页提高单次生成上限后重试。',
      );
    }
    final Object? decoded;
    try {
      decoded = jsonDecode(_stripFence(content));
    } on FormatException {
      throw const LlmFailure(
        code: LlmFailureCode.invalidOutput,
        message: '模型输出不是合法 JSON，已按失败处理（不降级为模板）。',
      );
    }
    if (decoded is! Map<String, Object?>) {
      throw const LlmFailure(
        code: LlmFailureCode.invalidOutput,
        message: '模型输出不是 JSON 对象，已按失败处理（不降级为模板）。',
      );
    }
    final usage = data?['usage'] as Map<String, Object?>? ?? const {};
    return LlmResponse(
      json: decoded,
      usage: LlmUsage(
        prompt: (usage['prompt_tokens'] as num?)?.toInt() ?? 0,
        completion: (usage['completion_tokens'] as num?)?.toInt() ?? 0,
      ),
      latencyMs: DateTime.now().difference(started).inMilliseconds,
      attempts: attempt,
    );
  }

  String _stripFence(String content) {
    final trimmed = content.trim();
    if (!trimmed.startsWith('```')) {
      return trimmed;
    }
    final start = trimmed.indexOf('{');
    final end = trimmed.lastIndexOf('}');
    return start >= 0 && end > start
        ? trimmed.substring(start, end + 1)
        : trimmed;
  }

  Future<void> _backoff(int attempt) => Future<void>.delayed(
    Duration(milliseconds: 500 * pow(2, attempt - 1).toInt()),
  );
}

/// 裁判选项问题（JEV choice 类型）。
final class ChoiceQuestion {
  /// 创建问题。
  const ChoiceQuestion({required this.instructions, required this.criteria});

  /// 指令。
  final String instructions;

  /// 选项 → 说明。
  final Map<String, String?> criteria;

  /// 序列化。
  Map<String, Object?> toJson() => {
    'type': 'choice',
    'instructions': instructions,
    'criteria': criteria,
  };
}

/// 裁判回答。
final class JudgeAnswer {
  /// 创建回答。
  const JudgeAnswer({
    required this.choice,
    this.confidence,
    this.probabilities = const {},
  });

  /// 选项。
  final String choice;

  /// 置信度。
  final double? confidence;

  /// 各选项概率。
  final Map<String, double> probabilities;
}

/// 裁判接口（JEV / TypeSafe System One）。
abstract interface class Judge {
  /// 是否可用（只查配置，不发网络请求）。
  Future<bool> get available;

  /// 提一个问题。
  Future<JudgeAnswer> ask({
    required Object state,
    required ChoiceQuestion question,
  });
}

/// JEV 裁判（`jev-1.14.0`），**不是生成者**。
final class JevJudge implements Judge {
  /// 创建裁判。
  JevJudge({
    required SecretProvider secrets,
    Dio? dio,
    this.baseUrl = 'https://api.typesafe.ai',
    this.model = 'jev-1.14.0',
    this.timeout = const Duration(seconds: 30),
    this.maxRetries = 2,
    this.secretKey = 'TYPESAFE_API_KEY',
  }) : _secrets = secrets, // ignore: prefer_initializing_formals
       _dio =
           dio ??
           Dio(
             BaseOptions(
               connectTimeout: const Duration(seconds: 10),
               receiveTimeout: const Duration(seconds: 30),
             ),
           );

  final SecretProvider _secrets;
  final Dio _dio;

  /// 端点。
  final String baseUrl;

  /// 模型名。
  final String model;

  /// 超时。
  final Duration timeout;

  /// 重试。
  final int maxRetries;

  /// 密钥名。
  final String secretKey;

  @override
  Future<bool> get available async {
    final key = await _secrets.read(secretKey);
    return key != null && key.isNotEmpty;
  }

  @override
  Future<JudgeAnswer> ask({
    required Object state,
    required ChoiceQuestion question,
  }) async {
    final key = await _secrets.read(secretKey);
    if (key == null || key.isEmpty) {
      throw const LlmFailure(
        code: LlmFailureCode.missingKey,
        message: '未配置 TypeSafe 密钥，判断层不可用。请到「设置 → 连接」填写。',
      );
    }
    LlmFailure? last;
    for (var attempt = 1; attempt <= maxRetries + 1; attempt++) {
      try {
        final response = await _dio
            .post<Map<String, Object?>>(
              '$baseUrl/v1/systemone',
              options: Options(
                headers: {
                  'Authorization': 'Bearer $key',
                  'Content-Type': 'application/json',
                },
              ),
              data: {
                'model': model,
                'state': state,
                'questions': {'verdict': question.toJson()},
              },
            )
            .timeout(timeout);
        return _parse(response.data);
      } on LlmFailure catch (failure) {
        last = failure;
        if (!failure.retryable || attempt > maxRetries) {
          rethrow;
        }
      } on DioException catch (error) {
        last = LlmFailure(
          code: switch (error.response?.statusCode) {
            401 || 403 => LlmFailureCode.unauthorized,
            429 => LlmFailureCode.rateLimited,
            _ => LlmFailureCode.unavailable,
          },
          message: '判断层不可达：${error.message ?? '网络错误'}。',
          retryable: error.response?.statusCode != 401,
        );
        if (!last.retryable || attempt > maxRetries) {
          throw last;
        }
      }
      await Future<void>.delayed(
        Duration(milliseconds: 500 * pow(2, attempt - 1).toInt()),
      );
    }
    throw last ??
        const LlmFailure(code: LlmFailureCode.unavailable, message: '判断层不可用。');
  }

  JudgeAnswer _parse(Map<String, Object?>? data) {
    final answers = data?['answers'] as Map<String, Object?>? ?? const {};
    final verdict = answers['verdict'] as Map<String, Object?>?;
    final choice = verdict?['choice'] as String?;
    if (choice == null) {
      throw const LlmFailure(
        code: LlmFailureCode.invalidOutput,
        message: '判断层返回缺少 verdict.choice。',
      );
    }
    final rawProbabilities =
        verdict?['probabilities'] as Map<String, Object?>? ?? const {};
    return JudgeAnswer(
      choice: choice,
      confidence: (verdict?['confidence'] as num?)?.toDouble(),
      probabilities: {
        for (final entry in rawProbabilities.entries)
          entry.key: (entry.value as num).toDouble(),
      },
    );
  }
}

/// 规则门卫回退：JEV 不可用时使用，**不产出置信度**，并在 note 明说未使用模型判断。
final class RuleGate {
  /// 判断意图（探索 / 新决策 / 越界）。
  ({String choice, String note}) classify(String message) {
    final text = message.toLowerCase();
    final outOfScope = ['写代码', '入侵', '爆破', '绕过登录', '盗取'].any(text.contains);
    if (outOfScope) {
      return (choice: 'outOfScope', note: '规则门卫：命中越界关键词（未使用模型判断）。');
    }
    final explore = ['查看', '看看', '解释', '什么是', '背景'].any(text.contains);
    return (
      choice: explore ? 'explore' : 'newDecision',
      note: '规则门卫：按关键词分类，未使用模型判断（无置信度）。',
    );
  }
}
