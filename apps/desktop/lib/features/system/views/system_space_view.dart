import 'package:cbr_maw_design_system/cbr_maw_design_system.dart';
import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:shadcn_flutter/shadcn_flutter.dart' as shad;

import '../../../app/bootstrap.dart';
import '../../../app/preferences.dart';
import '../../../app/providers/core_providers.dart';
import '../../../app/providers/sidecar_providers.dart';
import '../../../app/routes.dart';
import '../../../app/widgets/llm_config_panel.dart';
import '../../../app/widgets/permission_config_card.dart';
import '../../../data/sidecar/sidecar_supervisor.dart';
import '../view_models/system_view_model.dart';

/// 空间 5：系统（设置与密钥 · 系统诊断 · 新手引导，零 Material）。
final class SystemSpaceView extends ConsumerStatefulWidget {
  const SystemSpaceView({this.initialTab = 0, super.key});

  final int initialTab;

  @override
  ConsumerState<SystemSpaceView> createState() => _SystemSpaceViewState();
}

final class _SystemSpaceViewState extends ConsumerState<SystemSpaceView> {
  late int _tab = widget.initialTab.clamp(0, 2);
  final _dsController = TextEditingController();
  final _jevController = TextEditingController();

  @override
  void dispose() {
    _dsController.dispose();
    _jevController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final p = CbrPalette.of(context);
    const navItems = <(String, IconData)>[
      ('AI 模型与引擎', LucideIcons.cpu),
      ('权限与记忆', LucideIcons.shield),
      ('外观与偏好', LucideIcons.palette),
      ('系统诊断', LucideIcons.activity),
      ('新手引导', LucideIcons.sparkles),
    ];

    return Row(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Container(
          width: 210,
          padding: const EdgeInsets.all(CbrSpace.s4),
          decoration: BoxDecoration(
            border: Border(
              right: BorderSide(
                color: p.borderSubtle,
                width: CbrBorder.hairline,
              ),
            ),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: CbrSpace.s2,
                  vertical: CbrSpace.s2,
                ),
                child: Text(
                  '系统设置',
                  style: CbrType.headline2.copyWith(color: p.textPrimary),
                ),
              ),
              const SizedBox(height: CbrSpace.s3),
              for (var i = 0; i < navItems.length; i++) ...[
                _SettingsNavItem(
                  label: navItems[i].$1,
                  icon: navItems[i].$2,
                  selected: _tab == i,
                  onTap: () => setState(() => _tab = i),
                ),
                const SizedBox(height: 4),
              ],
            ],
          ),
        ),
        Expanded(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(32),
            child: Center(
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 720),
                child: switch (_tab) {
                  0 => _AiEngineSettingsSection(
                    dsController: _dsController,
                    jevController: _jevController,
                  ),
                  1 => const _PermissionAndMemorySection(),
                  2 => const _AppearanceSection(),
                  3 => const _DiagnosticsTab(),
                  _ => const _OnboardingTab(),
                },
              ),
            ),
          ),
        ),
      ],
    );
  }
}

final class _SettingsNavItem extends StatefulWidget {
  const _SettingsNavItem({
    required this.label,
    required this.icon,
    required this.selected,
    required this.onTap,
  });

  final String label;
  final IconData icon;
  final bool selected;
  final VoidCallback onTap;

  @override
  State<_SettingsNavItem> createState() => _SettingsNavItemState();
}

