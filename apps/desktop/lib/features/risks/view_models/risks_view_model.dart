import 'package:cbr_maw_contracts/contracts_dart.dart';
import 'package:flutter/foundation.dart' show immutable;
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../agents/gate/permission_gate.dart';
import '../../../app/providers/sidecar_providers.dart';

@immutable
final class RisksSnapshot {
  const RisksSnapshot({
    this.auditEvents = const [],
    this.evidenceMap = const {},
  });

  final List<AuditEvent> auditEvents;
  final Map<String, ToolEvidence> evidenceMap;
}

final risksViewModelProvider = Provider<RisksSnapshot>((ref) {
  return RisksSnapshot(
    auditEvents: ref.watch(auditEventsProvider),
    evidenceMap: ref.watch(toolEvidenceProvider),
  );
});
