import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../agents/investigation_controller.dart';
import '../../genui/actions/action_dispatcher.dart';
import '../../genui/adapter/surface_bridge.dart';

final investigationControllerProvider = Provider<InvestigationController>(
  (_) => throw UnimplementedError(
    'investigationControllerProvider must be overridden',
  ),
);

final surfaceBridgeProvider = Provider<SurfaceBridge>((ref) {
  final bridge = SurfaceBridge();
  ref.onDispose(() => bridge.dispose());
  return bridge;
});

final actionDispatcherProvider = Provider<ActionDispatcher>(
  (_) => ActionDispatcher(actions: const [], confirm: null),
);
