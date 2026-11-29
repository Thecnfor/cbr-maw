import 'dart:async';

import 'package:cbr_maw_design_system/cbr_maw_design_system.dart';
import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:shadcn_flutter/shadcn_flutter.dart' as shad;

import '../../../agents/gate/permission_gate.dart';
import '../../../agents/run_events.dart';
import '../../../app/providers/agent_providers.dart';
import '../../../app/providers/core_providers.dart';
import '../../../app/providers/inspector_providers.dart';
import '../../../app/providers/sidecar_providers.dart';
import '../../../core/business_labels.dart';
import '../../../core/llm_presets.dart';
import '../../../genui/adapter/cbr_surface_view.dart';
import '../view_models/investigation_view_model.dart';

/// 研判工作台（ADR-012：空态居中提问台 → 研判态 R0–R5 脉搏 + genui A2UI 真实渲染
/// + 右侧 ResizablePanel 切换「实时活动流 / 证据检视器」）。
final class InvestigationView extends ConsumerStatefulWidget {
  const InvestigationView({super.key});

  @override
  ConsumerState<InvestigationView> createState() => _InvestigationViewState();
}

final class _InvestigationViewState extends ConsumerState<InvestigationView> {
  final _input = TextEditingController();
  bool _historyOpen = false;

  static const _quickPrompts = [
    '评估当前跨境金融压力与三方行动建议',
    '核查近期北向资金与离岸汇率联动风险',
    '基于最新市场数据生成监管与机构对照研判',
  ];

  @override
  void dispose() {
    _input.dispose();
    super.dispose();
  }

  void _send([String? preset]) {
    final text = preset ?? _input.text;
    if (text.trim().isEmpty) return;
    if (preset == null) _input.clear();
    ref.read(investigationViewModelProvider.notifier).submit(text);
  }

