import 'package:cbr_maw_design_system/cbr_maw_design_system.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:shadcn_flutter/shadcn_flutter.dart' as shad;

import '../providers/core_providers.dart';
import '../providers/sidecar_providers.dart';
import '../routes.dart';
import '../window_bootstrap.dart';

/// 五空间统一桌面外壳（ADR-012）：
/// - 顶部：44dp 无边框一体顶栏（拖拽 + 原生比例三键 + 搜索胶囊 + as_of + 内核脉搏点）
/// - 左侧：232dp ↔ 60dp 可折叠 5 空间导航（compact 下转底部导航）
/// - 主区：StatefulNavigationShell
final class WorkbenchShell extends ConsumerWidget {
  const WorkbenchShell({
    required this.navigationShell,
    required this.onOpenPalette,
    super.key,
  });

  final StatefulNavigationShell navigationShell;
  final VoidCallback onOpenPalette;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final prefs = ref.watch(uiPrefsNotifierProvider);
    final kernelAsync = ref.watch(kernelStateProvider);
    final asOf = ref.watch(asOfNowProvider);
    final pendingInbox = ref.watch(inboxLogProvider).pendingCount;
    final p = CbrPalette.of(context);

    final kernelState = kernelAsync.asData?.value;
    final kernelReady = kernelState?.name == 'ready';
    final kernelLabel = kernelState?.label ?? '内核未就绪';

    return CbrLayoutBuilder(
      builder: (context, breakpoint, constraints) {
        final compact = breakpoint == CbrBreakpoint.compact;
        final railOnly =
            breakpoint == CbrBreakpoint.medium ||
            breakpoint == CbrBreakpoint.expanded;
        final collapsed = railOnly || prefs.navCollapsed;
        final rawLocation = GoRouterState.of(context).uri.path;
        final currentItem = navItemFor(rawLocation) ?? navItems.first;

        return ColoredBox(
          color: p.surfaceSunken,
          child: Column(
            children: [
              CbrDesktopTitleBar(
                title: currentItem.label,
                group: currentItem.group,
                kernelReady: kernelReady,
                kernelLabel: kernelLabel,
                asOfLabel: asOf.length >= 10 ? asOf.substring(0, 10) : asOf,
                synthetic: prefs.dataMode?.synthetic ?? false,
                compact: compact,
                onOpenPalette: onOpenPalette,
                onDragStart: WindowBootstrap.startDragging,
                onDoubleTapTitleBar: WindowBootstrap.toggleMaximize,
                onMinimize: WindowBootstrap.minimize,
                onToggleMaximize: WindowBootstrap.toggleMaximize,
                onClose: WindowBootstrap.close,
                isMaximized: WindowBootstrap.isMaximized,
                trailing: shad.IconButton.ghost(
                  density: shad.ButtonDensity.compact,
                  onPressed: () => ref
                      .read(uiPrefsNotifierProvider.notifier)
                      .toggleDarkTheme(p.brightness),
                  icon: Icon(
                    p.isDark ? LucideIcons.sun : LucideIcons.moon,
                    size: 14,
                    color: p.textSecondary,
                  ),
                ),
              ),
              Expanded(
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    if (!compact)
                      _WorkbenchSidebar(
                        currentIndex: navigationShell.currentIndex,
                        collapsed: collapsed,
                        canCollapse: !railOnly,
                        pendingInbox: pendingInbox,
                        onSelect: (idx) => navigationShell.goBranch(idx),
                        onToggleCollapsed: () => ref
                            .read(uiPrefsNotifierProvider.notifier)
                            .toggleNavCollapsed(),
                      ),
                    Expanded(child: navigationShell),
                  ],
                ),
              ),
              if (compact)
                _CompactBottomBar(
                  currentIndex: navigationShell.currentIndex,
                  onSelect: (idx) => navigationShell.goBranch(idx),
                ),
            ],
          ),
        );
      },
    );
  }
}

final class _WorkbenchSidebar extends StatelessWidget {
  const _WorkbenchSidebar({
    required this.currentIndex,
    required this.collapsed,
    required this.canCollapse,
    required this.pendingInbox,
    required this.onSelect,
    required this.onToggleCollapsed,
  });

  final int currentIndex;
  final bool collapsed;
  final bool canCollapse;
  final int pendingInbox;
  final ValueChanged<int> onSelect;
  final VoidCallback onToggleCollapsed;

