import 'package:cbr_maw_design_system/cbr_maw_design_system.dart';
import 'package:fl_chart/fl_chart.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:shadcn_flutter/shadcn_flutter.dart' as shad;

import '../../../app/providers/core_providers.dart';
import '../../../app/providers/sidecar_providers.dart';
import '../../../app/routes.dart';
import '../../../core/business_labels.dart';
import '../../../data/sidecar/sidecar_supervisor.dart';
import '../../investigation/view_models/investigation_view_model.dart';
import '../view_models/overview_view_model.dart';

/// 空间 2：态势（全局态势 · 情景推演 · 时空分析，零 Material）。
final class OverviewSpaceView extends ConsumerStatefulWidget {
  const OverviewSpaceView({this.initialTab = 0, super.key});

  final int initialTab;

  @override
  ConsumerState<OverviewSpaceView> createState() => _OverviewSpaceViewState();
}

final class _OverviewSpaceViewState extends ConsumerState<OverviewSpaceView> {
  late int _tab = widget.initialTab.clamp(0, 2);

  @override
  Widget build(BuildContext context) {
    final p = CbrPalette.of(context);
    final asyncData = ref.watch(overviewViewModelProvider);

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
                      '态势',
                      style: CbrType.headline1.copyWith(color: p.textPrimary),
                    ),
                    const SizedBox(height: CbrSpace.s1),
                    Text(
                      '系统就绪度、压力指数走势、历史情景与时空分析',
                      style: CbrType.label.copyWith(color: p.textSecondary),
                    ),
                  ],
                ),
              ),
              CbrSegmentedTabs(
                tabs: const ['全局态势', '情景推演', '时空分析'],
                selectedIndex: _tab,
                onSelect: (i) => setState(() => _tab = i),
              ),
              const SizedBox(width: CbrSpace.s3),
              shad.PrimaryButton(
                density: shad.ButtonDensity.compact,
                onPressed: () {
                  context.go(Routes.investigation);
                  ref
                      .read(investigationViewModelProvider.notifier)
                      .submit('基于最新实时数据，生成今日跨境金融压力态势简报与三方行动建议');
                },
                leading: const Icon(LucideIcons.sparkles, size: 14),
                child: const Text('生成今日态势简报'),
              ),
              const SizedBox(width: CbrSpace.s2),
              shad.OutlineButton(
                density: shad.ButtonDensity.compact,
                onPressed: () =>
                    ref.read(overviewViewModelProvider.notifier).refresh(),
                leading: const Icon(LucideIcons.refreshCw, size: 14),
                child: const Text('刷新'),
              ),
            ],
          ),
          const SizedBox(height: CbrSpace.s4),
          Expanded(
            child: switch (_tab) {
              0 => _GlobalOverviewTab(asyncData: asyncData),
              1 => const _ScenariosTab(),
              _ => _SpatialTab(asyncData: asyncData),
            },
          ),
        ],
      ),
    );
  }
}

final class _GlobalOverviewTab extends ConsumerWidget {
  const _GlobalOverviewTab({required this.asyncData});

  final AsyncValue<OverviewSnapshot> asyncData;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final hasKey = ref.watch(hasApiKeyProvider).asData?.value ?? false;
    final prefs = ref.watch(uiPrefsNotifierProvider);
    final kernelState =
        ref.watch(kernelStateProvider).asData?.value ?? SidecarState.idle;

