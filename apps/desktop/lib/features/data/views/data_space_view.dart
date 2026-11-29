import 'package:cbr_maw_design_system/cbr_maw_design_system.dart';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:shadcn_flutter/shadcn_flutter.dart' as shad;

import '../../../app/inbox_log.dart';
import '../../../app/providers/sidecar_providers.dart';
import '../../../core/business_labels.dart';
import '../view_models/data_space_view_model.dart';

/// 空间 4：数据与记忆（来源台账 · 数据卡 · 投递箱 · 三库记忆，零 Material）。
final class DataSpaceView extends ConsumerStatefulWidget {
  const DataSpaceView({this.initialTab = 0, super.key});

  final int initialTab;

  @override
  ConsumerState<DataSpaceView> createState() => _DataSpaceViewState();
}

final class _DataSpaceViewState extends ConsumerState<DataSpaceView> {
  late int _tab = widget.initialTab.clamp(0, 3);
  final _memoryQuery = TextEditingController();

  @override
  void dispose() {
    _memoryQuery.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final p = CbrPalette.of(context);
    final asyncData = ref.watch(dataSpaceViewModelProvider);
    final inbox = ref.watch(inboxLogProvider);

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
                      '数据与记忆',
                      style: CbrType.headline1.copyWith(color: p.textPrimary),
                    ),
                    const SizedBox(height: CbrSpace.s1),
                    Text(
                      '数据来源状态、指标说明、文件导入与研究记忆库',
                      style: CbrType.label.copyWith(color: p.textSecondary),
                    ),
                  ],
                ),
              ),
              CbrSegmentedTabs(
                tabs: const ['数据来源', '指标说明', '文件导入', '研究记忆'],
                selectedIndex: _tab,
                onSelect: (i) => setState(() => _tab = i),
              ),
              const SizedBox(width: CbrSpace.s3),
              shad.OutlineButton(
                density: shad.ButtonDensity.compact,
                onPressed: () =>
                    ref.read(dataSpaceViewModelProvider.notifier).refresh(),
                leading: const Icon(LucideIcons.refreshCw, size: 14),
                child: const Text('刷新'),
              ),
            ],
          ),
          const SizedBox(height: CbrSpace.s4),
          Expanded(
            child: switch (_tab) {
              0 => _SourcesTab(asyncData: asyncData),
              1 => _DataCardsTab(asyncData: asyncData),
              2 => _InboxTab(
                records: inbox.records,
                onPickFiles: () async {
                  final res = await FilePicker.pickFiles();
                  if (res.isEmpty) return;
                  final paths = res
                      .map((f) => f.path)
                      .whereType<String>()
                      .toList();
                  await ref
                      .read(dataSpaceViewModelProvider.notifier)
                      .ingestFiles(paths);
                },
              ),
              _ => _MemoryTab(
                asyncData: asyncData,
                controller: _memoryQuery,
                onSearch: (q) => ref
                    .read(dataSpaceViewModelProvider.notifier)
                    .searchMemory(q),
              ),
            },
          ),
        ],
      ),
    );
  }
}

final class _SourcesTab extends StatelessWidget {
  const _SourcesTab({required this.asyncData});

  final AsyncValue<DataSpaceSnapshot> asyncData;

  @override
  Widget build(BuildContext context) {
    final p = CbrPalette.of(context);
    return asyncData.when(
      loading: () => const CbrSkeleton(height: 180),
      error: (e, _) => CbrErrorState(
        title: '来源台账读取失败',
        reason: '$e',
        nextStep: '请检查采集器或内核状态。',
      ),
      data: (data) {
        if (data.sources.isEmpty) {
          return CbrEmptyState(
            icon: CbrIcons.database,
            title: '暂无来源台账',
            description: data.error ?? '采集器尚未返回来源清单。',
          );
        }
        return ListView.separated(
          itemCount: data.sources.length,
          separatorBuilder: (_, _) => const SizedBox(height: CbrSpace.s2),
          itemBuilder: (context, index) {
            final s = data.sources[index];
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
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          BusinessLabels.sourceName(s.id),
                          style: CbrType.bodyStrong.copyWith(
                            color: p.textPrimary,
                          ),
                        ),
                        Text(
                          BusinessLabels.sourceKind(s.modality),
                          style: CbrType.caption.copyWith(
                            color: p.textSecondary,
                          ),
                        ),
                      ],
                    ),
                  ),
                  CbrTag(
                    text: BusinessLabels.sourceKind(s.modality),
                    tone: CbrStatusTone.info,
                  ),
                ],
              ),
            );
          },
        );
      },
    );
  }
}

final class _DataCardsTab extends StatelessWidget {
  const _DataCardsTab({required this.asyncData});

  final AsyncValue<DataSpaceSnapshot> asyncData;

