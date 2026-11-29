import 'package:cbr_maw_design_system/cbr_maw_design_system.dart';
import 'package:flutter/widgets.dart';
import 'package:genui/genui.dart';
import 'package:shadcn_flutter/shadcn_flutter.dart' as shad;

import 'helpers.dart';

/// 纯 Widget / Shadcn A2UI 协议布局容器（零 Material）。
///
/// 复用 `genui` 官方 `BasicCatalogItems.*.dataSchema` 保持 A2UI v0.9 线格式与
/// 严格校验 100% 兼容，但渲染层完全不依赖 `flutter/material.dart`。

List<String> _childIds(Map<String, Object?> json) {
  final raw = json['children'];
  if (raw is List) {
    return [for (final item in raw) ?cbrString(item)];
  }
  if (raw is Map) {
    final explicit = raw['explicitList'];
    if (explicit is List) {
      return [for (final item in explicit) ?cbrString(item)];
    }
  }
  return const [];
}

final column = CatalogItem(
  name: 'Column',
  dataSchema: BasicCatalogItems.column.dataSchema,
  widgetBuilder: (ctx) {
    final ids = _childIds(cbrJson(ctx));
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        for (var i = 0; i < ids.length; i++) ...[
          ctx.buildChild(ids[i]),
          if (i < ids.length - 1) const SizedBox(height: CbrSpace.s3),
        ],
      ],
    );
  },
);

final row = CatalogItem(
  name: 'Row',
  dataSchema: BasicCatalogItems.row.dataSchema,
  widgetBuilder: (ctx) {
    final ids = _childIds(cbrJson(ctx));
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        for (var i = 0; i < ids.length; i++) ...[
          Expanded(child: ctx.buildChild(ids[i])),
          if (i < ids.length - 1) const SizedBox(width: CbrSpace.s3),
        ],
      ],
    );
  },
);

final card = CatalogItem(
  name: 'Card',
  dataSchema: BasicCatalogItems.card.dataSchema,
  widgetBuilder: (ctx) {
    final json = cbrJson(ctx);
    final childId = cbrString(json['child']);
    if (childId != null && childId.isNotEmpty) {
      return shad.Card(child: ctx.buildChild(childId));
    }
    final ids = _childIds(json);
    return shad.Card(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          for (var i = 0; i < ids.length; i++) ...[
            ctx.buildChild(ids[i]),
            if (i < ids.length - 1) const SizedBox(height: CbrSpace.s3),
          ],
        ],
      ),
    );
  },
);

final list = CatalogItem(
  name: 'List',
  dataSchema: BasicCatalogItems.list.dataSchema,
  widgetBuilder: (ctx) {
    final ids = _childIds(cbrJson(ctx));
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        for (var i = 0; i < ids.length; i++) ...[
          ctx.buildChild(ids[i]),
          if (i < ids.length - 1) const SizedBox(height: CbrSpace.s2),
        ],
      ],
    );
  },
);

final tabs = CatalogItem(
  name: 'Tabs',
  dataSchema: BasicCatalogItems.tabs.dataSchema,
  widgetBuilder: (ctx) {
    final json = cbrJson(ctx);
    final rawTabs = json['tabItems'] ?? json['tabs'];
    final items = <({String title, String childId})>[];
    if (rawTabs is List) {
      for (final entry in rawTabs) {
        if (entry is Map) {
          final title = cbrStringOr(entry['title'], '标签');
          final child = cbrString(entry['child']) ?? '';
          if (child.isNotEmpty) {
            items.add((title: title, childId: child));
          }
        }
      }
    }
    if (items.isEmpty) {
      return const SizedBox.shrink();
    }
    return _CbrA2uiTabs(items: items, buildChild: ctx.buildChild);
  },
);

final class _CbrA2uiTabs extends StatefulWidget {
  const _CbrA2uiTabs({required this.items, required this.buildChild});

  final List<({String title, String childId})> items;
  final Widget Function(String id) buildChild;

  @override
  State<_CbrA2uiTabs> createState() => _CbrA2uiTabsState();
}

final class _CbrA2uiTabsState extends State<_CbrA2uiTabs> {
  int _index = 0;

  @override
  Widget build(BuildContext context) {
    final p = CbrPalette.of(context);
    final safeIndex = _index.clamp(0, widget.items.length - 1);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        Container(
          padding: const EdgeInsets.all(2),
          decoration: BoxDecoration(
            color: p.surfaceInset,
            borderRadius: CbrRadius.smAll,
            border: Border.all(
              color: p.borderSubtle,
              width: CbrBorder.hairline,
            ),
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              for (var i = 0; i < widget.items.length; i++)
                GestureDetector(
                  onTap: () => setState(() => _index = i),
                  child: Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: CbrSpace.s3,
                      vertical: CbrSpace.s1 + 2,
                    ),
                    decoration: BoxDecoration(
                      color: i == safeIndex
                          ? p.surfaceBase
                          : const Color(0x00000000),
                      borderRadius: CbrRadius.xsAll,
                    ),
                    child: Text(
                      widget.items[i].title,
                      style:
                          (i == safeIndex ? CbrType.labelStrong : CbrType.label)
                              .copyWith(
                                color: i == safeIndex
                                    ? p.textPrimary
                                    : p.textSecondary,
                              ),
                    ),
                  ),
                ),
            ],
          ),
        ),
        const SizedBox(height: CbrSpace.s3),
        widget.buildChild(widget.items[safeIndex].childId),
      ],
    );
  }
}
