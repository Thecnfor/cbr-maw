import 'package:flutter/widgets.dart';
import 'package:shadcn_flutter/shadcn_flutter.dart' as shad;

import '../tokens/colors.dart';
import '../tokens/tokens.dart';

/// 注入当前 [CbrPalette] 的作用域（零 Material，直接挂在 ShadcnApp 下）。
final class CbrPaletteScope extends InheritedWidget {
  const CbrPaletteScope({
    required this.palette,
    required super.child,
    super.key,
  });

  final CbrPalette palette;

  static CbrPalette of(BuildContext context) {
    final scope = context.dependOnInheritedWidgetOfExactType<CbrPaletteScope>();
    if (scope != null) {
      return scope.palette;
    }
    final brightness =
        MediaQuery.maybePlatformBrightnessOf(context) ?? Brightness.light;
    return brightness == Brightness.dark ? CbrPalette.dark : CbrPalette.light;
  }

  @override
  bool updateShouldNotify(CbrPaletteScope oldWidget) =>
      palette.brightness != oldWidget.palette.brightness;
}

/// 由 token 装配的纯 Shadcn 主题（ADR-012：彻底移除 Material 3）。
abstract final class CbrTheme {
  static shad.ThemeData light() => _build(CbrPalette.light);

  static shad.ThemeData dark() => _build(CbrPalette.dark);

  static shad.ThemeData _build(CbrPalette p) {
    final isDark = p.isDark;
    final scheme = shad.ColorScheme(
      brightness: p.brightness,
      background: p.surfaceSunken,
      foreground: p.textPrimary,
      card: p.surfaceBase,
      cardForeground: p.textPrimary,
      popover: p.surfaceRaised,
      popoverForeground: p.textPrimary,
      primary: p.neutral[9],
      primaryForeground: p.textInverse,
      secondary: p.surfaceInset,
      secondaryForeground: p.textPrimary,
      muted: p.surfaceInset,
      mutedForeground: p.textSecondary,
      accent: p.surfaceHover,
      accentForeground: p.textPrimary,
      destructive: p.statusOf(CbrStatusTone.danger).solid,
      destructiveForeground: p.textOnStatus,
      border: p.borderDefault,
      input: p.borderDefault,
      ring: p.focusRing,
      chart1: p.viz[0],
      chart2: p.viz[1],
      chart3: p.viz[2],
      chart4: p.viz[3],
      chart5: p.viz[4],
    );

    const typography = _typography;

    return shad.ThemeData(
      colorScheme: scheme,
      radius: CbrRadius.md / 16.0,
      typography: typography,
      surfaceOpacity: isDark ? 0.96 : 0.98,
    );
  }

  /// 字体随包分发（docs/06 §3.1）：Inter + JetBrains Mono 已打包，
  /// 离线桌面端不再依赖 `google_fonts` 运行时下载，也不再降级到系统无衬线。
  static const shad.Typography _typography = shad.Typography.geist(
    sans: CbrType.body,
    mono: CbrType.code,
    inlineCode: CbrType.code,
  );
}
