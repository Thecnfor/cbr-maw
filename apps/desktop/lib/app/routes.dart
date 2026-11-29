import 'package:flutter/widgets.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

/// 五空间工作台路由表（ADR-012，唯一真源）。
abstract final class Routes {
  /// 1. 研判（默认首屏）。
  static const investigation = '/investigation';

  /// 2. 态势（全局态势 · 情景推演 · 时空分析）。
  static const overview = '/overview';

  /// 3. 证据与风险（风险卡 · 审计时间线 · 证据检索）。
  static const risks = '/risks';

  /// 4. 数据与记忆（来源台账 · 数据卡 · 投递箱 · 三库记忆）。
  static const data = '/data';

  /// 5. 系统（设置与密钥 · 系统诊断 · 新手引导）。
  static const system = '/system';

  /// 首次上手向导。
  static const welcome = '/welcome';

  /// 五大主分支顺序（= 侧栏顺序）。
  static const List<String> branches = [
    investigation,
    overview,
    risks,
    data,
    system,
  ];

  // ── 旧路由兼容常量（redirect 到对应新空间） ───────────────────────────
  static const riskCards = '/risk-cards';
  static const timeline = '/timeline';
  static const sources = '/sources';
  static const dataCards = '/data-cards';
  static const inbox = '/inbox';
  static const scenarios = '/scenarios';
  static const spatial = '/spatial';
  static const memory = '/memory';
  static const diagnostics = '/diagnostics';
  static const settings = '/settings';
  static const settingsFirstRun = '/settings/first-run';
  static const onboarding = '/onboarding';
  static const evidenceRoot = '/evidence';

  static String riskCard(String claimId) => '$risks?claim=$claimId';
  static String evidence(String evidenceId) =>
      '$risks?tab=evidence&id=$evidenceId';
  static String timelineRun(String runId) => '$risks?tab=timeline&run=$runId';
}

/// 一级空间导航项。
final class NavItem {
  const NavItem({
    required this.path,
    required this.label,
    required this.icon,
    required this.group,
    this.branch = true,
  });

  final String path;
  final String label;
  final IconData icon;
  final String group;
  final bool branch;
}

/// 五个一级空间（顺序固定，Ctrl+1..5 对应）。
const List<NavItem> navItems = [
  NavItem(
    path: Routes.investigation,
    label: '研判',
    icon: LucideIcons.sparkles,
    group: '工作台',
  ),
  NavItem(
    path: Routes.overview,
    label: '态势',
    icon: LucideIcons.activity,
    group: '工作台',
  ),
  NavItem(
    path: Routes.risks,
    label: '证据与风险',
    icon: LucideIcons.shieldAlert,
    group: '工作台',
  ),
  NavItem(
    path: Routes.data,
    label: '数据与记忆',
    icon: LucideIcons.database,
    group: '数据',
  ),
  NavItem(
    path: Routes.system,
    label: '系统',
    icon: LucideIcons.slidersHorizontal,
    group: '系统',
  ),
];

/// 窄屏底部导航（前 4 项主空间）。
List<NavItem> bottomNavItems() => navItems.take(4).toList(growable: false);

/// 当前路径命中的导航项。
NavItem? navItemFor(String location) {
  for (final item in navItems) {
    if (location == item.path || location.startsWith('${item.path}/')) {
      return item;
    }
  }
  return null;
}

int branchIndexFor(String location) {
  final item = navItemFor(location);
  if (item == null) return 0;
  final idx = Routes.branches.indexOf(item.path);
  return idx < 0 ? 0 : idx;
}

/// 深链规范化：`cbr-maw://...` 与 `https://cbr.local/...`。
String? normalizeDeepLink(String uri) {
  final parsed = Uri.tryParse(uri);
  if (parsed == null) return null;
  if (parsed.scheme == 'cbr-maw') {
    final segments = [
      if (parsed.host.isNotEmpty) parsed.host,
      ...parsed.pathSegments.where((s) => s.isNotEmpty),
    ];
    return segments.isEmpty ? null : '/${segments.join('/')}';
  }
  if (parsed.scheme == 'http' || parsed.scheme == 'https') {
    final segments = parsed.pathSegments.where((s) => s.isNotEmpty).toList();
    return segments.isEmpty ? null : '/${segments.join('/')}';
  }
  return null;
}