  @override
  Widget build(BuildContext context) {
    final vm = ref.watch(investigationViewModelProvider);
    final inspector = ref.watch(inspectorProvider);
    final hasKey = ref.watch(hasApiKeyProvider).asData?.value ?? false;
    final p = CbrPalette.of(context);

    return CbrLayoutBuilder(
      builder: (context, breakpoint, constraints) {
        final wide = breakpoint.index >= CbrBreakpoint.expanded.index;
        final mainCanvas = Column(
          children: [
            Container(
              padding: const EdgeInsets.symmetric(
                horizontal: CbrSpace.s4,
                vertical: CbrSpace.s2,
              ),
              decoration: BoxDecoration(
                border: Border(
                  bottom: BorderSide(
                    color: p.borderSubtle,
                    width: CbrBorder.hairline,
                  ),
                ),
              ),
              child: Row(
                children: [
                  shad.OutlineButton(
                    onPressed: () =>
                        setState(() => _historyOpen = !_historyOpen),
                    leading: Icon(
                      LucideIcons.history,
                      size: 14,
                      color: p.textSecondary,
                    ),
                    child: Text(_historyOpen ? '收起历史' : '对话历史'),
                  ),
                  const SizedBox(width: CbrSpace.s2),
                  shad.GhostButton(
                    onPressed: vm.isRunning
                        ? null
                        : () => ref
                              .read(investigationViewModelProvider.notifier)
                              .newSession(),
                    leading: Icon(
                      LucideIcons.plus,
                      size: 14,
                      color: p.textSecondary,
                    ),
                    child: const Text('新建研判'),
                  ),
                  const Spacer(),
                  if (wide)
                    shad.GhostButton(
                      onPressed: () =>
                          ref.read(inspectorProvider.notifier).toggleOpen(),
                      leading: Icon(
                        LucideIcons.panelRight,
                        size: 14,
                        color: p.textSecondary,
                      ),
                      child: Text(inspector.open ? '收起检视' : '活动与证据'),
                    ),
                ],
              ),
            ),
            if (vm.errorBanner != null)
              Padding(
                padding: const EdgeInsets.fromLTRB(
                  CbrSpace.s5,
                  CbrSpace.s3,
                  CbrSpace.s5,
                  0,
                ),
                child: CbrInlineBanner(
                  tone: CbrStatusTone.warn,
                  message: vm.errorBanner!,
                  actionLabel: '关闭',
                  onAction: () => ref
                      .read(investigationViewModelProvider.notifier)
                      .clearError(),
                ),
              ),
            Expanded(
              child: vm.turns.isEmpty
                  ? _EmptyLaunchpad(
                      hasKey: hasKey,
                      controller: _input,
                      prompts: _quickPrompts,
                      onSubmit: _send,
                    )
                  : _ActiveTurnsCanvas(turns: vm.turns),
            ),
            if (vm.turns.isNotEmpty)
              _ComposerBar(
                controller: _input,
                running: vm.isRunning,
                hasKey: hasKey,
                onSend: () => _send(),
                onStop: () =>
                    ref.read(investigationViewModelProvider.notifier).stop(),
                onToggleInspector: () =>
                    ref.read(inspectorProvider.notifier).toggleOpen(),
              ),
          ],
        );

        final double inspectorWidth = wide && inspector.open
            ? (constraints.maxWidth * 0.28).clamp(300.0, 420.0)
            : 0.0;

        return Row(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            AnimatedContainer(
              duration: CbrMotion.fast,
              curve: Curves.easeOutCubic,
              width: _historyOpen ? 236 : 0,
              clipBehavior: Clip.antiAlias,
              decoration: BoxDecoration(
                color: p.surfaceBase,
                border: Border(
                  right: BorderSide(
                    color: _historyOpen
                        ? p.borderSubtle
                        : const Color(0x00000000),
                    width: CbrBorder.hairline,
                  ),
                ),
              ),
              child: _historyOpen
                  ? _HistorySidebar(
                      sessions: vm.sessions,
                      activeId: vm.activeSession?.id,
                      onNew: () => ref
                          .read(investigationViewModelProvider.notifier)
                          .newSession(),
                      onSelect: (id) => ref
                          .read(investigationViewModelProvider.notifier)
                          .selectSession(id),
                      onDelete: (id) => ref
                          .read(investigationViewModelProvider.notifier)
                          .deleteSession(id),
                    )
                  : const SizedBox.shrink(),
            ),
            Expanded(child: mainCanvas),
            AnimatedContainer(
              duration: CbrMotion.fast,
              curve: Curves.easeOutCubic,
              width: inspectorWidth,
              clipBehavior: Clip.antiAlias,
              decoration: BoxDecoration(
                color: p.surfaceBase,
                border: Border(
                  left: BorderSide(
                    color: inspectorWidth > 0
                        ? p.borderSubtle
                        : const Color(0x00000000),
                    width: CbrBorder.hairline,
                  ),
                ),
              ),
              child: inspectorWidth > 0
                  ? _RightInspector(turn: vm.latestTurn, inspector: inspector)
                  : const SizedBox.shrink(),
            ),
          ],
        );
      },
    );
  }
}

final class _EmptyLaunchpad extends StatelessWidget {
  const _EmptyLaunchpad({
    required this.hasKey,
    required this.controller,
    required this.prompts,
    required this.onSubmit,
  });

  final bool hasKey;
  final TextEditingController controller;
  final List<String> prompts;
  final ValueChanged<String?> onSubmit;