final class _SettingsNavItemState extends State<_SettingsNavItem> {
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
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
          decoration: BoxDecoration(
            color: widget.selected
                ? p.surfaceHover
                : (_hovered
                      ? p.surfaceHover.withValues(alpha: 0.5)
                      : const Color(0x00000000)),
            borderRadius: CbrRadius.smAll,
          ),
          child: Row(
            children: [
              Icon(
                widget.icon,
                size: 15,
                color: widget.selected ? p.textPrimary : p.textSecondary,
              ),
              const SizedBox(width: CbrSpace.s2 + 2),
              Text(
                widget.label,
                style:
                    (widget.selected ? CbrType.labelStrong : CbrType.label)
                        .copyWith(
                          color: widget.selected
                              ? p.textPrimary
                              : p.textSecondary,
                        ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

final class _AiEngineSettingsSection extends ConsumerWidget {
  const _AiEngineSettingsSection({
    required this.dsController,
    required this.jevController,
  });

  final TextEditingController dsController;
  final TextEditingController jevController;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final vm = ref.watch(systemViewModelProvider);
    final p = CbrPalette.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (vm.message != null) ...[
          CbrInlineBanner(
            tone: CbrStatusTone.info,
            message: vm.message!,
          ),
          const SizedBox(height: CbrSpace.s4),
        ],
        _CardBlock(
          title: 'AI 模型与多角色引擎配置（本机加密保存）',
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              LlmConfigPanel(
                config: ref.watch(llmConfigNotifierProvider),
                keyController: dsController,
                keyPlaceholder: '当前：${vm.maskedDeepSeek}（输入新密钥可覆盖）',
                fallbackApiKey: () => ref
                    .read(secretStoreProvider)
                    .read(SecretSlot.deepseek.key),
                onConfigChanged: (cfg) => ref
                    .read(llmConfigNotifierProvider.notifier)
                    .updateAndSave(cfg),
              ),
              const SizedBox(height: CbrSpace.s4),
              Row(
                mainAxisAlignment: MainAxisAlignment.end,
                children: [
                  shad.PrimaryButton(
                    onPressed: vm.probing
                        ? null
                        : () => ref
                              .read(systemViewModelProvider.notifier)
                              .saveAndProbeDeepSeek(dsController.text),
                    child: Text(vm.probing ? '校验中…' : '保存密钥并校验连通性'),
                  ),
                ],
              ),
              const SizedBox(height: CbrSpace.s5),
              Text(
                '复核模型密钥（当前：${vm.maskedJev}）',
                style: CbrType.labelStrong.copyWith(color: p.textPrimary),
              ),
              const SizedBox(height: CbrSpace.s2),
              Row(
                children: [
                  Expanded(
                    child: shad.TextField(
                      controller: jevController,
                      obscureText: true,
                      placeholder: const Text('输入复核模型密钥（可选）'),
                    ),
                  ),
                  const SizedBox(width: CbrSpace.s2),
                  shad.OutlineButton(
                    onPressed: () => ref
                        .read(systemViewModelProvider.notifier)
                        .saveJev(jevController.text),
                    child: const Text('保存'),
                  ),
                ],
              ),
            ],
          ),
        ),
      ],
    );
  }
}

final class _PermissionAndMemorySection extends ConsumerWidget {
  const _PermissionAndMemorySection();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final prefs = ref.watch(uiPrefsNotifierProvider);
    final p = CbrPalette.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _CardBlock(
          title: '智能体工具授权策略',
          child: PermissionConfigCard(
            mode: prefs.permissionMode,
            customGroups: prefs.customPermissionGroups,
            onModeChanged: (m) =>
                ref.read(uiPrefsNotifierProvider.notifier).setPermissionMode(m),
            onCustomGroupsChanged: (g) => ref
                .read(uiPrefsNotifierProvider.notifier)
                .setCustomPermissionGroups(g),
          ),
        ),
        const SizedBox(height: CbrSpace.s5),
        _CardBlock(
          title: '全局研究记忆与隐私边界',
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                '全局研究记忆默认开启：系统会自动沉淀您的历史研判洞察与常用关注维度，全部加密保存在本机，仅在发起研判时将必要摘要发送给您配置的模型服务。',
                style: CbrType.body.copyWith(color: p.textSecondary),
              ),
            ],
          ),
        ),
      ],
    );
  }
}

