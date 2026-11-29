import 'package:cbr_maw_design_system/cbr_maw_design_system.dart';
import 'package:flutter/widgets.dart';
import 'package:shadcn_flutter/shadcn_flutter.dart' as shad;

import '../../agents/gate/permission_gate.dart';

/// 权限授权策略选择卡片：智能自动 / 手动确认 / 全部放行 / 自定义权限。
final class PermissionConfigCard extends StatelessWidget {
  const PermissionConfigCard({
    super.key,
    required this.mode,
    required this.customGroups,
    required this.onModeChanged,
    required this.onCustomGroupsChanged,
  });

  final PermissionMode mode;
  final Set<ToolPermissionGroup> customGroups;
  final ValueChanged<PermissionMode> onModeChanged;
  final ValueChanged<Set<ToolPermissionGroup>> onCustomGroupsChanged;

  @override
  Widget build(BuildContext context) {
    final p = CbrPalette.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        CbrSegmentedTabs(
          tabs: [for (final m in PermissionMode.values) m.label],
          selectedIndex: PermissionMode.values.indexOf(mode),
          onSelect: (i) => onModeChanged(PermissionMode.values[i]),
        ),
        const SizedBox(height: CbrSpace.s2),
        Text(
          mode.description,
          style: CbrType.caption.copyWith(color: p.textSecondary),
        ),
        if (mode == PermissionMode.custom) ...[
          const SizedBox(height: CbrSpace.s3),
          Container(
            padding: const EdgeInsets.all(CbrSpace.s3),
            decoration: BoxDecoration(
              color: p.surfaceInset,
              borderRadius: CbrRadius.mdAll,
              border: Border.all(
                color: p.borderSubtle,
                width: CbrBorder.hairline,
              ),
            ),
            child: Column(
              children: [
                for (final g in ToolPermissionGroup.values)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 4),
                    child: Row(
                      children: [
                        Expanded(
                          child: Text(
                            g.label,
                            style: CbrType.body.copyWith(color: p.textPrimary),
                          ),
                        ),
                        shad.Switch(
                          value: customGroups.contains(g),
                          onChanged: (enabled) {
                            final next = Set<ToolPermissionGroup>.from(
                              customGroups,
                            );
                            if (enabled) {
                              next.add(g);
                            } else {
                              next.remove(g);
                            }
                            onCustomGroupsChanged(next);
                          },
                        ),
                      ],
                    ),
                  ),
              ],
            ),
          ),
        ],
      ],
    );
  }
}