  @override
  Widget build(BuildContext context) {
    final p = CbrPalette.of(context);
    return Center(
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 680),
        child: Padding(
          padding: const EdgeInsets.all(CbrSpace.s6),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                '跨境风险协同研判',
                style: CbrType.headline1.copyWith(color: p.textPrimary),
                textAlign: TextAlign.center,
              ),
              const SizedBox(height: CbrSpace.s2),
              Text(
                '结合历史时点数据与多方视角交叉复核，每条结论都附带可查证的数据依据。',
                style: CbrType.body.copyWith(color: p.textSecondary),
                textAlign: TextAlign.center,
              ),
              const SizedBox(height: CbrSpace.s6),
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
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    CallbackShortcuts(
                      bindings: {
                        const SingleActivator(
                          LogicalKeyboardKey.enter,
                          control: true,
                        ): () =>
                            onSubmit(null),
                      },
                      child: shad.TextArea(
                        controller: controller,
                        placeholder: const Text('输入研判问题（Ctrl+Enter 发送）…'),
                        initialHeight: 88,
                      ),
                    ),
                    const SizedBox(height: CbrSpace.s3),
                    Row(
                      children: [
                        Text(
                          hasKey ? '主模型已就绪' : '未配置密钥（仅可浏览）',
                          style: CbrType.caption.copyWith(
                            color: hasKey
                                ? p.statusOf(CbrStatusTone.ok).ink
                                : p.statusOf(CbrStatusTone.warn).ink,
                          ),
                        ),
                        const Spacer(),
                        shad.PrimaryButton(
                          onPressed: () => onSubmit(null),
                          leading: const Icon(LucideIcons.send, size: 14),
                          child: const Text('发起研判'),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
              const SizedBox(height: CbrSpace.s5),
              Wrap(
                alignment: WrapAlignment.center,
                spacing: CbrSpace.s2,
                runSpacing: CbrSpace.s2,
                children: [
                  for (final prompt in prompts)
                    _QuickPromptChip(
                      label: prompt,
                      onTap: () => onSubmit(prompt),
                    ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}

final class _QuickPromptChip extends StatefulWidget {
  const _QuickPromptChip({required this.label, required this.onTap});

  final String label;
  final VoidCallback onTap;

  @override
  State<_QuickPromptChip> createState() => _QuickPromptChipState();
}

final class _QuickPromptChipState extends State<_QuickPromptChip> {
  bool _hovered = false;

  @override
  Widget build(BuildContext context) {
    final p = CbrPalette.of(context);
    return MouseRegion(
      cursor: SystemMouseCursors.click,
      onEnter: (_) => setState(() => _hovered = true),
      onExit: (_) => setState(() => _hovered = false),
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: widget.onTap,
        child: AnimatedContainer(
          duration: CbrMotion.fast,
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
          decoration: BoxDecoration(
            color: _hovered ? p.surfaceHover : p.surfaceBase,
            borderRadius: CbrRadius.pillAll,
            border: Border.all(
              color: _hovered ? p.borderStrong : p.borderDefault,
              width: CbrBorder.hairline,
            ),
          ),
          child: Text(
            widget.label,
            style: CbrType.caption.copyWith(
              color: _hovered ? p.textPrimary : p.textSecondary,
            ),
          ),
        ),
      ),
    );
  }
}

final class _ActiveTurnsCanvas extends ConsumerStatefulWidget {
  const _ActiveTurnsCanvas({required this.turns});

  final List<InvestigationTurn> turns;

  @override
  ConsumerState<_ActiveTurnsCanvas> createState() => _ActiveTurnsCanvasState();
}

final class _ActiveTurnsCanvasState extends ConsumerState<_ActiveTurnsCanvas> {
  final _scroll = ScrollController();
  bool _userScrolledUp = false;

  @override
  void initState() {
    super.initState();
    _scroll.addListener(_onScroll);
  }

  void _onScroll() {
    if (!_scroll.hasClients) return;
    final max = _scroll.position.maxScrollExtent;
    final current = _scroll.offset;
    _userScrolledUp = (max - current) > 120;
  }

  @override
  void didUpdateWidget(covariant _ActiveTurnsCanvas oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!_userScrolledUp && _scroll.hasClients) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted || !_scroll.hasClients) return;
        _scroll.animateTo(
          _scroll.position.maxScrollExtent,
          duration: const Duration(milliseconds: 220),
          curve: Curves.easeOutCubic,
        );
      });
    }
  }

  @override
  void dispose() {
    _scroll.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final p = CbrPalette.of(context);
    final bridge = ref.watch(surfaceBridgeProvider);
    final turns = widget.turns;

    return ListView.separated(
      controller: _scroll,
      padding: const EdgeInsets.all(CbrSpace.s5),
      itemCount: turns.length,
      separatorBuilder: (_, _) => const SizedBox(height: CbrSpace.s5),
      itemBuilder: (context, index) {
        final turn = turns[index];
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Align(
              alignment: Alignment.centerRight,
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 640),
                child: Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: CbrSpace.s4,
                    vertical: CbrSpace.s3,
                  ),
                  decoration: BoxDecoration(
                    color: p.surfaceRaised,
                    borderRadius: const BorderRadius.only(
                      topLeft: Radius.circular(16),
                      topRight: Radius.circular(16),
                      bottomLeft: Radius.circular(16),
                      bottomRight: Radius.circular(4),
                    ),
                    border: Border.all(
                      color: p.borderDefault,
                      width: CbrBorder.hairline,
                    ),
                  ),
                  child: Text(
                    turn.question,
                    style: CbrType.body.copyWith(color: p.textPrimary),
                  ),
                ),
              ),
            ),
            const SizedBox(height: CbrSpace.s4),
            CbrPulseBar(
              activeStage: turn.running ? turn.activeStage : -1,
              completedStages: turn.completedStages,
              interrupted: turn.interrupted,
              degraded: turn.summary?.partial ?? false,
            ),
            const SizedBox(height: CbrSpace.s3),
            _ThinkingProcessCard(turn: turn),
            if (turn.failure != null) ...[
              const SizedBox(height: CbrSpace.s3),
              CbrErrorState(
                title: '研判未完成',
                reason: turn.failure!,
                nextStep: '请检查密钥配置或内核状态后重试。',
              ),
            ] else if (turn.summary != null) ...[
              const SizedBox(height: CbrSpace.s3),
              CbrSurfaceView(bridge: bridge, surfaceId: turn.surfaceId),
            ],
          ],
        );
      },
    );
  }
}

