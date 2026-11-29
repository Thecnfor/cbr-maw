import 'package:cbr_maw_design_system/cbr_maw_design_system.dart';
import 'package:flutter/widgets.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:shadcn_flutter/shadcn_flutter.dart' as shad;

import '../routes.dart';

/// 全局命令面板（Ctrl+K，纯 Shadcn 居中浮层，零 Material）。
final class CommandPalette {
  const CommandPalette._();

  static Future<void> show(
    BuildContext context, {
    required void Function(String path) onSelect,
  }) async {
    await showGeneralDialog<void>(
      context: context,
      barrierDismissible: true,
      barrierLabel: '关闭命令面板',
      barrierColor: const Color(0x73000000),
      pageBuilder: (dialogContext, _, _) => Center(
        child: _PaletteDialog(
          onSelect: (path) {
            Navigator.of(dialogContext).pop();
            onSelect(path);
          },
        ),
      ),
    );
  }
}

final class _PaletteDialog extends StatefulWidget {
  const _PaletteDialog({required this.onSelect});

  final void Function(String path) onSelect;

  @override
  State<_PaletteDialog> createState() => _PaletteDialogState();
}

final class _PaletteDialogState extends State<_PaletteDialog> {
  String _query = '';

  @override
  Widget build(BuildContext context) {
    final p = CbrPalette.of(context);
    final q = _query.trim().toLowerCase();
    final filtered = [
      for (final item in navItems)
        if (q.isEmpty ||
            item.label.toLowerCase().contains(q) ||
            item.group.toLowerCase().contains(q) ||
            item.path.toLowerCase().contains(q))
          item,
    ];

    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: CbrSpace.s6),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 560),
        child: Container(
          decoration: BoxDecoration(
            color: p.surfaceRaised,
            borderRadius: CbrRadius.lgAll,
            border: Border.all(color: p.borderDefault, width: CbrBorder.hairline),
            boxShadow: const [
              BoxShadow(
                color: Color(0x66000000),
                blurRadius: 32,
                offset: Offset(0, 16),
              ),
            ],
          ),
          clipBehavior: Clip.antiAlias,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: CbrSpace.s4,
                  vertical: CbrSpace.s3,
                ),
                child: Row(
                  children: [
                    Icon(LucideIcons.search, size: 16, color: p.textSecondary),
                    const SizedBox(width: CbrSpace.s3),
                    Expanded(
                      child: shad.TextField(
                        autofocus: true,
                        placeholder: const Text('跳转空间或搜索功能…'),
                        onChanged: (v) => setState(() => _query = v),
                      ),
                    ),
                  ],
                ),
              ),
              Container(height: CbrBorder.hairline, color: p.borderSubtle),
              ConstrainedBox(
                constraints: const BoxConstraints(maxHeight: 320),
                child: filtered.isEmpty
                    ? Padding(
                        padding: const EdgeInsets.all(CbrSpace.s6),
                        child: Center(
                          child: Text(
                            '无匹配项',
                            style: CbrType.label.copyWith(color: p.textTertiary),
                          ),
                        ),
                      )
                    : ListView.builder(
                        shrinkWrap: true,
                        padding: const EdgeInsets.all(CbrSpace.s2),
                        itemCount: filtered.length,
                        itemBuilder: (context, index) {
                          final item = filtered[index];
                          return _PaletteRow(
                            item: item,
                            onTap: () => widget.onSelect(item.path),
                          );
                        },
                      ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

final class _PaletteRow extends StatefulWidget {
  const _PaletteRow({required this.item, required this.onTap});

  final NavItem item;
  final VoidCallback onTap;

  @override
  State<_PaletteRow> createState() => _PaletteRowState();
}

final class _PaletteRowState extends State<_PaletteRow> {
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
          padding: const EdgeInsets.symmetric(
            horizontal: CbrSpace.s3,
            vertical: CbrSpace.s2 + 2,
          ),
          decoration: BoxDecoration(
            color: _hovered ? p.surfaceHover : const Color(0x00000000),
            borderRadius: CbrRadius.smAll,
          ),
          child: Row(
            children: [
              Icon(
                widget.item.icon,
                size: 16,
                color: _hovered ? p.textPrimary : p.textSecondary,
              ),
              const SizedBox(width: CbrSpace.s3),
              Expanded(
                child: Text(
                  widget.item.label,
                  style: CbrType.body.copyWith(color: p.textPrimary),
                ),
              ),
              Text(
                widget.item.group,
                style: CbrType.caption.copyWith(color: p.textTertiary),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
