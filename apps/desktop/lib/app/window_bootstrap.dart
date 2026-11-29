import 'dart:async';
import 'dart:io';

import 'package:flutter/widgets.dart';
import 'package:window_manager/window_manager.dart';

import 'preferences.dart';

/// 桌面无边框窗口装配（window_manager ^0.7.1）。
final class WindowBootstrap {
  const WindowBootstrap._();

  static Future<Window?> init({required String title}) async {
    final window = WindowManager.instance.getCurrent();
    if (window == null) {
      return null;
    }
    try {
      window.titleBarStyle = TitleBarStyle.hidden;
    } catch (_) {
      // 部分 Wayland 合成器不支持隐藏标题栏时静默降级，不阻断启动。
    }
    window
      ..title = title
      ..minimumSize = const Size(960, 640).toNative()
      ..setSize(const Size(1360, 860).toNative(), false)
      ..center()
      ..show();
    return window;
  }

  static Future<void> restoreGeometry(
    UiPreferences preferences,
    Window? window,
  ) async {
    if (window == null) {
      return;
    }
    final size = preferences.windowSize;
    if (size != null && size.width >= 960 && size.height >= 640) {
      window.setSize(size.toNative(), false);
    }
    final position = preferences.windowPosition;
    if (position != null) {
      window.position = position.toNative();
    } else {
      window.center();
    }
    window.addListener((event) {
      if (event is WindowResizedEvent) {
        unawaited(preferences.saveWindowSize(event.newSize.toSize()));
      } else if (event is WindowMovedEvent) {
        unawaited(preferences.saveWindowPosition(event.newPosition.toOffset()));
      }
    });
  }

  static void handleCloseRequest(Window window) {
    window.addListener((event) {
      if (event is! WindowCloseRequestedEvent) {
        return;
      }
      if (Platform.isWindows) {
        event.request.cancel();
        window.hide();
      }
    });
  }

  static void startDragging() {
    WindowManager.instance.getCurrent()?.startDragging();
  }

  static void minimize() {
    WindowManager.instance.getCurrent()?.minimize();
  }

  static void toggleMaximize() {
    final w = WindowManager.instance.getCurrent();
    if (w == null) return;
    if (w.isMaximized) {
      w.unmaximize();
    } else {
      w.maximize();
    }
  }

  static void close() {
    WindowManager.instance.getCurrent()?.close();
  }

  static bool get isMaximized =>
      WindowManager.instance.getCurrent()?.isMaximized ?? false;
}
