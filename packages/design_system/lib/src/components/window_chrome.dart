import 'dart:io' show Platform;

import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/widgets.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:shadcn_flutter/shadcn_flutter.dart' as shad;

import '../tokens/colors.dart';
import '../tokens/tokens.dart';

/// 桌面无边框一体顶栏（44dp，ADR-012）。
///
/// - Windows / Linux：右侧绘制原生比例极简三键（最小化 / 最大化 / 关闭）；
/// - macOS：左侧预留 72dp 交通灯安全区；
/// - 居中/左侧提供面包屑、搜索触发胶囊（Ctrl+K）、`as_of` 时点标尺、内核运行脉搏点。
final class CbrDesktopTitleBar extends StatelessWidget {
  const CbrDesktopTitleBar({
    required this.title,
    required this.kernelReady,
    required this.kernelLabel,
    required this.onOpenPalette,
    this.group,
    this.asOfLabel,
    this.synthetic = false,
    this.compact = false,
    this.onDragStart,
    this.onDoubleTapTitleBar,
    this.onMinimize,
    this.onToggleMaximize,
    this.onClose,
    this.isMaximized = false,
    this.trailing,
    super.key,
  });

  final String title;
  final String? group;
  final bool kernelReady;
  final String kernelLabel;
  final String? asOfLabel;
  final bool synthetic;
  final bool compact;
  final VoidCallback onOpenPalette;
  final VoidCallback? onDragStart;
  final VoidCallback? onDoubleTapTitleBar;
  final VoidCallback? onMinimize;
  final VoidCallback? onToggleMaximize;
  final VoidCallback? onClose;
  final bool isMaximized;
  final Widget? trailing;

  bool get _isMac => !kIsWeb && Platform.isMacOS;
  bool get _showWindowControls =>
      !kIsWeb && (Platform.isWindows || Platform.isLinux);