  @override
  Widget build(BuildContext context) {
    final p = CbrPalette.of(context);
    final width = collapsed ? 60.0 : 228.0;

    return AnimatedContainer(
      duration: CbrMotion.fast,
      width: width,
      decoration: BoxDecoration(
        color: p.surfaceBase,
        border: Border(
          right: BorderSide(color: p.borderSubtle, width: CbrBorder.hairline),
        ),
      ),
      child: Column(
        children: [
          Padding(
            padding: EdgeInsets.symmetric(
              horizontal: collapsed ? CbrSpace.s2 : CbrSpace.s3,
              vertical: CbrSpace.s3,
            ),
            child: Row(
              mainAxisAlignment: collapsed
                  ? MainAxisAlignment.center
                  : MainAxisAlignment.spaceBetween,
              children: [
                if (!collapsed)
                  Expanded(
                    child: LayoutBuilder(
                      builder: (context, c) => c.maxWidth < 110
                          ? const SizedBox.shrink()
                          : Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Container(
                                  width: 20,
                                  height: 20,
                                  alignment: Alignment.center,
                                  decoration: BoxDecoration(
                                    color: p.neutral[9],
                                    borderRadius: CbrRadius.xsAll,
                                  ),
                                  child: Text(
                                    'C',
                                    style: CbrType.labelStrong.copyWith(
                                      color: p.textInverse,
                                    ),
                                  ),
                                ),
                                const SizedBox(width: CbrSpace.s2),
                                Flexible(
                                  child: Text(
                                    'CBR-MAW',
                                    overflow: TextOverflow.ellipsis,
                                    style: CbrType.labelStrong.copyWith(
                                      color: p.textPrimary,
                                      letterSpacing: 0.4,
                                    ),
                                  ),
                                ),
                              ],
                            ),
                    ),
                  ),
                if (canCollapse)
                  shad.IconButton.ghost(
                    density: shad.ButtonDensity.compact,
                    onPressed: onToggleCollapsed,
                    icon: Icon(
                      collapsed
                          ? LucideIcons.panelLeftOpen
                          : LucideIcons.panelLeftClose,
                      size: 15,
                      color: p.textSecondary,
                    ),
                  ),
              ],
            ),
          ),
          Expanded(
            child: ListView.builder(
              padding: const EdgeInsets.symmetric(
                horizontal: CbrSpace.s2,
                vertical: CbrSpace.s1,
              ),
              itemCount: navItems.length,
              itemBuilder: (context, index) {
                final item = navItems[index];
                final selected = index == currentIndex;
                final badge = item.path == Routes.data && pendingInbox > 0
                    ? pendingInbox
                    : null;
                final tile = _SidebarNavTile(
                  icon: item.icon,
                  label: item.label,
                  selected: selected,
                  collapsed: collapsed,
                  badge: badge,
                  onTap: () => onSelect(index),
                );
                return collapsed
                    ? shad.Tooltip(
                        tooltip: (_) =>
                            shad.TooltipContainer(child: Text(item.label)),
                        child: tile,
                      )
                    : tile;
              },
            ),
          ),
        ],
      ),
    );
  }
}

final class _CompactBottomBar extends StatelessWidget {
  const _CompactBottomBar({required this.currentIndex, required this.onSelect});

  final int currentIndex;
  final ValueChanged<int> onSelect;

  @override
  Widget build(BuildContext context) {
    final p = CbrPalette.of(context);
    final items = bottomNavItems();
    return Container(
      height: 56,
      decoration: BoxDecoration(
        color: p.surfaceBase,
        border: Border(
          top: BorderSide(color: p.borderSubtle, width: CbrBorder.hairline),
        ),
      ),
      child: Row(
        children: [
          for (var i = 0; i < items.length; i++)
            Expanded(
              child: GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTap: () => onSelect(i),
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Icon(
                      items[i].icon,
                      size: 18,
                      color: i == currentIndex
                          ? p.textPrimary
                          : p.textSecondary,
                    ),
                    const SizedBox(height: 2),
                    Text(
                      items[i].label,
                      style: CbrType.micro.copyWith(
                        color: i == currentIndex
                            ? p.textPrimary
                            : p.textSecondary,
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

final class _SidebarNavTile extends StatefulWidget {
  const _SidebarNavTile({
    required this.icon,
    required this.label,
    required this.selected,
    required this.collapsed,
    required this.badge,
    required this.onTap,
  });

  final IconData icon;
  final String label;
  final bool selected;
  final bool collapsed;
  final int? badge;
  final VoidCallback onTap;

  @override
  State<_SidebarNavTile> createState() => _SidebarNavTileState();
}

final class _SidebarNavTileState extends State<_SidebarNavTile> {
  bool _hovered = false;

  @override
  Widget build(BuildContext context) {
    final p = CbrPalette.of(context);
    final active = widget.selected || _hovered;
    return MouseRegion(
      cursor: SystemMouseCursors.click,
      onEnter: (_) => setState(() => _hovered = true),
      onExit: (_) => setState(() => _hovered = false),
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: widget.onTap,
        child: AnimatedContainer(
          duration: CbrMotion.fast,
          height: 36,
          margin: const EdgeInsets.only(bottom: 2),
          padding: EdgeInsets.symmetric(
            horizontal: widget.collapsed ? 0 : CbrSpace.s3,
          ),
          decoration: BoxDecoration(
            color: widget.selected
                ? p.surfaceHover
                : (_hovered
                      ? p.surfaceHover.withValues(alpha: 0.6)
                      : const Color(0x00000000)),
            borderRadius: CbrRadius.smAll,
          ),
          child: Row(
            mainAxisAlignment: widget.collapsed
                ? MainAxisAlignment.center
                : MainAxisAlignment.start,
            children: [
              Icon(
                widget.icon,
                size: 16,
                color: active ? p.textPrimary : p.textSecondary,
              ),
              if (!widget.collapsed) ...[
                const SizedBox(width: CbrSpace.s3),
                Expanded(
                  child: Text(
                    widget.label,
                    overflow: TextOverflow.ellipsis,
                    style: (widget.selected
                            ? CbrType.labelStrong
                            : CbrType.label)
                        .copyWith(
                          color: active ? p.textPrimary : p.textSecondary,
                        ),
                  ),
                ),
                if (widget.badge != null)
                  Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 6,
                      vertical: 1,
                    ),
                    decoration: BoxDecoration(
                      color: p.neutral[9],
                      borderRadius: CbrRadius.pillAll,
                    ),
                    child: Text(
                      '${widget.badge}',
                      style: CbrType.micro.copyWith(color: p.textInverse),
                    ),
                  ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}
