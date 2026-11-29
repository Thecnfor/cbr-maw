import 'package:cbr_maw/features/investigation/investigation_rules.dart';
import 'package:cbr_maw_design_system/cbr_maw_design_system.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('InvestigationRules 等级映射与证据可见性', () {
    expect(InvestigationRules.isVisible(const []), isFalse);
    expect(InvestigationRules.isVisible(const ['ev1']), isTrue);
    expect(InvestigationRules.needsRecomputeNote('numeric'), isTrue);
    expect(InvestigationRules.levelFromWire('critical'), CbrRiskLevel.critical);
    expect(InvestigationRules.levelFromWire('high'), CbrRiskLevel.high);
    expect(InvestigationRules.levelFromWire('medium'), CbrRiskLevel.medium);
    expect(InvestigationRules.levelFromWire('low'), CbrRiskLevel.low);
  });
}
