import 'package:cbr_maw_design_system/cbr_maw_design_system.dart';
import 'package:flutter/widgets.dart';

/// MediaTone 实证检验局限卡（docs/17 · ADR-009，零 Material）。
final class MediaToneLimitationsCard extends StatelessWidget {
  const MediaToneLimitationsCard({
    required this.sampleDays,
    required this.positiveCount,
    required this.negativeCount,
    required this.deltaR2,
    required this.pValue,
    this.notes = const [],
    super.key,
  });

  final int sampleDays;
  final int positiveCount;
  final int negativeCount;
  final double deltaR2;
  final double pValue;
  final List<String> notes;

  @override
  Widget build(BuildContext context) {
    final p = CbrPalette.of(context);
    final significant = pValue < 0.05;
    final tone = p.statusOf(
      significant ? CbrStatusTone.ok : CbrStatusTone.warn,
    );

    return Container(
      padding: const EdgeInsets.all(CbrSpace.s4),
      decoration: BoxDecoration(
        color: p.surfaceBase,
        borderRadius: CbrRadius.lgAll,
        border: Border.all(color: p.borderDefault, width: CbrBorder.hairline),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Text(
                'MediaTone 增量检验局限',
                style: CbrType.title.copyWith(color: p.textPrimary),
              ),
              const Spacer(),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                decoration: BoxDecoration(
                  color: tone.tint,
                  borderRadius: CbrRadius.xsAll,
                ),
                child: Text(
                  significant ? '统计显著 (p < 0.05)' : '不显著 (p ≥ 0.05)',
                  style: CbrType.caption.copyWith(color: tone.ink),
                ),
              ),
            ],
          ),
          const SizedBox(height: CbrSpace.s3),
          _kv(p, '样本交易日', '$sampleDays 天'),
          _kv(p, '正向 / 负向样本', '$positiveCount / $negativeCount'),
          _kv(p, '增量 ΔR²', deltaR2.toStringAsFixed(4)),
          _kv(p, 'p 值', pValue.toStringAsFixed(4)),
          if (notes.isNotEmpty) ...[
            const SizedBox(height: CbrSpace.s2),
            for (final n in notes)
              Padding(
                padding: const EdgeInsets.only(top: 2),
                child: Text(
                  '· $n',
                  style: CbrType.caption.copyWith(color: p.textSecondary),
                ),
              ),
          ],
        ],
      ),
    );
  }

  Widget _kv(CbrPalette p, String k, String v) => Padding(
    padding: const EdgeInsets.only(bottom: CbrSpace.s1),
    child: Row(
      children: [
        SizedBox(
          width: 120,
          child: Text(k, style: CbrType.label.copyWith(color: p.textSecondary)),
        ),
        Text(v, style: CbrType.numericSmall.copyWith(color: p.textPrimary)),
      ],
    ),
  );
}