  @override
  Widget build(BuildContext context) {
    final p = CbrPalette.of(context);
    final status = p.statusOf(
      kernelReady ? CbrStatusTone.ok : CbrStatusTone.warn,
    );

    return GestureDetector(
      behavior: HitTestBehavior.translucent,
      onPanStart: (_) => onDragStart?.call(),
      onDoubleTap: onDoubleTapTitleBar,
      child: Container(
        height: 44,
        decoration: BoxDecoration(
          color: p.surfaceBase,
          border: Border(
            bottom: BorderSide(
              color: p.borderSubtle,
              width: CbrBorder.hairline,
            ),
          ),
        ),
        padding: EdgeInsets.only(
          left: _isMac ? 76 : CbrSpace.s4,
          right: _showWindowControls ? 0 : CbrSpace.s4,
        ),
        child: Row(
          children: [
            if (!compact && group != null && group!.isNotEmpty) ...[
              Text(
                group!,
                style: CbrType.label.copyWith(color: p.textTertiary),
              ),
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: CbrSpace.s2),
                child: Text(
                  '/',
                  style: CbrType.label.copyWith(color: p.textTertiary),
                ),
              ),
            ],
            Text(
              title,
              style: CbrType.labelStrong.copyWith(color: p.textPrimary),
            ),
            if (synthetic) ...[
              const SizedBox(width: CbrSpace.s3),
              Container(
                padding: const EdgeInsets.symmetric(
                  horizontal: CbrSpace.s2,
                  vertical: 2,
                ),
                decoration: BoxDecoration(
                  color: p.statusOf(CbrStatusTone.info).tint,
                  borderRadius: CbrRadius.xsAll,
                  border: Border.all(
                    color: p
                        .statusOf(CbrStatusTone.info)
                        .solid
                        .withValues(alpha: 0.35),
                    width: CbrBorder.hairline,
                  ),
                ),
                child: Text(
                  '仿真演示',
                  style: CbrType.micro.copyWith(
                    color: p.statusOf(CbrStatusTone.info).ink,
                    letterSpacing: 0.6,
                  ),
                ),
              ),
            ],
            const Spacer(),
            // 搜索胶囊（Ctrl+K）
            shad.GhostButton(
              density: shad.ButtonDensity.compact,
              onPressed: onOpenPalette,
              child: Container(
                padding: const EdgeInsets.symmetric(
                  horizontal: CbrSpace.s3,
                  vertical: CbrSpace.s1 + 2,
                ),
                decoration: BoxDecoration(
                  color: p.surfaceInset,
                  borderRadius: CbrRadius.smAll,
                  border: Border.all(
                    color: p.borderDefault,
                    width: CbrBorder.hairline,
                  ),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Icon(LucideIcons.search, size: 13, color: p.textTertiary),
                    if (!compact) ...[
                      const SizedBox(width: CbrSpace.s2),
                      Text(
                        '搜索或跳转…',
                        style: CbrType.caption.copyWith(color: p.textTertiary),
                      ),
                      const SizedBox(width: CbrSpace.s4),
                      Text(
                        _isMac ? '⌘K' : 'Ctrl+K',
                        style: CbrType.micro.copyWith(color: p.textTertiary),
                      ),
                    ],
                  ],
                ),
              ),
            ),
            if (!compact && asOfLabel != null) ...[
              const SizedBox(width: CbrSpace.s3),
              Container(
                padding: const EdgeInsets.symmetric(
                  horizontal: CbrSpace.s2,
                  vertical: 2,
                ),
                decoration: BoxDecoration(
                  color: p.surfaceInset,
                  borderRadius: CbrRadius.xsAll,
                ),
                child: Text(
                  '数据截止 $asOfLabel',
                  style: CbrType.caption.copyWith(
                    color: p.textSecondary,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
              ),
            ],
            const SizedBox(width: CbrSpace.s3),
            // 内核状态脉搏点（唯一允许微弱运行态发光处）
            Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Container(
                  width: 7,
                  height: 7,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: status.solid,
                    boxShadow: kernelReady
                        ? [
                            BoxShadow(
                              color: status.solid.withValues(alpha: 0.45),
                              blurRadius: 6,
                            ),
                          ]
                        : null,
                  ),
                ),
                if (!compact) ...[
                  const SizedBox(width: 6),
                  Text(
                    kernelLabel,
                    style: CbrType.caption.copyWith(color: p.textSecondary),
                  ),
                ],
              ],
            ),
            if (trailing != null) ...[
              const SizedBox(width: CbrSpace.s2),
              trailing!,
            ],
            if (_showWindowControls) ...[
              const SizedBox(width: CbrSpace.s2),
              _WindowControlButton(
                icon: LucideIcons.minus,
                tooltip: '最小化',
                onPressed: onMinimize,
              ),
              _WindowControlButton(
                icon: isMaximized ? LucideIcons.copy : LucideIcons.square,
                tooltip: isMaximized ? '还原' : '最大化',
                onPressed: onToggleMaximize,
              ),
              _WindowControlButton(
                icon: LucideIcons.x,
                tooltip: '关闭',
                danger: true,
                onPressed: onClose,
              ),
            ],
          ],
        ),
      ),
    );
  }
}

final class _WindowControlButton extends StatefulWidget {
  const _WindowControlButton({
    required this.icon,
    required this.tooltip,
    required this.onPressed,
    this.danger = false,
  });

  final IconData icon;
  final String tooltip;
  final VoidCallback? onPressed;
  final bool danger;

  @override
  State<_WindowControlButton> createState() => _WindowControlButtonState();
}

final class _WindowControlButtonState extends State<_WindowControlButton> {
  bool _hovered = false;

  @override
  Widget build(BuildContext context) {
    final p = CbrPalette.of(context);
    final dangerColor = p.statusOf(CbrStatusTone.danger).solid;
    final bg = _hovered
        ? (widget.danger ? dangerColor : p.surfaceHover)
        : const Color(0x00000000);
    final fg = _hovered && widget.danger ? p.textOnStatus : p.textSecondary;

    return Semantics(
      button: true,
      label: widget.tooltip,
      child: MouseRegion(
        onEnter: (_) => setState(() => _hovered = true),
        onExit: (_) => setState(() => _hovered = false),
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: widget.onPressed,
          child: Container(
            width: 44,
            height: 44,
            color: bg,
            alignment: Alignment.center,
            child: Icon(widget.icon, size: 14, color: fg),
          ),
        ),
      ),
    );
  }
}