final class _ComposerBar extends ConsumerWidget {
  const _ComposerBar({
    required this.controller,
    required this.running,
    required this.hasKey,
    required this.onSend,
    required this.onStop,
    required this.onToggleInspector,
  });

  final TextEditingController controller;
  final bool running;
  final bool hasKey;
  final VoidCallback onSend;
  final VoidCallback onStop;
  final VoidCallback onToggleInspector;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final p = CbrPalette.of(context);
    final prefs = ref.watch(uiPrefsNotifierProvider);
    final llmCfg = ref.watch(llmConfigNotifierProvider);

    return Padding(
      padding: const EdgeInsets.fromLTRB(
        CbrSpace.s5,
        CbrSpace.s2,
        CbrSpace.s5,
        CbrSpace.s4,
      ),
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 860),
          child: Container(
            padding: const EdgeInsets.fromLTRB(
              CbrSpace.s4,
              CbrSpace.s3,
              CbrSpace.s3,
              CbrSpace.s3,
            ),
            decoration: BoxDecoration(
              color: p.surfaceRaised,
              borderRadius: BorderRadius.circular(16),
              border: Border.all(
                color: p.borderDefault,
                width: CbrBorder.hairline,
              ),
              boxShadow: const [
                BoxShadow(
                  color: Color(0x33000000),
                  blurRadius: 20,
                  offset: Offset(0, 8),
                ),
              ],
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                shad.TextField(
                  controller: controller,
                  padding: const EdgeInsets.symmetric(
                    horizontal: 12,
                    vertical: 10,
                  ),
                  placeholder: Text(
                    hasKey ? '继续追问、切换视角或指定历史时点…' : '未配置密钥，仅可浏览',
                  ),
                  onSubmitted: (_) => onSend(),
                ),
                const SizedBox(height: CbrSpace.s3),
                Row(
                  children: [
                    SizedBox(
                      width: 156,
                      child: shad.Select<PermissionMode>(
                        value: prefs.permissionMode,
                        onChanged: (m) {
                          if (m != null) {
                            ref
                                .read(uiPrefsNotifierProvider.notifier)
                                .setPermissionMode(m);
                          }
                        },
                        itemBuilder: (context, item) => Text(
                          '授权：${item.label}',
                          overflow: TextOverflow.ellipsis,
                          style: CbrType.caption.copyWith(color: p.textSecondary),
                        ),
                        popup: shad.SelectPopup(
                          items: shad.SelectItemList(
                            children: [
                              for (final m in PermissionMode.values)
                                shad.SelectItemButton(
                                  value: m,
                                  child: Text(m.label),
                                ),
                            ],
                          ),
                        ).call,
                      ),
                    ),
                    const SizedBox(width: CbrSpace.s2),
                    SizedBox(
                      width: 220,
                      child: () {
                        final preset = kLlmPresets.firstWhere(
                          (e) =>
                              e.protocol == llmCfg.protocol &&
                              !e.isCustom &&
                              e.baseUrl ==
                                  llmCfg.baseUrl.trim().replaceAll(
                                    RegExp(r'/+$'),
                                    '',
                                  ),
                          orElse: () => kLlmPresets.firstWhere(
                            (e) => e.protocol == llmCfg.protocol && e.isCustom,
                          ),
                        );
                        final models = <String>{
                          if (llmCfg.model.trim().isNotEmpty) llmCfg.model.trim(),
                          ...preset.curatedModels,
                        }.toList();
                        return shad.Select<String>(
                          value: models.contains(llmCfg.model)
                              ? llmCfg.model
                              : models.first,
                          onChanged: (v) {
                            if (v != null) {
                              ref
                                  .read(llmConfigNotifierProvider.notifier)
                                  .updateAndSave(llmCfg.copyWith(model: v));
                            }
                          },
                          itemBuilder: (context, item) => Text(
                            item,
                            overflow: TextOverflow.ellipsis,
                            style: CbrType.caption.copyWith(
                              color: p.textSecondary,
                            ),
                          ),
                          popup: shad.SelectPopup(
                            items: shad.SelectItemList(
                              children: [
                                for (final m in models)
                                  shad.SelectItemButton(
                                    value: m,
                                    child: Text(m),
                                  ),
                              ],
                            ),
                          ).call,
                        );
                      }(),
                    ),
                    const Spacer(),
                    shad.IconButton.ghost(
                      onPressed: onToggleInspector,
                      icon: Icon(
                        LucideIcons.panelRight,
                        size: 16,
                        color: p.textSecondary,
                      ),
                    ),
                    const SizedBox(width: CbrSpace.s2),
                    if (running)
                      shad.OutlineButton(
                        onPressed: onStop,
                        leading: const Icon(LucideIcons.square, size: 13),
                        child: const Text('停止'),
                      )
                    else
                      shad.PrimaryButton(
                        onPressed: onSend,
                        leading: const Icon(LucideIcons.send, size: 13),
                        child: const Text('发送'),
                      ),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

final class _RightInspector extends ConsumerWidget {
  const _RightInspector({required this.turn, required this.inspector});

  final InvestigationTurn? turn;
  final InspectorState inspector;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final p = CbrPalette.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.all(CbrSpace.s3),
          child: Row(
            children: [
              CbrSegmentedTabs(
                tabs: const ['实时活动流', '证据检视'],
                selectedIndex: inspector.tab == InspectorTab.trace ? 0 : 1,
                onSelect: (i) => ref
                    .read(inspectorProvider.notifier)
                    .selectTab(
                      i == 0 ? InspectorTab.trace : InspectorTab.evidence,
                    ),
              ),
              const Spacer(),
              shad.IconButton.ghost(
                density: shad.ButtonDensity.compact,
                onPressed: () => ref.read(inspectorProvider.notifier).close(),
                icon: Icon(LucideIcons.x, size: 14, color: p.textSecondary),
              ),
            ],
          ),
        ),
        Container(height: CbrBorder.hairline, color: p.borderSubtle),
        Expanded(
          child: inspector.tab == InspectorTab.trace
              ? _TraceList(events: turn?.events ?? const [])
              : _EvidenceInspectorPane(
                  selectedId: inspector.selectedEvidenceId,
                ),
        ),
      ],
    );
  }
}

final class _TraceList extends StatefulWidget {
  const _TraceList({required this.events});

