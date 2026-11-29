import 'dart:async';

import 'package:cbr_maw_design_system/cbr_maw_design_system.dart';
import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shadcn_flutter/shadcn_flutter.dart' as shad;

import 'providers/core_providers.dart';
import 'router.dart';
import 'routes.dart';
import 'shell/command_palette.dart';
import 'shell/window_drop_zone.dart';

/// 应用根组件（纯 ShadcnApp.router，零 MaterialApp）。
final class CbrMawApp extends ConsumerWidget {
  const CbrMawApp({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final prefs = ref.watch(uiPrefsNotifierProvider);
    final router = ref.watch(appRouterProvider);
    final platformBrightness =
        MediaQuery.maybePlatformBrightnessOf(context) ?? Brightness.light;
    final effectiveBrightness = prefs.forcedBrightness ?? platformBrightness;
    final palette = effectiveBrightness == Brightness.dark
        ? CbrPalette.dark
        : CbrPalette.light;

    return shad.ShadcnApp.router(
      title: 'CBR-MAW',
      debugShowCheckedModeBanner: false,
      theme: CbrTheme.light(),
      darkTheme: CbrTheme.dark(),
      themeMode: switch (prefs.themeModeName) {
        'light' => shad.ThemeMode.light,
        'dark' => shad.ThemeMode.dark,
        _ => shad.ThemeMode.system,
      },
      routerConfig: router,
      builder: (context, child) => CbrPaletteScope(
        palette: palette,
        child: CbrMotionScope(
          disableAnimations:
              MediaQuery.maybeDisableAnimationsOf(context) ?? false,
          child: CallbackShortcuts(
            bindings: {
              const SingleActivator(
                LogicalKeyboardKey.keyK,
                control: true,
              ): () {
                unawaited(
                  CommandPalette.show(
                    context,
                    onSelect: (path) => router.go(path),
                  ),
                );
              },
              for (var i = 0; i < navItems.length; i++)
                SingleActivator(
                  LogicalKeyboardKey(LogicalKeyboardKey.digit1.keyId + i),
                  control: true,
                ): () {
                  router.go(navItems[i].path);
                },
            },
            child: Focus(
              autofocus: true,
              child: WindowDropZone(child: child ?? const SizedBox.shrink()),
            ),
          ),
        ),
      ),
    );
  }
}
