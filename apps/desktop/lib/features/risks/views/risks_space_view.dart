import 'package:cbr_maw_design_system/cbr_maw_design_system.dart';
import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:shadcn_flutter/shadcn_flutter.dart' as shad;

import '../../../app/routes.dart';
import '../../../core/business_labels.dart';
import '../../investigation/view_models/investigation_view_model.dart';
import '../view_models/risks_view_model.dart';

/// 空间 3：证据与风险（风险卡 · 审计时间线 · 证据检索，零 Material）。
final class RisksSpaceView extends ConsumerStatefulWidget {
  const RisksSpaceView({this.initialTab = 0, super.key});

  final int initialTab;

  @override
  ConsumerState<RisksSpaceView> createState() => _RisksSpaceViewState();
}

final class _RisksSpaceViewState extends ConsumerState<RisksSpaceView> {
  late int _tab = widget.initialTab.clamp(0, 2);

  @override
  Widget build(BuildContext context) {
    final p = CbrPalette.of(context);
    final snapshot = ref.watch(risksViewModelProvider);
    final turns = ref.watch(investigationViewModelProvider).turns;

    return Padding(
      padding: const EdgeInsets.all(CbrSpace.s5),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      '证据与风险',
                      style: CbrType.headline1.copyWith(color: p.textPrimary),
                    ),
                    const SizedBox(height: CbrSpace.s1),
                    Text(
                      '核心风险卡、分析留痕与可查证的数据依据',
                      style: CbrType.label.copyWith(color: p.textSecondary),
                    ),
                  ],
                ),
              ),
              CbrSegmentedTabs(
                tabs: const ['风险卡', '审计时间线', '证据检索'],
                selectedIndex: _tab,
                onSelect: (i) => setState(() => _tab = i),
              ),
            ],
          ),
          const SizedBox(height: CbrSpace.s4),
          Expanded(
            child: switch (_tab) {
              0 => _RiskCardsTab(turns: turns),
              1 => _AuditTimelineTab(snapshot: snapshot),
              _ => _EvidenceTab(snapshot: snapshot),
            },
          ),
        ],
      ),
    );
  }
}

final class _RiskCardsTab extends StatelessWidget {
  const _RiskCardsTab({required this.turns});

  final List<InvestigationTurn> turns;

  @override
  Widget build(BuildContext context) {
    final p = CbrPalette.of(context);
    final completed = turns.where((t) => t.summary != null).toList();
    if (completed.isEmpty) {
      return CbrEmptyState(
        icon: LucideIcons.shieldAlert,
        title: '尚无已核验风险卡',
        description: '风险等级由确定性阈值判定，需先完成一次研判并绑定可回指证据。',
        primaryActionLabel: '前往研判',
        onPrimaryAction: () => context.go(Routes.investigation),
      );
    }
    return ListView.separated(
      itemCount: completed.length,
      separatorBuilder: (_, _) => const SizedBox(height: CbrSpace.s3),
      itemBuilder: (context, index) {
        final turn = completed[index];
        final s = turn.summary!;
        return Container(
          padding: const EdgeInsets.all(CbrSpace.s4),
          decoration: BoxDecoration(
            color: p.surfaceBase,
            borderRadius: CbrRadius.lgAll,
            border: Border.all(
              color: p.borderDefault,
              width: CbrBorder.hairline,
            ),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  CbrRiskBadge(level: _parseLevel(s.riskLevel)),
                  const SizedBox(width: CbrSpace.s3),
                  Expanded(
                    child: Text(
                      turn.question,
                      style: CbrType.title.copyWith(color: p.textPrimary),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: CbrSpace.s2),
              Text(
                '主张 ${s.claimIds.length} 条 · 证据 ${s.evidenceIds.length} 条 · 冲突 ${s.conflictIds.length} 处',
                style: CbrType.caption.copyWith(color: p.textSecondary),
              ),
            ],
          ),
        );
      },
    );
  }

