import 'package:flutter/widgets.dart';
import 'package:genui/genui.dart';

import 'surface_bridge.dart';

/// 唯一允许直接 import `package:genui/genui.dart` 渲染 [Surface] 的适配组件
/// （严守 tools/check_layers.dart 隔离门禁）。
final class CbrSurfaceView extends StatelessWidget {
  const CbrSurfaceView({
    required this.bridge,
    required this.surfaceId,
    this.defaultBuilder,
    super.key,
  });

  final SurfaceBridge bridge;
  final String surfaceId;
  final WidgetBuilder? defaultBuilder;

  @override
  Widget build(BuildContext context) {
    return Surface(
      surfaceContext: bridge.contextFor(surfaceId),
      defaultBuilder: defaultBuilder,
    );
  }
}
