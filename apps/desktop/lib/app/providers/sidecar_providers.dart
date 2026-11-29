import 'package:cbr_maw_contracts/contracts_dart.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../agents/gate/permission_gate.dart';
import '../../agents/gate/tool_invoker.dart';
import '../../core/clock.dart';
import '../../data/sidecar/sidecar_supervisor.dart';
import '../../data/workspace_repository.dart';
import '../bootstrap.dart';
import '../inbox_log.dart';

/// 基础设施服务容器（由 main() override）。
final desktopServicesProvider = Provider<DesktopServices>(
  (_) => throw UnimplementedError('desktopServicesProvider must be overridden'),
);

final kernelSupervisorProvider = Provider<SidecarSupervisor>(
  (ref) => ref.watch(desktopServicesProvider).supervisor,
);

final collectorSupervisorProvider = Provider<SidecarSupervisor>(
  (ref) => ref.watch(desktopServicesProvider).collector,
);

final workspaceRepositoryProvider = Provider<WorkspaceRepository>(
  (ref) => ref.watch(desktopServicesProvider).repository,
);

final permissionGateProvider = Provider<PermissionGate>(
  (ref) => ref.watch(desktopServicesProvider).gate,
);

final inboxLogProvider = Provider<InboxLog>(
  (ref) => ref.watch(desktopServicesProvider).inboxLog,
);

final kernelStateProvider = StreamProvider<SidecarState>((ref) {
  final supervisor = ref.watch(kernelSupervisorProvider);
  return supervisor.states;
});

final asOfNowProvider = Provider<String>((_) => Clock.asOfNow());

/// 审计事件响应式列表（新 → 旧）。
final auditEventsProvider =
    NotifierProvider<AuditEventsNotifier, List<AuditEvent>>(
      AuditEventsNotifier.new,
    );

final class AuditEventsNotifier extends Notifier<List<AuditEvent>> {
  @override
  List<AuditEvent> build() => const [];

  void record(AuditEvent event) {
    final next = [event, ...state];
    state = next.length > 500 ? next.sublist(0, 500) : next;
  }
}

/// 工具证据响应式索引（按 evidenceId）。
final toolEvidenceProvider =
    NotifierProvider<ToolEvidenceNotifier, Map<String, ToolEvidence>>(
      ToolEvidenceNotifier.new,
    );

final class ToolEvidenceNotifier extends Notifier<Map<String, ToolEvidence>> {
  @override
  Map<String, ToolEvidence> build() => const {};

  void record(ToolEvidence evidence) {
    state = {...state, evidence.evidenceId: evidence};
  }
}

final gatedToolInvokerProvider = Provider<GatedToolInvoker>((ref) {
  final services = ref.watch(desktopServicesProvider);
  return services.createInvoker(
    auditSink: (e) => ref.read(auditEventsProvider.notifier).record(e),
  );
});

/// 投递箱记录响应式列表。
final inboxRecordsProvider = Provider<List<IngestRecord>>(
  (ref) => ref.watch(inboxLogProvider).records,
);