  @override
  Widget build(BuildContext context) {
    final p = CbrPalette.of(context);
    return asyncData.when(
      loading: () => const CbrSkeleton(height: 180),
      error: (e, _) =>
          CbrErrorState(title: '数据卡读取失败', reason: '$e', nextStep: '请检查内核连接。'),
      data: (data) {
        if (data.dataCards.isEmpty) {
          return const CbrEmptyState(
            icon: CbrIcons.database,
            title: '暂无数据卡',
            description: '工作区入库真实序列后，将在此展示每条序列的口径、单位与 PIT 时点评级。',
          );
        }
        return ListView.separated(
          itemCount: data.dataCards.length,
          separatorBuilder: (_, _) => const SizedBox(height: CbrSpace.s2),
          itemBuilder: (context, index) {
            final c = data.dataCards[index];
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
              child: Text(
                '${c.id} · ${c.modality}',
                style: CbrType.body.copyWith(color: p.textPrimary),
              ),
            );
          },
        );
      },
    );
  }
}

final class _InboxTab extends StatelessWidget {
  const _InboxTab({required this.records, required this.onPickFiles});

  final List<IngestRecord> records;
  final VoidCallback onPickFiles;

  @override
  Widget build(BuildContext context) {
    final p = CbrPalette.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            shad.PrimaryButton(
              onPressed: onPickFiles,
              leading: const Icon(LucideIcons.upload, size: 14),
              child: const Text('选择 CSV / Excel / ZIP 投递'),
            ),
            const SizedBox(width: CbrSpace.s3),
            Text(
              '也可直接将文件拖入应用窗口任意位置',
              style: CbrType.caption.copyWith(color: p.textSecondary),
            ),
          ],
        ),
        const SizedBox(height: CbrSpace.s4),
        Expanded(
          child: records.isEmpty
              ? CbrEmptyState(
                  icon: LucideIcons.upload,
                  title: '投递箱为空',
                  description: '拖入或选择数据文件后，将自动执行编码探测、脏行剔除与 PIT 时点入库。',
                )
              : ListView.separated(
                  itemCount: records.length,
                  separatorBuilder: (_, _) =>
                      const SizedBox(height: CbrSpace.s2),
                  itemBuilder: (context, index) {
                    final r = records[index];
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
                            text: r.status.label,
                            tone: r.status == IngestStatus.ingested
                                ? CbrStatusTone.ok
                                : CbrStatusTone.warn,
                          ),
                          const SizedBox(width: CbrSpace.s3),
                          Expanded(
                            child: Text(
                              '${r.fileName}${r.reason == null ? '' : ' · ${r.reason}'}',
                              style: CbrType.body.copyWith(
                                color: p.textPrimary,
                              ),
                            ),
                          ),
                        ],
                      ),
                    );
                  },
                ),
        ),
      ],
    );
  }
}

final class _MemoryTab extends StatelessWidget {
  const _MemoryTab({
    required this.asyncData,
    required this.controller,
    required this.onSearch,
  });

  final AsyncValue<DataSpaceSnapshot> asyncData;
  final TextEditingController controller;
  final ValueChanged<String> onSearch;

  @override
  Widget build(BuildContext context) {
    final p = CbrPalette.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Expanded(
              child: shad.TextField(
                controller: controller,
                placeholder: const Text('检索 MI / LLR / HLR 记忆库…'),
                onSubmitted: onSearch,
              ),
            ),
            const SizedBox(width: CbrSpace.s2),
            shad.PrimaryButton(
              onPressed: () => onSearch(controller.text),
              leading: const Icon(LucideIcons.search, size: 14),
              child: const Text('检索'),
            ),
          ],
        ),
        const SizedBox(height: CbrSpace.s4),
        Expanded(
          child: asyncData.when(
            loading: () => const CbrSkeleton(height: 160),
            error: (e, _) => CbrErrorState(
              title: '记忆库读取失败',
              reason: '$e',
              nextStep: '请检查内核状态。',
            ),
            data: (data) {
              if (data.memoryHits.isEmpty) {
                return CbrEmptyState(
                  icon: CbrIcons.database,
                  title: '三库记忆（MI / LLR / HLR）',
                  description: data.memoryStats.isEmpty
                      ? '输入关键词可检索历史浅层/深层反思记忆；MI 库当前尚未接线。'
                      : '当前统计：${data.memoryStats}',
                );
              }
              return ListView.separated(
                itemCount: data.memoryHits.length,
                separatorBuilder: (_, _) => const SizedBox(height: CbrSpace.s2),
                itemBuilder: (context, index) {
                  final hit = data.memoryHits[index];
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
                    child: Text(
                      '$hit',
                      style: CbrType.code.copyWith(color: p.textPrimary),
                    ),
                  );
                },
              );
            },
          ),
        ),
      ],
    );
  }
}