final class _AppearanceSection extends ConsumerWidget {
  const _AppearanceSection();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final prefs = ref.watch(uiPrefsNotifierProvider);
    final paths = ref.watch(appPathsProvider);
    final p = CbrPalette.of(context);
    return _CardBlock(
      title: '外观、涨跌配色与本地路径',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Text('主题模式', style: CbrType.body.copyWith(color: p.textPrimary)),
              const Spacer(),
              CbrSegmentedTabs(
                tabs: const ['跟随系统', '浅色', '深色'],
                selectedIndex: switch (prefs.themeModeName) {
                  'light' => 1,
                  'dark' => 2,
                  _ => 0,
                },
                onSelect: (i) => ref
                    .read(uiPrefsNotifierProvider.notifier)
                    .setThemeMode(switch (i) {
                      1 => ThemeMode.light,
                      2 => ThemeMode.dark,
                      _ => ThemeMode.system,
                    }),
              ),
            ],
          ),
          const SizedBox(height: CbrSpace.s4),
          Row(
            children: [
              Text(
                '涨跌配色约定',
                style: CbrType.body.copyWith(color: p.textPrimary),
              ),
              const Spacer(),
              CbrSegmentedTabs(
                tabs: const ['中国（红涨绿跌）', '国际（绿涨红跌）', '单色'],
                selectedIndex: prefs.marketConvention.index,
                onSelect: (i) => ref
                    .read(uiPrefsNotifierProvider.notifier)
                    .setMarketColorConvention(CbrMarketConvention.values[i]),
              ),
            ],
          ),
          const SizedBox(height: CbrSpace.s4),
          Text(
            '本地工作区：${paths.workspacePath}',
            style: CbrType.caption.copyWith(color: p.textTertiary),
          ),
        ],
      ),
    );
  }
}

final class _DiagnosticsTab extends ConsumerWidget {
  const _DiagnosticsTab();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final p = CbrPalette.of(context);
    final kernelState =
        ref.watch(kernelStateProvider).asData?.value ?? SidecarState.idle;
    final paths = ref.watch(appPathsProvider);

    final items = [
      ('应用版本', '0.1.0'),
      ('契约版本', '1.0.0'),
      ('内核状态', kernelState.label),
      ('投递箱目录', paths.inboxDir),
      ('日志与配置目录', paths.userConfigDir),
    ];

    return ListView.separated(
      itemCount: items.length,
      separatorBuilder: (_, _) => const SizedBox(height: CbrSpace.s2),
      itemBuilder: (context, index) {
        final (k, v) = items[index];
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
              SizedBox(
                width: 140,
                child: Text(
                  k,
                  style: CbrType.labelStrong.copyWith(color: p.textSecondary),
                ),
              ),
              Expanded(
                child: Text(
                  v,
                  style: CbrType.code.copyWith(color: p.textPrimary),
                ),
              ),
              shad.IconButton.ghost(
                density: shad.ButtonDensity.compact,
                onPressed: () =>
                    Clipboard.setData(ClipboardData(text: '$k: $v')),
                icon: Icon(LucideIcons.copy, size: 14, color: p.textSecondary),
              ),
            ],
          ),
        );
      },
    );
  }
}

final class _OnboardingTab extends StatelessWidget {
  const _OnboardingTab();

  @override
  Widget build(BuildContext context) {
    return CbrEmptyState(
      icon: CbrIcons.info,
      title: '三步快速上手',
      description: '1. 配置 AI 模型密钥 · 2. 选择或拖入研究数据 · 3. 在研判工作台发起多方协同分析。',
      primaryActionLabel: '重新体验首次引导',
      onPrimaryAction: () => context.go(Routes.welcome),
    );
  }
}

final class _CardBlock extends StatelessWidget {
  const _CardBlock({required this.title, required this.child});

  final String title;
  final Widget child;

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
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(title, style: CbrType.title.copyWith(color: p.textPrimary)),
          const SizedBox(height: CbrSpace.s3),
          child,
        ],
      ),
    );
  }
}