  final List<RunEvent> events;

  @override
  State<_TraceList> createState() => _TraceListState();
}

final class _TraceListState extends State<_TraceList> {
  final _scroll = ScrollController();
  bool _userScrolledUp = false;

  @override
  void initState() {
    super.initState();
    _scroll.addListener(_onScroll);
  }

  void _onScroll() {
    if (!_scroll.hasClients) return;
    _userScrolledUp =
        (_scroll.position.maxScrollExtent - _scroll.offset) > 80;
  }

  @override
  void didUpdateWidget(covariant _TraceList oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.events.length != oldWidget.events.length &&
        !_userScrolledUp &&
        _scroll.hasClients) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted || !_scroll.hasClients) return;
        _scroll.animateTo(
          _scroll.position.maxScrollExtent,
          duration: const Duration(milliseconds: 200),
          curve: Curves.easeOutCubic,
        );
      });
    }
  }

  @override
  void dispose() {
    _scroll.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final p = CbrPalette.of(context);
    final events = widget.events;
    if (events.isEmpty) {
      return Center(
        child: Text(
          '尚无活动记录',
          style: CbrType.label.copyWith(color: p.textTertiary),
        ),
      );
    }
    return ListView.separated(
      controller: _scroll,
      padding: const EdgeInsets.all(CbrSpace.s3),
      itemCount: events.length,
      separatorBuilder: (_, _) => const SizedBox(height: CbrSpace.s2),
      itemBuilder: (context, index) {
        final e = events[index];
        final label = switch (e) {
          RunStarted() => '研判启动',
          AgentActivity(:final agentRole, :final action) =>
            '${BusinessLabels.roleName(agentRole)} · ${BusinessLabels.activityAction(action)}',
          ToolInvoked(:final tool, :final denied) =>
            denied
                ? '已拦截：${BusinessLabels.toolName(tool)}'
                : '已调用：${BusinessLabels.toolName(tool)}',
          ClaimProduced(:final text) => '形成观点：$text',
          ConflictFound(:final category) =>
            '发现分歧：${BusinessLabels.conflictCategory(category)}',
          RunFailed(:final message) => '研判中断：$message',
          RunFinished() => '研判完成',
        };
        return Container(
          padding: const EdgeInsets.all(CbrSpace.s2 + 2),
          decoration: BoxDecoration(
            color: p.surfaceInset,
            borderRadius: CbrRadius.smAll,
          ),
          child: Text(
            label,
            style: CbrType.caption.copyWith(color: p.textPrimary),
          ),
        );
      },
    );
  }
}