    return asyncData.when(
      loading: () => const Column(
        children: [
          CbrSkeleton(height: 96),
          SizedBox(height: CbrSpace.s4),
          CbrSkeleton(height: 220),
        ],
      ),
      error: (err, _) => CbrErrorState(
        title: '态势数据读取失败',
        reason: '$err',
        nextStep: '请检查内核连接后点击刷新。',
        onRetry: () => ref.read(overviewViewModelProvider.notifier).refresh(),
      ),
      data: (data) {
        final p = CbrPalette.of(context);
        final latestCfsi = data.cfsi.isNotEmpty ? data.cfsi.last.value : null;
        final prevCfsi = data.cfsi.length >= 2
            ? data.cfsi[data.cfsi.length - 2].value
            : null;
        final delta = (latestCfsi != null && prevCfsi != null)
            ? latestCfsi - prevCfsi
            : null;

        return ListView(
          children: [
            if (!hasKey) ...[
              const CbrInlineBanner(
                tone: CbrStatusTone.warn,
                message: '尚未配置主模型密钥。历史结论与本地数据仍可浏览，但无法发起新的研判。',
              ),
              const SizedBox(height: CbrSpace.s3),
            ],
            if (prefs.dataMode?.synthetic ?? false) ...[
              const CbrInlineBanner(
                tone: CbrStatusTone.info,
                message: '当前为仿真演示数据模式，仅供演示与回归，不构成真实市场结论。',
              ),
              const SizedBox(height: CbrSpace.s3),
            ],
            Row(
              children: [
                Expanded(
                  child: CbrKpiCard(
                    title: '当前压力指数 (CFSI)',
                    value: latestCfsi == null
                        ? '—'
                        : latestCfsi.toStringAsFixed(1),
                    caption: delta == null
                        ? '暂无前值对比'
                        : '较上一交易日 ${delta >= 0 ? '+' : ''}${delta.toStringAsFixed(2)}',
                    level: latestCfsi == null
                        ? null
                        : (latestCfsi >= 75
                              ? CbrRiskLevel.high
                              : (latestCfsi >= 50
                                    ? CbrRiskLevel.medium
                                    : CbrRiskLevel.low)),
                  ),
                ),
                const SizedBox(width: CbrSpace.s4),
                Expanded(
                  child: CbrKpiCard(
                    title: '监测序列规模',
                    value: data.info == null
                        ? '不可达'
                        : '${data.info!.seriesCount}',
                    caption: data.info == null
                        ? '需启动内核后读取'
                        : '累计观测 ${data.info!.obsCount} 条',
                  ),
                ),
                const SizedBox(width: CbrSpace.s4),
                Expanded(
                  child: CbrKpiCard(
                    title: '实时来源健康',
                    value: data.health == null
                        ? '不可达'
                        : '${data.health!.length} 个来源',
                    caption: data.healthError ?? '多源实时采集在线',
                  ),
                ),
                const SizedBox(width: CbrSpace.s4),
                Expanded(
                  child: CbrKpiCard(
                    title: '内核与引擎状态',
                    value: kernelState.label,
                    caption: kernelState == SidecarState.ready ? '双引擎就绪' : '待启动',
                    level: kernelState == SidecarState.ready
                        ? CbrRiskLevel.low
                        : CbrRiskLevel.high,
                  ),
                ),
              ],
            ),
            const SizedBox(height: CbrSpace.s5),
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(
                  flex: 2,
                  child: data.cfsi.isNotEmpty
                      ? _CfsiAreaChartCard(cfsi: data.cfsi)
                      : CbrEmptyState(
                          icon: CbrIcons.chart,
                          title: '暂无 CFSI 历史序列',
                          description: '完成数据入库并计算 CFSI 后，此处将自动展示压力走势。',
                          primaryActionLabel: '前往数据与记忆',
                          onPrimaryAction: () => context.go(Routes.data),
                        ),
                ),
                const SizedBox(width: CbrSpace.s4),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      _DimensionsCard(dimensions: data.latestDimensions),
                      const SizedBox(height: CbrSpace.s4),
                      Container(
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
                            Text(
                              '实时来源健康速览',
                              style: CbrType.title.copyWith(
                                color: p.textPrimary,
                              ),
                            ),
                            const SizedBox(height: CbrSpace.s3),
                            if (data.health == null || data.health!.isEmpty)
                              Text(
                                '暂无来源状态数据',
                                style: CbrType.caption.copyWith(
                                  color: p.textTertiary,
                                ),
                              )
                            else
                              for (final h in data.health!.take(6))
                                Padding(
                                  padding: const EdgeInsets.only(bottom: 8),
                                  child: Row(
                                    children: [
                                      Expanded(
                                        child: Text(
                                          BusinessLabels.sourceName(h.sourceId),
                                          overflow: TextOverflow.ellipsis,
                                          style: CbrType.caption.copyWith(
                                            color: p.textPrimary,
                                          ),
                                        ),
                                      ),
                                      Text(
                                        '在线',
                                        style: CbrType.micro.copyWith(
                                          color: p.statusOf(CbrStatusTone.ok).ink,
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ],
        );
      },
    );
  }
}

final class _CfsiAreaChartCard extends StatelessWidget {
  const _CfsiAreaChartCard({required this.cfsi});

  final List<({String date, double value})> cfsi;

  @override
  Widget build(BuildContext context) {
    final p = CbrPalette.of(context);
    final accent = p.vizColor(1);
    final warnColor = p.statusOf(CbrStatusTone.warn).solid;

    return Container(
      padding: const EdgeInsets.all(CbrSpace.s5),
      decoration: BoxDecoration(
        color: p.surfaceBase,
        borderRadius: CbrRadius.lgAll,
        border: Border.all(color: p.borderDefault, width: CbrBorder.hairline),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Text(
                '跨境金融压力指数（近 ${cfsi.length} 个交易日）',
                style: CbrType.title.copyWith(color: p.textPrimary),
              ),
              const Spacer(),
              Text(
                '警戒线 75.0',
                style: CbrType.micro.copyWith(color: p.textTertiary),
              ),
            ],
          ),
          const SizedBox(height: CbrSpace.s4),
          SizedBox(
            height: 280,
            child: LineChart(
              LineChartData(
                minY: 0,
                maxY: 100,
                gridData: FlGridData(
                  show: true,
                  drawVerticalLine: false,
                  horizontalInterval: 25,
                  getDrawingHorizontalLine: (v) => FlLine(
                    color: p.borderSubtle,
                    strokeWidth: 1,
                  ),
                ),
                extraLinesData: ExtraLinesData(
                  horizontalLines: [
                    HorizontalLine(
                      y: 75,
                      color: warnColor.withValues(alpha: 0.6),
                      strokeWidth: 1,
                      dashArray: [6, 4],
                    ),
                  ],
                ),
                titlesData: FlTitlesData(
                  topTitles: const AxisTitles(
                    sideTitles: SideTitles(showTitles: false),
                  ),
                  rightTitles: const AxisTitles(
                    sideTitles: SideTitles(showTitles: false),
                  ),
                  leftTitles: AxisTitles(
                    sideTitles: SideTitles(
                      showTitles: true,
                      reservedSize: 34,
                      interval: 25,
                      getTitlesWidget: (v, _) => Text(
                        v.toInt().toString(),
                        style: CbrType.micro.copyWith(color: p.textTertiary),
                      ),
                    ),
                  ),
                  bottomTitles: AxisTitles(
                    sideTitles: SideTitles(
                      showTitles: true,
                      reservedSize: 22,
                      interval: (cfsi.length / 4).clamp(1, 30).toDouble(),
                      getTitlesWidget: (v, _) {
                        final idx = v.toInt();
                        if (idx < 0 || idx >= cfsi.length) {
                          return const SizedBox.shrink();
                        }
                        final d = cfsi[idx].date;
                        return Text(
                          d.length >= 10 ? d.substring(5, 10) : d,
                          style: CbrType.micro.copyWith(color: p.textTertiary),
                        );
                      },
                    ),
                  ),
                ),
                borderData: FlBorderData(show: false),
                lineTouchData: LineTouchData(
                  touchTooltipData: LineTouchTooltipData(
                    getTooltipColor: (_) => p.surfaceRaised,
                    getTooltipItems: (spots) => [
                      for (final s in spots)
                        LineTooltipItem(
                          '${cfsi[s.spotIndex].date}\nCFSI ${s.y.toStringAsFixed(2)}',
                          CbrType.caption.copyWith(color: p.textPrimary),
                        ),
                    ],
                  ),
                ),
                lineBarsData: [
                  LineChartBarData(
                    spots: [
                      for (var i = 0; i < cfsi.length; i++)
                        FlSpot(i.toDouble(), cfsi[i].value),
                    ],
                    isCurved: true,
                    curveSmoothness: 0.22,
                    color: accent,
                    barWidth: 2,
                    dotData: const FlDotData(show: false),
                    belowBarData: BarAreaData(
                      show: true,
                      gradient: LinearGradient(
                        begin: Alignment.topCenter,
                        end: Alignment.bottomCenter,
                        colors: [
                          accent.withValues(alpha: 0.28),
                          accent.withValues(alpha: 0.0),
                        ],
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

final class _DimensionsCard extends StatelessWidget {
  const _DimensionsCard({required this.dimensions});

  final Map<String, double> dimensions;

  static const _dimLabels = {
    'equity': '股票市场波动',
    'bond': '债券与利率压力',
    'fx': '汇率与离岸波动',
    'credit': '信用利差扩张',
    'cross_border': '跨境资金联动',
    'liquidity': '流动性紧张度',
  };

  @override
  Widget build(BuildContext context) {
    final p = CbrPalette.of(context);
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
          Text(
            '六维压力拆解',
            style: CbrType.title.copyWith(color: p.textPrimary),
          ),
          const SizedBox(height: CbrSpace.s3),
          if (dimensions.isEmpty)
            Text(
              '暂无分项维度明细，完成 CFSI 计算后将自动展示。',
              style: CbrType.caption.copyWith(color: p.textTertiary),
            )
          else
            for (final entry in dimensions.entries.take(6)) ...[
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Text(
                    _dimLabels[entry.key] ?? entry.key,
                    style: CbrType.caption.copyWith(color: p.textSecondary),
                  ),
                  Text(
                    entry.value.toStringAsFixed(1),
                    style: CbrType.caption.copyWith(color: p.textPrimary),
                  ),
                ],
              ),
              const SizedBox(height: 4),
              ClipRRect(
                borderRadius: CbrRadius.pillAll,
                child: SizedBox(
                  height: 5,
                  child: Stack(
                    children: [
                      ColoredBox(
                        color: p.surfaceInset,
                        child: const SizedBox.expand(),
                      ),
                      FractionallySizedBox(
                        widthFactor: (entry.value / 100).clamp(0.02, 1.0),
                        child: ColoredBox(
                          color: entry.value >= 75
                              ? p.statusOf(CbrStatusTone.danger).solid
                              : (entry.value >= 50
                                    ? p.statusOf(CbrStatusTone.warn).solid
                                    : p.vizColor(1)),
                          child: const SizedBox.expand(),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              const SizedBox(height: CbrSpace.s3),
            ],
        ],
      ),
    );
  }
}

final class _ScenariosTab extends ConsumerWidget {
  const _ScenariosTab();

  static const _scenarios = [
    (
      title: '2015 汇率汇改与跨境资本波动',
      desc: '离岸人民币利差走阔、北向资金短期流出与情绪共振窗口。',
      prompt: '结合当前 PIT 数据，对比 2015 汇改窗口的汇率压力与资本流动风险',
    ),
    (
      title: '2018 中美贸易摩擦冲击',
      desc: '风险溢价跳升、跨境融资条件收紧与权益市场波动放大。',
      prompt: '评估贸易摩擦情景下的跨境融资成本与系统性溢出风险',
    ),
    (
      title: '2020 全球流动性危机（美元荒）',
      desc: '全球避险情绪飙升、离岸美元流动性枯竭与股债双杀。',
      prompt: '推演全球流动性紧缩情景下的三主体协同应对策略',
    ),
    (
      title: '2022 美联储激进加息周期',
      desc: '中美利差倒挂加深、外债偿付压力与汇率贬值预期。',
      prompt: '分析高美债利率环境下的跨境资金外流与监管预警阈值',
    ),
    (
      title: '2023 硅谷银行与海外中小银行风波',
      desc: '局部金融脆弱性向跨境同业信用与风险偏好传导。',
      prompt: '检验海外银行业风险事件对国内跨境金融体系的传染路径',
    ),
  ];

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final p = CbrPalette.of(context);
    return ListView.separated(
      itemCount: _scenarios.length,
      separatorBuilder: (_, _) => const SizedBox(height: CbrSpace.s3),
      itemBuilder: (context, index) {
        final s = _scenarios[index];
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
                      s.title,
                      style: CbrType.title.copyWith(color: p.textPrimary),
                    ),
                    const SizedBox(height: CbrSpace.s1),
                    Text(
                      s.desc,
                      style: CbrType.body.copyWith(color: p.textSecondary),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: CbrSpace.s4),
              shad.OutlineButton(
                onPressed: () {
                  ref
                      .read(investigationViewModelProvider.notifier)
                      .submit(s.prompt);
                  context.go(Routes.investigation);
                },
                leading: const Icon(LucideIcons.play, size: 14),
                child: const Text('发起推演'),
              ),
            ],
          ),
        );
      },
    );
  }
}

final class _SpatialTab extends StatelessWidget {
  const _SpatialTab({required this.asyncData});

  final AsyncValue<OverviewSnapshot> asyncData;

  @override
  Widget build(BuildContext context) {
    return asyncData.when(
      loading: () => const CbrSkeleton(height: 200),
      error: (e, _) => CbrErrorState(
        title: '时空分析加载失败',
        reason: '$e',
        nextStep: '请检查内核连接后重试。',
      ),
      data: (data) {
        if (data.cfsi.isEmpty) {
          return const CbrEmptyState(
            icon: CbrIcons.chart,
            title: '时空状态与四视图类比待就绪',
            description: '需先在本地工作区入库真实 PIT 序列并完成 CFSI 计算，方可运行 HMM 状态识别与四视图类比。',
          );
        }
        return CbrChartCard(
          title: '时空压力分位序列（HMM 状态基线输入）',
          series: [
            CbrSeries(
              name: 'CFSI',
              points: [
                for (var i = 0; i < data.cfsi.length; i++)
                  (x: i.toDouble(), y: data.cfsi[i].value),
              ],
            ),
          ],
        );
      },
    );
  }
}
