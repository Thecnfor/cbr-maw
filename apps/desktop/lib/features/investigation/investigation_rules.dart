import 'package:cbr_maw_design_system/cbr_maw_design_system.dart';

/// 研判规则辅助（零 Material）。
abstract final class InvestigationRules {
  static bool isVisible(List<String> evidenceIds) => evidenceIds.isNotEmpty;

  static bool needsRecomputeNote(String kind) => kind == 'numeric';

  static CbrRiskLevel levelFromWire(String raw) => switch (raw) {
    'critical' => CbrRiskLevel.critical,
    'high' => CbrRiskLevel.high,
    'medium' => CbrRiskLevel.medium,
    _ => CbrRiskLevel.low,
  };
}