final class _EvidenceInspectorPane extends ConsumerWidget {
  const _EvidenceInspectorPane({required this.selectedId});

  final String? selectedId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final p = CbrPalette.of(context);
    final map = ref.watch(toolEvidenceProvider);
    final ev = selectedId != null ? map[selectedId] : map.values.lastOrNull;

    if (ev == null) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(CbrSpace.s4),
          child: Text(
            '暂无工具证据；发起研判后可在此检视证据原文、版本与三级哈希。',
            style: CbrType.label.copyWith(color: p.textTertiary),
            textAlign: TextAlign.center,
          ),
        ),
      );
    }

    return ListView(
      padding: const EdgeInsets.all(CbrSpace.s4),
      children: [
        Text(
          BusinessLabels.sanitizeText(
            ev.title ?? BusinessLabels.toolName(ev.tool),
          ),
          style: CbrType.title.copyWith(color: p.textPrimary),
        ),
        const SizedBox(height: CbrSpace.s2),
        Text(
          BusinessLabels.toolName(ev.tool),
          style: CbrType.caption.copyWith(color: p.textSecondary),
        ),
        if (ev.summary != null && ev.summary!.isNotEmpty) ...[
          const SizedBox(height: CbrSpace.s3),
          Text(
            BusinessLabels.sanitizeText(ev.summary!),
            style: CbrType.body.copyWith(color: p.textPrimary),
          ),
        ],
        const SizedBox(height: CbrSpace.s5),
        _TechTraceDisclosure(
          toolVersion: '${ev.tool} v${ev.version}',
          evidenceId: ev.evidenceId,
          inputsHash: ev.inputsHash,
          hash: ev.hash,
          hashRowBuilder: _hashRow,
        ),
      ],
    );
  }

  Widget _hashRow(CbrPalette p, String label, String value) => Padding(
    padding: const EdgeInsets.only(bottom: CbrSpace.s2),
    child: Row(
      children: [
        SizedBox(
          width: 88,
          child: Text(
            label,
            style: CbrType.caption.copyWith(color: p.textTertiary),
          ),
        ),
        Expanded(
          child: Text(
            value,
            overflow: TextOverflow.ellipsis,
            style: CbrType.code.copyWith(color: p.textSecondary),
          ),
        ),
        shad.IconButton.ghost(
          density: shad.ButtonDensity.compact,
          onPressed: () => Clipboard.setData(ClipboardData(text: value)),
          icon: Icon(LucideIcons.copy, size: 12, color: p.textSecondary),
        ),
      ],
    ),
  );
}

final class _TechTraceDisclosure extends StatefulWidget {
  const _TechTraceDisclosure({
    required this.toolVersion,
    required this.evidenceId,
    required this.inputsHash,
    required this.hash,
    required this.hashRowBuilder,
  });

  final String toolVersion;
  final String evidenceId;
  final String inputsHash;
  final String hash;
  final Widget Function(CbrPalette p, String label, String value)
  hashRowBuilder;

  @override
  State<_TechTraceDisclosure> createState() => _TechTraceDisclosureState();
}

final class _TechTraceDisclosureState extends State<_TechTraceDisclosure> {
  bool _open = false;