  static CbrRiskLevel _parseLevel(String raw) => switch (raw) {
    'critical' => CbrRiskLevel.critical,
    'high' => CbrRiskLevel.high,
    'medium' => CbrRiskLevel.medium,
    _ => CbrRiskLevel.low,
  };
}

final class _AuditTimelineTab extends StatelessWidget {
  const _AuditTimelineTab({required this.snapshot});

  final RisksSnapshot snapshot;

  @override
  Widget build(BuildContext context) {
    final p = CbrPalette.of(context);
    if (snapshot.auditEvents.isEmpty) {
      return const CbrEmptyState(
        icon: CbrIcons.timeline,
        title: '暂无审计事件',
        description: '工具调用、越权拦截、降级与核验记录将实时写入本时间线。',
      );
    }
    return ListView.separated(
      itemCount: snapshot.auditEvents.length,
      separatorBuilder: (_, _) => const SizedBox(height: CbrSpace.s2),
      itemBuilder: (context, index) {
        final e = snapshot.auditEvents[index];
        return Container(
          padding: const EdgeInsets.all(CbrSpace.s3),
          decoration: BoxDecoration(
            color: p.surfaceBase,
            borderRadius: CbrRadius.mdAll,
            border: Border.all(
              color: p.borderSubtle,
              width: CbrBorder.hairline,
            ),
          ),
          child: Row(
            children: [
              CbrTag(
                text: BusinessLabels.outcomeLabel(e.outcome),
                tone: e.outcome == 'denied' || e.outcome == 'failed'
                    ? CbrStatusTone.danger
                    : CbrStatusTone.ok,
              ),
              const SizedBox(width: CbrSpace.s3),
              Expanded(
                child: Text(
                  '${BusinessLabels.roleName(e.actor)} · ${BusinessLabels.toolName(e.tool)}${e.reason.isEmpty ? '' : '（${BusinessLabels.sanitizeText(e.reason)}）'}',
                  style: CbrType.body.copyWith(color: p.textPrimary),
                ),
              ),
              Text(
                BusinessLabels.formatTimestamp(e.ts),
                style: CbrType.caption.copyWith(color: p.textTertiary),
              ),
            ],
          ),
        );
      },
    );
  }
}

final class _EvidenceTab extends StatelessWidget {
  const _EvidenceTab({required this.snapshot});

  final RisksSnapshot snapshot;

  @override
  Widget build(BuildContext context) {
    final p = CbrPalette.of(context);
    final entries = snapshot.evidenceMap.values.toList();
    if (entries.isEmpty) {
      return const CbrEmptyState(
        icon: CbrIcons.search,
        title: '暂无会话工具证据',
        description: '发起研判并调用确定性工具后，证据编号、版本与三级哈希将在此可查可复制。',
      );
    }
    return ListView.separated(
      itemCount: entries.length,
      separatorBuilder: (_, _) => const SizedBox(height: CbrSpace.s3),
      itemBuilder: (context, index) {
        final ev = entries[index];
        return Container(
          padding: const EdgeInsets.all(CbrSpace.s4),
          decoration: BoxDecoration(
            color: p.surfaceBase,
            borderRadius: CbrRadius.lgAll,
            border: Border.all(
              color: p.borderDefault,
              width: CbrBorder.hairline,
            ),
          ),
          child: Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      ev.title ?? ev.evidenceId,
                      style: CbrType.title.copyWith(color: p.textPrimary),
                    ),
                    const SizedBox(height: CbrSpace.s1),
                    Text(
                      '${ev.evidenceId} · ${ev.tool} v${ev.version}',
                      style: CbrType.code.copyWith(color: p.textSecondary),
                    ),
                  ],
                ),
              ),
              shad.IconButton.ghost(
                onPressed: () =>
                    Clipboard.setData(ClipboardData(text: ev.evidenceId)),
                icon: Icon(LucideIcons.copy, size: 15, color: p.textSecondary),
              ),
            ],
          ),
        );
      },
    );
  }
}
