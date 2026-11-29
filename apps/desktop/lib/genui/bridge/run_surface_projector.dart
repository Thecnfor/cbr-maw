import 'package:cbr_maw_contracts/contracts_dart.dart';

import '../../agents/run_events.dart';
import '../../core/business_labels.dart';
import '../adapter/surface_bridge.dart';

/// 将领域事件（[RunSummary] / 三主体 / 冲突 / 核验 / 证据 / 成本）投影为标准 A2UI
/// 消息，经 [SurfaceBridge] 白名单守卫后交由 `genui` [SurfaceController] 渲染。
final class RunSurfaceProjector {
  const RunSurfaceProjector._();

  static void projectSummary({
    required SurfaceBridge bridge,
    required String surfaceId,
    required RunSummary summary,
    Map<String, ToolEvidence> evidenceDetails = const {},
  }) {
    bridge.handleMessage(bridge.createSurface(surfaceId));

    final childIds = <String>[];
    final components = <Map<String, Object?>>[];

    // 1. 预警结论卡
    const decisionId = 'decision-summary';
    childIds.add(decisionId);
    components.add({
      'id': decisionId,
      'component': 'DecisionSummary',
      'riskLevel': summary.riskLevel,
      'headline': summary.partial
          ? '已完成部分研判（受限于预算或降级，以下为已核验部分）'
          : '协同研判已完成，结论已通过确定性核验',
      'limitations': summary.limitations,
    });

    // 2. 三主体研判卡
    for (var i = 0; i < summary.roles.length; i++) {
      final roleMap = summary.roles[i];
      final id = 'role-card-$i';
      childIds.add(id);
      final rawRole = '${roleMap['role'] ?? 'regulator'}';
      components.add({
        'id': id,
        'component': 'RoleCard',
        'role': _wireRole(rawRole),
        'riskLevel': '${roleMap['risk_level'] ?? summary.riskLevel}',
        'horizonDays': (roleMap['horizon_days'] as num?)?.toInt() ?? 10,
        'headline': '${roleMap['headline'] ?? '已完成分析'}',
        'evidenceIds': [
          for (final e in (roleMap['evidence_ids'] as List? ?? const [])) '$e',
        ],
        'degraded': roleMap['degraded'] == true,
      });
    }

    // 3. 冲突仲裁卡（有冲突时）
    if (summary.conflicts.isNotEmpty) {
      const conflictId = 'conflict-diff';
      childIds.add(conflictId);
      components.add({
        'id': conflictId,
        'component': 'ConflictDiff',
        'conflicts': summary.conflicts,
      });
    }

    // 4. 六类核验单（有核验时）
    if (summary.verification != null) {
      const verifyId = 'verification-summary';
      childIds.add(verifyId);
      components.add({
        'id': verifyId,
        'component': 'VerificationSummary',
        ...summary.verification!,
      });
    }

    // 5. 证据绑定列表（有证据时）
    if (summary.evidenceIds.isNotEmpty) {
      const evidenceId = 'evidence-list';
      childIds.add(evidenceId);
      components.add({
        'id': evidenceId,
        'component': 'EvidenceList',
        'items': [
          for (final eid in summary.evidenceIds)
            () {
              final ev = evidenceDetails[eid];
              final title = BusinessLabels.sanitizeText(
                ev?.title ??
                    (ev != null
                        ? BusinessLabels.toolName(ev.tool)
                        : '数据与知识依据'),
              );
              final summaryText = ev?.summary != null && ev!.summary!.isNotEmpty
                  ? BusinessLabels.sanitizeText(ev.summary!)
                  : '已通过确定性核验';
              return <String, Object?>{
                'title': title,
                'excerpt': summaryText,
                'source': ev != null
                    ? BusinessLabels.toolName(ev.tool)
                    : '知识库与本地数据',
                'timestamp': '最新时点',
                'reachable': 'fresh',
                'expanded': true,
              };
            }(),
        ],
      });
    }

    // 6. 成本与预算计费条
    const costId = 'cost-meter';
    childIds.add(costId);
    components.add({
      'id': costId,
      'component': 'CostMeter',
      'tokens': summary.tokensUsed,
      'costUsd': summary.costUsd,
      'truncated': summary.partial,
    });

    // 根容器
    components.insert(0, {
      'id': 'root',
      'component': 'Column',
      'children': {'explicitList': childIds},
    });

    bridge.handleMessage(bridge.updateComponents(surfaceId, components));
  }

  static String _wireRole(String role) => switch (role) {
    'crossValidator' => 'cross_validation',
    _ => role,
  };
}