  @override
  Widget build(BuildContext context) {
    final p = CbrPalette.of(context);
    return Container(
      decoration: BoxDecoration(
        color: p.surfaceInset,
        borderRadius: CbrRadius.mdAll,
        border: Border.all(color: p.borderSubtle, width: CbrBorder.hairline),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          MouseRegion(
            cursor: SystemMouseCursors.click,
            child: GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: () => setState(() => _open = !_open),
              child: Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: CbrSpace.s3,
                  vertical: CbrSpace.s2 + 2,
                ),
                child: Row(
                  children: [
                    Icon(
                      _open
                          ? LucideIcons.chevronDown
                          : LucideIcons.chevronRight,
                      size: 14,
                      color: p.textTertiary,
                    ),
                    const SizedBox(width: CbrSpace.s2),
                    Text(
                      '查看技术溯源',
                      style: CbrType.caption.copyWith(color: p.textSecondary),
                    ),
                  ],
                ),
              ),
            ),
          ),
          if (_open)
            Padding(
              padding: const EdgeInsets.fromLTRB(
                CbrSpace.s3,
                0,
                CbrSpace.s3,
                CbrSpace.s3,
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  widget.hashRowBuilder(p, '计算模块', widget.toolVersion),
                  widget.hashRowBuilder(p, '证据编号', widget.evidenceId),
                  widget.hashRowBuilder(p, '输入摘要', widget.inputsHash),
                  widget.hashRowBuilder(p, '结果校验', widget.hash),
                ],
              ),
            ),
        ],
      ),
    );
  }
}

final class _ThinkingProcessCard extends StatefulWidget {
  const _ThinkingProcessCard({required this.turn});

  final InvestigationTurn turn;

  @override
  State<_ThinkingProcessCard> createState() => _ThinkingProcessCardState();
}

final class _ThinkingProcessCardState extends State<_ThinkingProcessCard> {
  bool? _manualExpanded;
  Timer? _ticker;

  @override
  void initState() {
    super.initState();
    if (widget.turn.running) {
      _startTicker();
    }
  }

