import 'package:flutter/widgets.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../tokens/colors.dart';
import '../tokens/tokens.dart';

/// R0–R5 六阶段实时进度脉搏条（ADR-012）。
final class CbrPulseBar extends StatelessWidget {
  const CbrPulseBar({
    required this.activeStage,
    this.completedStages = const {},
    this.degraded = false,
    this.interrupted = false,
    super.key,
  });

  /// 当前活跃阶段索引（0..5 对应 R0..R5；-1 表示未开始）。
  final int activeStage;
  final Set<int> completedStages;
  final bool degraded;
  final bool interrupted;

  static const _labels = [
    '多方初判',
    '证据汇总',
    '交叉复核',
    '观点对照',
    '综合定调',
    '报告成型',
  ];

  @override
  Widget build(BuildContext context) {
    final p = CbrPalette.of(context);
    final info = p.statusOf(CbrStatusTone.info);
    final ok = p.statusOf(CbrStatusTone.ok);
    final warn = p.statusOf(CbrStatusTone.warn);

    return Container(
      padding: const EdgeInsets.symmetric(
        horizontal: CbrSpace.s3,
        vertical: CbrSpace.s2,
      ),
      decoration: BoxDecoration(
        color: p.surfaceBase,
        borderRadius: CbrRadius.mdAll,
        border: Border.all(color: p.borderDefault, width: CbrBorder.hairline),
      ),
      child: Wrap(
        spacing: CbrSpace.s2,
        runSpacing: CbrSpace.s1,
        crossAxisAlignment: WrapCrossAlignment.center,
        children: [
          for (var i = 0; i < _labels.length; i++) ...[
            _StageChip(
              label: _labels[i],
              isDone: completedStages.contains(i),
              isActive: activeStage == i,
              tone: interrupted || degraded
                  ? warn
                  : (completedStages.contains(i) ? ok : info),
            ),
            if (i < _labels.length - 1)
              Icon(LucideIcons.chevronRight, size: 12, color: p.textTertiary),
          ],
        ],
      ),
    );
  }
}

final class _StageChip extends StatelessWidget {
  const _StageChip({
    required this.label,
    required this.isDone,
    required this.isActive,
    required this.tone,
  });

  final String label;
  final bool isDone;
  final bool isActive;
  final CbrStatusColors tone;

  @override
  Widget build(BuildContext context) {
    final p = CbrPalette.of(context);
    final bg = isActive || isDone ? tone.tint : p.surfaceInset;
    final fg = isActive || isDone ? tone.ink : p.textTertiary;

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: CbrRadius.xsAll,
        border: Border.all(
          color: isActive ? tone.solid.withValues(alpha: 0.45) : p.borderSubtle,
          width: CbrBorder.hairline,
        ),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (isActive)
            Container(
              width: 6,
              height: 6,
              margin: const EdgeInsets.only(right: 5),
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                color: tone.solid,
              ),
            )
          else if (isDone)
            Padding(
              padding: const EdgeInsets.only(right: 4),
              child: Icon(LucideIcons.check, size: 11, color: tone.ink),
            ),
          Text(
            label,
            style: (isActive ? CbrType.labelStrong : CbrType.caption).copyWith(
              color: fg,
            ),
          ),
        ],
      ),
    );
  }
}

/// 纯 Shadcn 二级分段标签切换栏（供 5 空间二级视图使用）。
final class CbrSegmentedTabs extends StatelessWidget {
  const CbrSegmentedTabs({
    required this.tabs,
    required this.selectedIndex,
    required this.onSelect,
    super.key,
  });

  final List<String> tabs;
  final int selectedIndex;
  final ValueChanged<int> onSelect;

  @override
  Widget build(BuildContext context) {
    final p = CbrPalette.of(context);
    return Container(
      padding: const EdgeInsets.all(2),
      decoration: BoxDecoration(
        color: p.surfaceInset,
        borderRadius: CbrRadius.smAll,
        border: Border.all(color: p.borderSubtle, width: CbrBorder.hairline),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          for (var i = 0; i < tabs.length; i++)
            GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: () => onSelect(i),
              child: Container(
                padding: const EdgeInsets.symmetric(
                  horizontal: CbrSpace.s3,
                  vertical: CbrSpace.s1 + 2,
                ),
                decoration: BoxDecoration(
                  color: i == selectedIndex
                      ? p.surfaceBase
                      : const Color(0x00000000),
                  borderRadius: CbrRadius.xsAll,
                ),
                child: Text(
                  tabs[i],
                  style:
                      (i == selectedIndex ? CbrType.labelStrong : CbrType.label)
                          .copyWith(
                            color: i == selectedIndex
                                ? p.textPrimary
                                : p.textSecondary,
                          ),
                ),
              ),
            ),
        ],
      ),
    );
  }
}
