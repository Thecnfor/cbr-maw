import 'package:cbr_maw_contracts/contracts_dart.dart';

import '../agents/gate/permission_gate.dart';
import '../agents/gate/tool_invoker.dart';
import '../agents/investigation_controller.dart';
import '../agents/llm/llm_channel.dart';
import '../agents/memory/memory_store.dart';
import '../agents/roles/prompt_builder.dart';
import '../agents/roles/role_config.dart';
import '../agents/signals/kernel_knowledge_source.dart';
import '../agents/signals/kernel_reflection.dart';
import '../agents/signals/kernel_signal_source.dart';
import '../agents/tools/tool_registry.dart';
import '../core/llm_presets.dart';
import 'bootstrap.dart';
import 'bundle_asset_source.dart';

/// 研判控制器装配（外壳 → Agent 编排）。
final class AgentBootstrapFactory {
  const AgentBootstrapFactory._();

  static Future<InvestigationController> create(
    DesktopServices services, {
    required void Function(AuditEvent event) onAudit,
    required void Function(ToolEvidence evidence) onEvidence,
    LlmRuntimeConfig Function()? llmConfigResolver,
    void Function(LlmStreamChunk chunk)? onStreamChunk,
  }) async {
    final assets = BundleAssetSource();
    final catalog = await RoleCatalog.load(assets);
    final prompts = await PromptBuilder.load(assets);
    final secrets = _ServiceSecretProvider(services);
    final invoker = services.createInvoker(auditSink: onAudit);
    final registry = ToolRegistry(
      specs: catalog.specs,
      invoker: _GatedToolInvoker(invoker: invoker, onEvidence: onEvidence),
    );
    final settings = AgentSettings(
      catalog: catalog,
      prompts: prompts,
      registry: registry,
      generator: DeepSeekGenerator(
        secrets: secrets,
        baseUrl: services.config.llmBaseUrl,
        model: services.config.llmModel,
        timeout: Duration(seconds: services.config.llmTimeoutSeconds),
        configResolver: llmConfigResolver,
        onStreamChunk: onStreamChunk,
      ),
      judge: JevJudge(secrets: secrets),
      signalSource: KernelSignalSource(services.supervisor).read,
      reflectionSource: KernelReflection(services.supervisor).read,
      deepReflectionSource: KernelDeepReflection(services.supervisor).read,
      knowledgeSource: (query, asOf) =>
          KernelKnowledgeSource(services.supervisor)
              .read(query: query, asOf: asOf),
      memory: SidecarMemoryStore(services.supervisor),
    );
    return InvestigationController(
      runtime: AgentRuntime(settings),
      settings: settings,
    );
  }
}

final class _ServiceSecretProvider implements SecretProvider {
  _ServiceSecretProvider(this._services);

  final DesktopServices _services;

  @override
  Future<String?> read(String key) async {
    final slot = switch (key) {
      'DEEPSEEK_API_KEY' => SecretSlot.deepseek,
      'TYPESAFE_API_KEY' => SecretSlot.jev,
      _ => null,
    };
    if (slot == null) {
      return null;
    }
    return _services.secrets.read(slot.key);
  }
}

final class _GatedToolInvoker implements ToolInvoker {
  _GatedToolInvoker({required this.invoker, required this.onEvidence});

  final GatedToolInvoker invoker;
  final void Function(ToolEvidence evidence) onEvidence;

  @override
  Future<ToolInvocation> invoke({
    required String tool,
    required String asOf,
    required Map<String, Object?> params,
  }) async {
    final spec = ToolRegistry.specOf(tool);
    final role = (spec == null || spec.allowedRoles.isEmpty)
        ? 'unknown'
        : spec.allowedRoles.first;
    final outcome = await invoker.invoke(
      role: role,
      tool: tool,
      params: params,
      asOf: asOf,
      idempotencyKey:
          '${tool}_${asOf}_${DateTime.now().microsecondsSinceEpoch}',
    );
    if (outcome is ToolCallSucceeded) {
      onEvidence(outcome.evidence);
    }
    return switch (outcome) {
      ToolCallSucceeded(:final evidence) => ToolInvocation(
        tool: evidence.tool,
        version: evidence.version,
        value: evidence.value,
        unit: evidence.unit,
        payload: evidence.params,
        title: evidence.title,
        summary: evidence.summary ?? '',
        data: evidence.data ?? const {},
        evidenceId: evidence.evidenceId,
        inputsHash: evidence.inputsHash,
        hash: evidence.hash,
      ),
      ToolCallDenied() => throw ToolUnavailable(tool, '角色越权，工具未执行'),
      ToolCallNeedsConfirmation() => throw ToolUnavailable(
        tool,
        '需要人工确认，工具未执行',
      ),
      ToolCallFailed(:final message) => throw ToolUnavailable(tool, message),
    };
  }
}