  @override
  void didUpdateWidget(covariant _ThinkingProcessCard oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.turn.running && _ticker == null) {
      _startTicker();
    } else if (!widget.turn.running && _ticker != null) {
      _ticker?.cancel();
      _ticker = null;
    }
  }

  void _startTicker() {
    _ticker = Timer.periodic(const Duration(milliseconds: 250), (_) {
      if (mounted) setState(() {});
    });
  }

  @override
  void dispose() {
    _ticker?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final p = CbrPalette.of(context);
    final turn = widget.turn;
    final expanded = _manualExpanded ?? turn.running;
    final end = turn.completedAt ?? DateTime.now();
    final elapsedSec =
        (end.difference(turn.startedAt).inMilliseconds / 1000.0).toStringAsFixed(1);

    final tools = turn.events.whereType<ToolInvoked>().toList();
    final activeRoleLabel = turn.activeRole != null
        ? BusinessLabels.roleName(turn.activeRole!)
        : '多方智能体';

    return Container(
      decoration: BoxDecoration(
        color: p.surfaceInset,
        borderRadius: CbrRadius.mdAll,
        border: Border.all(color: p.borderSubtle, width: CbrBorder.hairline),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          MouseRegion(
            cursor: SystemMouseCursors.click,
            child: GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: () => setState(() => _manualExpanded = !expanded),
              child: Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: CbrSpace.s3,
                  vertical: CbrSpace.s2 + 2,
                ),
                child: Row(
                  children: [
                    Container(
                      width: 7,
                      height: 7,
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        color: turn.running
                            ? p.statusOf(CbrStatusTone.info).solid
                            : (turn.failure != null
                                  ? p.statusOf(CbrStatusTone.danger).solid
                                  : p.statusOf(CbrStatusTone.ok).solid),
                      ),
                    ),
                    const SizedBox(width: CbrSpace.s2),
                    Expanded(
                      child: Text(
                        turn.running
                            ? '正在深度思考 · $activeRoleLabel · ${elapsedSec}s'
                            : '已完成多方推演 · 耗时 ${elapsedSec}s',
                        style: CbrType.caption.copyWith(color: p.textPrimary),
                      ),
                    ),
                    Icon(
                      expanded
                          ? LucideIcons.chevronDown
                          : LucideIcons.chevronRight,
                      size: 14,
                      color: p.textTertiary,
                    ),
                  ],
                ),
              ),
            ),
          ),
          if (expanded) ...[
            Container(height: CbrBorder.hairline, color: p.borderSubtle),
            Padding(
              padding: const EdgeInsets.all(CbrSpace.s3),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (tools.isNotEmpty) ...[
                    Wrap(
                      spacing: CbrSpace.s1 + 2,
                      runSpacing: CbrSpace.s1 + 2,
                      children: [
                        for (final t in tools)
                          Container(
                            padding: const EdgeInsets.symmetric(
                              horizontal: 8,
                              vertical: 3,
                            ),
                            decoration: BoxDecoration(
                              color: p.surfaceBase,
                              borderRadius: CbrRadius.pillAll,
                              border: Border.all(
                                color: p.borderSubtle,
                                width: CbrBorder.hairline,
                              ),
                            ),
                            child: Text(
                              '${t.denied ? '✕' : '✓'} ${BusinessLabels.toolName(t.tool)}',
                              style: CbrType.micro.copyWith(
                                color: t.denied
                                    ? p.statusOf(CbrStatusTone.danger).ink
                                    : p.textSecondary,
                              ),
                            ),
                          ),
                      ],
                    ),
                    const SizedBox(height: CbrSpace.s3),
                  ],
                  if (turn.roleThoughts.isEmpty)
                    Text(
                      turn.running
                          ? '正在汇集实时市场数据并调度三方视角思考… ▌'
                          : '本次推演未返回中间思维链文本。',
                      style: CbrType.caption.copyWith(color: p.textTertiary),
                    )
                  else
                    for (final entry in turn.roleThoughts.entries) ...[
                      Text(
                        BusinessLabels.roleName(entry.key),
                        style: CbrType.caption.copyWith(
                          color: p.textSecondary,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        turn.running && entry.key == turn.activeRole
                            ? '${entry.value} ▌'
                            : entry.value,
                        style: CbrType.caption.copyWith(
                          color: p.textTertiary,
                          height: 1.55,
                        ),
                      ),
                      const SizedBox(height: CbrSpace.s3),
                    ],
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }
}

final class _HistorySidebar extends StatelessWidget {
  const _HistorySidebar({
    required this.sessions,
    required this.activeId,
    required this.onNew,
    required this.onSelect,
    required this.onDelete,
  });

  final List<InvestigationSession> sessions;
  final String? activeId;
  final VoidCallback onNew;
  final ValueChanged<String> onSelect;
  final ValueChanged<String> onDelete;

  @override
  Widget build(BuildContext context) {
    final p = CbrPalette.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.all(CbrSpace.s3),
          child: shad.OutlineButton(
            density: shad.ButtonDensity.compact,
            onPressed: onNew,
            leading: const Icon(LucideIcons.plus, size: 13),
            child: const Text('新建研判对话'),
          ),
        ),
        Container(height: CbrBorder.hairline, color: p.borderSubtle),
        Expanded(
          child: ListView.separated(
            padding: const EdgeInsets.all(CbrSpace.s2),
            itemCount: sessions.length,
            separatorBuilder: (_, _) => const SizedBox(height: 2),
            itemBuilder: (context, index) {
              final s = sessions[index];
              final selected = s.id == activeId;
              return MouseRegion(
                cursor: SystemMouseCursors.click,
                child: GestureDetector(
                  behavior: HitTestBehavior.opaque,
                  onTap: () => onSelect(s.id),
                  child: AnimatedContainer(
                    duration: CbrMotion.fast,
                    padding: const EdgeInsets.symmetric(
                      horizontal: CbrSpace.s2 + 2,
                      vertical: CbrSpace.s2,
                    ),
                    decoration: BoxDecoration(
                      color: selected
                          ? p.surfaceHover
                          : const Color(0x00000000),
                      borderRadius: CbrRadius.smAll,
                    ),
                    child: Row(
                      children: [
                        Icon(
                          LucideIcons.messageSquare,
                          size: 13,
                          color: selected ? p.textPrimary : p.textTertiary,
                        ),
                        const SizedBox(width: CbrSpace.s2),
                        Expanded(
                          child: Text(
                            s.title,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: CbrType.caption.copyWith(
                              color: selected ? p.textPrimary : p.textSecondary,
                            ),
                          ),
                        ),
                        if (sessions.length > 1)
                          GestureDetector(
                            onTap: () => onDelete(s.id),
                            child: Icon(
                              LucideIcons.x,
                              size: 12,
                              color: p.textTertiary,
                            ),
                          ),
                      ],
                    ),
                  ),
                ),
              );
            },
          ),
        ),
      ],
    );
  }
}
