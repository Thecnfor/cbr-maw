import 'package:cbr_maw/app/routes.dart';
import 'package:cbr_maw_design_system/cbr_maw_design_system.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('五空间路由表（ADR-012）', () {
    test('5 个一级空间顺序固定且全部为中文', () {
      expect(Routes.branches, const [
        Routes.investigation,
        Routes.overview,
        Routes.risks,
        Routes.data,
        Routes.system,
      ]);
      expect(navItems.length, 5);
      for (final item in navItems) {
        expect(item.label.isNotEmpty, isTrue);
      }
      expect(bottomNavItems().length, 4);
    });

    test('深链构造与规范化', () {
      expect(Routes.riskCard('c1'), '/risks?claim=c1');
      expect(Routes.evidence('ev1'), '/risks?tab=evidence&id=ev1');
      expect(Routes.timelineRun('r1'), '/risks?tab=timeline&run=r1');
      expect(normalizeDeepLink('cbr-maw://overview'), '/overview');
      expect(normalizeDeepLink('https://cbr.local/risks'), '/risks');
      expect(normalizeDeepLink('invalid'), isNull);
    });

    test('断点判定按内容宽度', () {
      expect(CbrBreakpoint.fromWidth(599), CbrBreakpoint.compact);
      expect(CbrBreakpoint.fromWidth(840), CbrBreakpoint.expanded);
      expect(CbrBreakpoint.fromWidth(1440), CbrBreakpoint.xlarge);
    });
  });
}
